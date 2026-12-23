# Architecture

## Stack

**Geo Portal** is an internal, API-first web application — the query-side
companion to the data platform repo. The platform repo ingests files and
populates the knowledge base; this repo reads that knowledge base and never
writes it. Single **mono-repo** with `/backend`, `/frontend`, and `/infra`
at the root, deployed as two containers via one shared deploy script.

**Backend:** Django REST Framework over PostgreSQL is the single source of
truth for all portal state and all query composition; the client never
composes a query, calls a model, or touches a store directly.

**Postgres layout — two databases, one instance:**

| Database | Owner | Portal access | Contents |
|---|---|---|---|
| `kb` | data platform repo | **read-only role** | STAC metadata, document chunks, pgvector embeddings, dataset cards, asset catalog |
| `portal` | this repo | read-write | users/profiles, saved areas. Nothing about chat: sessions live in the Ask agent's bucket (docs/adr/025) |

Migrations for `portal` run via Django's migration system; `kb` migrations
belong to the platform repo and are never run from here. See docs/adr/001.

**Data engines (all read-only against the knowledge base):**

- **pgvector** similarity search in `kb` for document chunks and dataset cards.
- **Embedded DuckDB** in the backend process queries Parquet/GeoParquet on
  S3 via httpfs — per-request connections, S3 credentials scoped read-only.
- **rasterio (GDAL)** reads a window of a raster (a COG on S3) with the same
  read-only credentials, for figures over a place and for a clip
  (docs/adr/029). The web map still draws no raster.
- **Dagster GraphQL API** is the only way run information is read. The
  backend never reads Dagster's internal database, so the platform repo can
  upgrade Dagster freely.

**Q&A engine:** `gobase-agent`, a separate service in its own repo and
deployed alone: one Strands agent with nine read-only tools (docs/adr/023).
It runs the model; this backend does not. This backend is its only caller:
`apps/chat` is a gateway that checks who is asking, forwards the question and
the map's context with the user's id and `AGENT_SERVICE_TOKEN`, and relays
the answer to the SPA as SSE from an **async view**. Every tool is an HTTP
GET back to this backend, so this backend stays the one reader of the
knowledge base (docs/adr/024). Chat history lives in the agent's own bucket,
one prefix per user, and `portal` stores none of it (docs/adr/025). The
contract is in context/integrations/agent.md.

**Auth:** JWT via `djangorestframework-simplejwt` (access token in memory,
refresh token in an httpOnly Secure cookie, fetch interceptor refreshes on
401). Two roles on `accounts.UserProfile` (one-to-one onto Django `User`,
managed from stock Django admin): **Admin** and **Viewer**.
`GET /api/auth/me` returns `{username, role}` so the SPA gates routes
without decoding the JWT.

Endpoint surface, all under `/api/auth/`:

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST login` | public | Credentials in; access token in the body, refresh token set as the cookie. |
| `POST refresh` | public | Reads the refresh **cookie** (never the body), rotates it, returns a new access token. |
| `POST logout` | required | Blacklists the refresh token and clears the cookie. |
| `GET me` | required | `{username, role}`. |
| `POST change-password` | required | Current + new password. |

One endpoint sits outside `/api/auth/`: `GET /api/health/`, public and
unauthenticated, checking `portal` connectivity only. `infra/deploy.sh` blocks
on it through nginx, so a green deploy means TLS, routing and the app all
work. `kb` is never probed — a knowledge base outage must not fail a portal
deploy.

Refresh rotation is on with blacklist-after-rotation, so a replayed cookie
is rejected — that is what makes a revoked session real rather than
advisory. The cookie is `HttpOnly`, `SameSite=Lax`, scoped to
`Path=/api/auth`, and `Secure` everywhere but local http. DRF's default
permission is `IsAuthenticated`, so a new endpoint is protected unless it
explicitly opts out.

**API contract:** drf-spectacular (OpenAPI 3); CI exports `openapi.yaml`
into the repo as the versioned contract; the frontend generates its typed
client and TanStack Query hooks from that same file via **Orval**, so
backend and frontend cannot drift.

**Frontend:** a single-page app — **Vite + React + TypeScript**. Shell +
nested routes (persistent sidebar layout) wrapping the three screens. One
path means one thing to everyone: `/` is the landing page and redirects a
signed-in visitor to `/map` (docs/adr/009).

- **Atlas** (`/map`) — the main workspace: chat panel + map together. Chat
  is SSE streamed with citations linked to assets. The map is **MapLibre GL**
  (via react-map-gl) with **terra-draw** for rectangular area selection;
  it renders result GeoJSON layers, asset footprints on click, and
  "ask about this area". Raster tile display is a later phase.
- **Assets** (`/assets`) — the catalog, browsable: filter by name, data
  type and ingestion date, sort, page by offset. Each card links to
  `/map?asset=<id>`, which frames the map on that asset's coverage and
  draws its footprint.
- **Data Governance** (`/runs`) — Dagster run list/detail via **TanStack
  Table**, manual refresh only. Admin additionally sees a "trigger
  pipeline run" action, and a "stop run" action while a run is in
  progress (Viewer sees neither). Theme: light and dark,
  user-toggled, tokens-driven.

Styling: **Tailwind CSS + shadcn/ui (Radix primitives)**, design tokens
only. Forms (where they exist): React Hook Form + Zod. Server state:
TanStack Query throughout.

**Deploy:** one **GitHub Actions** pipeline builds both images, pushes to
**GHCR** (`latest` + commit SHA), SSHes into the target VPS and runs
`deploy.sh` (`docker compose pull && up -d` against
`infra/docker-compose.prod.yml`). **One environment: `main` → the
developer VPS** (docs/adr/017). There is no production host on our side; at
delivery the client takes the repo and runs deployment themselves.
**PostgreSQL runs natively on the VPS host**, not containerized. **nginx
on the host** terminates TLS and routes four prefixes: `/` → frontend
container, and `/api`, `/admin/`, `/django-static/` → backend container —
same-origin when deployed, CORS is local-dev only. Django admin is
served in production because role assignment has no other UI, with its static
files carried inside the backend image by WhiteNoise (docs/adr/007).

The backend image runs gunicorn with uvicorn workers — ASGI from the start, so
SSE needs no change to the image — and applies `portal` migrations from its own
entrypoint, so an image and the schema it expects always ship together. CI
copies `infra/` onto the host each deploy; the host's `.env` is never touched.
A second workflow, `ci.yml`, gates pull requests on lint, tests, and drift in
both `openapi.yaml` and the generated client. `deploy.yml` calls it before
building, so a direct push is checked too.

**Testing:** pytest + pytest-django (backend), Vitest + React Testing
Library (frontend). **Tooling:** pnpm, Node 22 LTS, Python 3.12; pin
exact versions.

## Folder structure (mono-repo)

```text
geo-portal/
  backend/                 # Django REST Framework project
    config/                # settings, urls, asgi (SSE requires ASGI serving)
    apps/
      accounts/            # JWT auth, UserProfile (admin|viewer)
      catalog/             # kb.py (the kb schema reader) + browse endpoints;
                           # chunks.py (LanceDB), pages.py (pdfium), passages.py
      chat/                # the Ask gateway: relays to gobase-agent (no model, no store)
      map/                 # footprint/coverage + asset metadata endpoints;
                           # lake.py (DuckDB), raster.py (rasterio), sts.py
      runs/                # Dagster GraphQL client, run list/detail
    openapi.yaml           # exported schema (the contract), committed in CI
    Dockerfile
  frontend/                # Vite + React + TypeScript SPA
    src/
      api/                 # Orval-generated client + TanStack Query hooks
      app/                 # shell, routing, providers
      features/            # workspace/ (map)  ask/ (chat)  catalog/ (assets)  runs/
      components/ui/       # shadcn/ui primitives
      lib/
    Dockerfile
  infra/
    docker-compose.prod.yml
    deploy.sh
    .env.example           # host environment, by name only
    README.md              # one-time VPS setup: nginx, Postgres, secrets
  docker-compose.dev.yml   # local dev, built from the same Dockerfiles
  .github/workflows/       # ci.yml (PR gate) + deploy.yml (build -> GHCR -> SSH)
```

## System boundaries

- The knowledge base (the `kb` database and the S3 bronze/silver buckets)
  is owned by the data platform repo. This backend **reads it and never
  writes it** — enforced by the read-only Postgres role and read-only S3
  credentials, not by convention.
- Backend owns all portal state and all query composition. The Ask agent
  (`gobase-agent`) owns the model calls, and this backend is its only caller
  (docs/adr/023).
- Frontend is a pure consumer of the API. It never talks to S3, DuckDB,
  Dagster, or the LLM, and computes nothing beyond display.
- Dagster is reached only through its GraphQL API. Reads are open to both
  roles; the only mutations the portal ever sends are **launch pipeline
  run** and **stop run** (docs/adr/041), both Admin-only. The portal still never writes data itself — Dagster does.
- The OpenAPI schema is the only contract between backend and frontend.

## Data flow

1. **Ask:** a question and the map's context → `POST
   /api/chat/sessions/{id}/turns` → the backend checks the user and the
   context, and opens `POST /v1/users/{user_id}/sessions/{id}/turns` on the
   agent → the agent's tools call this backend's catalog endpoints → events
   (`text`, `reference`, `done` or `error`) stream back through the relay,
   each checked against the contract → the agent saves the turn and its
   references in its bucket. Sessions are listed, read and deleted through
   `/api/chat/sessions` the same way (context/integrations/agent.md).
2. **Map:** a click, a coordinate or place typed into the search box, or a
   drawn area → `GET /api/catalog/datasets?lon=&lat=` (or `?area=`) → the
   datasets there; opening one → `GET /api/catalog/assets?lon=&lat=&dataset=`
   → its assets there; selecting one → `GET /api/map/assets/{id}` for its
   metadata and footprint. The map asks the catalog the same question the
   Assets page does, with a point or a polygon for a place (docs/adr/016).
   A question asked with an area drawn runs flow 1 with the polygon in its
   context; a layer in the answer is a reference the map draws from
   `/api/map/assets/{id}/data`, never GeoJSON in the answer (docs/adr/024).
   The figure in such an answer comes from `GET
   /api/map/assets/{id}/summary`: an exact count in a bbox or an area, a
   few rows of properties, and a simple attribute filter that `/data` takes
   too (docs/adr/028). A figure about a raster comes from `GET
   /api/map/assets/{id}/raster-stats`: per-band statistics and class shares
   over a bbox or an area, read from the window of the COG over it; the
   pixels themselves are a download, `GET /api/map/assets/{id}/clip.tif`
   (docs/adr/029, context/integrations/raster.md).
3. **Assets:** filters → `GET /api/catalog/datasets` (from `kb`) → the
   datasets, each with its counts; opening one, or browsing every asset →
   `GET /api/catalog/assets` → one page of rows, the total behind it, and a
   count per data type. `q` matches each asset's catalog text — names,
   dataset, topic, column names, tag values (docs/adr/016). Names are
   derived from each asset's source path; every ordering breaks ties on
   `asset_id`, because a whole ingestion run shares one timestamp
   (docs/adr/010). Following an asset goes to `/map?asset=<id>`, and the
   map then reads `GET /api/map/assets/{id}` for the footprint.
   `bbox=minLon,minLat,maxLon,maxLat` narrows the page, the total and the
   type counts together — the one place a bbox is an input rather than an
   output (docs/adr/011). The page sends it with `coverage=dataset`, so it
   matches the assets of every dataset whose coverage overlaps that area;
   the map's point and drawn area keep each asset's own (docs/adr/019).
4. **Runs:** `GET /api/runs/` → backend queries Dagster GraphQL →
   normalized JSON → TanStack Table. `GET /api/runs/{id}` adds the
   per-step breakdown from Dagster's `stepStats`, and `GET
   /api/runs/{id}/logs` pages the event log. `POST /api/runs/trigger`
   (Admin only) → Dagster GraphQL `launchRun` mutation → returns the new
   run id, or 409 when a run is already in progress. `POST
   /api/runs/{id}/stop` (Admin only) → `terminateRun` → 202 with the run
   now canceling, or 409 when it is not in progress (docs/adr/041). Dagster unreachable
   is 503 and a Dagster error is 502 — never a 500, because the portal
   itself is fine.
5. **Places:** typed text → `GET /api/places/search?q=` → the backend asks
   Esri's geocoder and returns up to five candidates, each a name, a point
   and a bbox. The only third-party call the backend makes, and the only
   one the frontend is not allowed to make itself. Nothing is stored or
   cached (docs/adr/011, context/integrations/esri.md).
6. **Semantic search:** a typed question → `GET
   /api/catalog/assets/similar?q=` → the backend has GoDoc's RAG server
   (the data platform's document service, `POST /rag/embed`) embed it with
   the model that embedded the catalog's cards → a cosine search over
   `doc_cards` in `kb`, filtered to that model → the closest assets as
   list rows with a score and their dataset's extent. Cards only, never the
   chunk index; meaning only, no place. Unreachable is 503, refused is 502,
   and a blank `GODOC_URL` is 503 before any call (docs/adr/018,
   context/integrations/godoc.md).

## Invariants (the AI must never violate)

- The portal never writes to the `kb` database or any S3 bucket. Read-only
  credentials enforce this; code that needs write access is a design error.
- The agent's `sql_query` tool is SELECT-only. DDL/DML is rejected before
  execution, and DuckDB runs with no write credentials anyway.
- The client never composes queries or computes answers; it displays what
  the API returns.
- Every answer's citations reference asset UUIDs from the catalog — an
  uncited factual claim about the data is a bug.
- Secrets are referred to by name (`DATABASE_URL`), never by value, in
  logs, prompts, or diary entries. Chat content is internal data: it stays
  in the agent's sessions bucket, never in application logs.
- Never hardcode hex values or raw Tailwind color classes — design tokens
  only.
- Do not invent endpoints, tables, or tools beyond this document and the
  specs; if something needed is missing, stop and ask.
7. **Deep search:** a question on the Assets page → `GET
   /api/catalog/passages?q=` → the backend embeds it through GoDoc, asks
   `kb` for the documents in scope (the browse CTE joined to
   `doc_documents`, filtered on the model's `embedder_id`), then the
   chunk index on silver (LanceDB, `apps/catalog/chunks.py`) for the
   nearest passages among them → documents with their passages, pages from
   1 (docs/adr/020). Opening a passage → `GET
   /api/catalog/assets/{id}/pages/{page}.png?chunk=` → the PDF read from
   bronze and one page rendered with the passage's boxes drawn
   (`apps/catalog/pages.py`); Open PDF at the page appends `#page=N`.
   One passage by its id → `GET /api/catalog/assets/{id}/passages/{chunk_id}`
   → its text, headings and pages from 1, read from the same index. The Ask
   agent's `doc_read` tool calls it (docs/adr/024).

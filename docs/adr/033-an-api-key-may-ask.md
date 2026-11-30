# ADR-033: An API key may ask

**Status:** Accepted · 2026-11-30
**Changes:** docs/adr/021, its rule "a key can read, not act"

## Context

The ArcGIS Pro add-in (the desktop plugin, repo `gobase-plugin`) is gaining
the Ask chat. Asking is `POST /api/chat/sessions/{id}/turns`. The add-in
signs in with an API key, and ADR-021 gives a key a 403 for any method other
than GET, HEAD and OPTIONS. ADR-021 named this as a reason to come back.

## Decision

**A key may write to two routes, and no others:**

- `POST /api/chat/sessions/{id}/turns`: ask a question.
- `DELETE /api/chat/sessions/{id}`: delete one of the user's own sessions.

`ApiKeyAuthentication` holds the list as `KEY_WRITABLE_ROUTES`, by route
name (`chat:turns`, `chat:session`). Every other write with a key is still a
403. A new route is read-only for keys until it is added to the list.

Nothing else changes: the header, the key format, how a key is issued and
revoked, and the user the key signs in as.

## Why

- **Asking changes nothing but the asker's own chat history.** The agent's
  tools only read (docs/adr/024). A stolen key still cannot launch a run,
  change a password or issue another key, which is what ADR-021's rule was
  for.
- **The list is in the authentication class,** for ADR-021's reason: a view
  with its own `permission_classes` would skip a default permission class.
- **By route name, not by path,** so a path change cannot open a route by
  accident.

## Consequences

- **A stolen key can spend model tokens** until it is revoked. Nothing
  throttles Ask today, for a key or a browser session (ADR-021 already notes
  the missing rate limits).
- **A stolen key can delete its user's chat sessions.**
- **The agent's own key could ask too.** The agent calls this backend with a
  key of the Viewer user `gobase-agent`. None of its tools calls a chat
  route, so it does not happen today.
- **openapi.yaml:** the `apiKeyAuth` description names the two routes. The
  add-in now also depends on the three chat endpoints.

## Rejected

- **A second kind of key ("chat" scope).** One more field, one more choice
  at sign-in, for one client. Add scopes when a second client needs a
  different set.
- **A separate chat endpoint for keys.** Two paths for one thing.
- **Sign the add-in in with the browser's session for chat only.** ADR-021
  rejected that sign-in for a desktop program; the reasons hold.

## Revisit when

- Ask gets a rate limit: apply it to keys first.
- A key needs any other write.

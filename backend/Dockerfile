# Backend image: Django + DRF served over ASGI.
#
# Built by .github/workflows/deploy.yml and pushed to GHCR as
# ghcr.io/<owner>/geo-portal-backend. docker-compose.dev.yml builds this same
# image for local work and only overrides the command, so what runs on a
# laptop is what ships.
FROM python:3.12-slim

# PYTHONUNBUFFERED: logs reach `docker logs` immediately rather than sitting in
# a block buffer, which is the difference between a debuggable deploy and a
# silent one.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# curl is the container's own health probe; deploy.sh checks from the host,
# but the compose healthcheck has to work from inside.
# libexpat1: rasterio's wheel links it but does not bundle it, and the slim
# image lacks it. Without it every raster-stats and clip.tif call is a 500.
RUN apt-get update \
    && apt-get install --no-install-recommends -y curl libexpat1 \
    && rm -rf /var/lib/apt/lists/*

# Requirements first: this layer is cached until a pin actually changes.
# The import check fails the build if a shared library is missing, because
# rasterio is imported on first use and the health check never touches it.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && python -c "import rasterio"

COPY . .

# Admin's static files are baked into the image, so rolling back to an older
# SHA gets that SHA's assets (docs/adr/007). No database is touched here, and
# DJANGO_SECRET_KEY's insecure default is enough for a build-time collect —
# the real key arrives from the host .env at run time.
RUN python manage.py collectstatic --noinput

# Django never runs as root in a container it did not build itself.
RUN useradd --create-home --uid 1001 portal \
    && chown -R portal:portal /app
USER portal

# DuckDB extensions baked in, as the runtime user (they install under
# ~/.duckdb). apps/map/lake.py runs INSTALL on every connection; with the
# files already here that is a no-op, without them it downloads from
# extensions.duckdb.org — which an air-gapped box cannot reach, so the map
# could list layers but never draw them.
RUN python -c "import duckdb; c = duckdb.connect(); [c.execute(f'INSTALL {e}') for e in ('httpfs', 'spatial', 'aws')]"

EXPOSE 8000

ENTRYPOINT ["./entrypoint.sh"]

# Gunicorn supervises uvicorn workers: ASGI from the start, so the SSE work in
# the Ask slice needs no change here (context/architecture.md).
CMD ["gunicorn", "config.asgi:application", \
     "--worker-class", "uvicorn.workers.UvicornWorker", \
     "--bind", "0.0.0.0:8000", \
     "--workers", "3", \
     "--access-logfile", "-"]

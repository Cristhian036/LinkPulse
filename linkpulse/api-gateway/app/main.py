import csv
import hashlib
import io
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import redis.asyncio as aioredis
from arq import create_pool
from arq.connections import RedisSettings
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from pydantic import BaseModel

from app.db import create_db_pool, fetch_scan_details, insert_pending_scan
from app.metrics import (
    API_HTTP_DURATION_SECONDS,
    API_HTTP_REQUESTS_TOTAL,
    CACHE_HITS_TOTAL,
    CACHE_MISSES_TOTAL,
)
from app.security import SSRFValidationError, validate_and_normalize_url

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] [api-gateway] %(message)s",
)
logger = logging.getLogger("linkpulse.api")

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://linkpulse:linkpulse_secret@postgres:5432/linkpulse")
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
CACHE_TTL_SECONDS = int(os.getenv("CACHE_TTL_SECONDS", "300"))
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


class ScanRequest(BaseModel):
    url: str


def build_cache_key(normalized_url: str) -> str:
    digest = hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()
    return f"linkpulse:cache:{digest}"


def sanitize_csv_cell(value: object) -> str:
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db_pool = await create_db_pool(DATABASE_URL)
    app.state.redis = aioredis.from_url(REDIS_URL, decode_responses=True)
    app.state.arq_pool = await create_pool(RedisSettings.from_dsn(REDIS_URL))
    logger.info("Conexiones a PostgreSQL y Redis inicializadas correctamente.")
    try:
        yield
    finally:
        await app.state.arq_pool.close()
        await app.state.redis.aclose()
        await app.state.db_pool.close()


app = FastAPI(title="LinkPulse API Gateway", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def instrument_requests(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    elapsed = time.perf_counter() - start
    path = request.url.path
    if not path.startswith("/metrics"):
        API_HTTP_REQUESTS_TOTAL.labels(
            method=request.method,
            endpoint=path,
            status=str(response.status_code),
        ).inc()
        API_HTTP_DURATION_SECONDS.labels(endpoint=path).observe(elapsed)
    return response


@app.get("/", include_in_schema=False)
async def serve_frontend():
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/scans")
async def create_scan(payload: ScanRequest):
    try:
        normalized_url = validate_and_normalize_url(payload.url)
    except SSRFValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cache_key = build_cache_key(normalized_url)
    cached_raw = await app.state.redis.get(cache_key)

    if cached_raw:
        CACHE_HITS_TOTAL.inc()
        cached_data = json.loads(cached_raw)
        cached_data["source"] = "cache"
        cached_data["cache_hit"] = True
        logger.info("Cache HIT para %s (job_id=%s)", normalized_url, cached_data.get("job_id"))
        return JSONResponse(status_code=200, content=cached_data)

    CACHE_MISSES_TOTAL.inc()
    job_id = await insert_pending_scan(app.state.db_pool, normalized_url)
    await app.state.arq_pool.enqueue_job("run_scan", job_id, normalized_url, _job_id=job_id)
    logger.info("Cache MISS para %s -> trabajo encolado job_id=%s", normalized_url, job_id)

    return JSONResponse(
        status_code=202,
        content={
            "job_id": job_id,
            "target_url": normalized_url,
            "status": "PENDING",
            "source": "worker",
            "cache_hit": False,
        },
    )


@app.get("/api/scans/{job_id}")
async def get_scan(job_id: str):
    try:
        uuid.UUID(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Formato de job_id inválido (se espera UUID).") from exc

    result = await fetch_scan_details(app.state.db_pool, job_id)
    if not result:
        raise HTTPException(status_code=404, detail="Escaneo no encontrado.")
    return result


@app.get("/api/scans/{job_id}/csv")
async def download_scan_csv(job_id: str):
    try:
        uuid.UUID(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Formato de job_id inválido.") from exc

    result = await fetch_scan_details(app.state.db_pool, job_id)
    if not result:
        raise HTTPException(status_code=404, detail="Escaneo no encontrado.")

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["scan_id", "target_url", "link_url", "tag_type", "status_code", "estado", "response_time_ms", "error_detail"])

    for link in result["links"]:
        writer.writerow([
            sanitize_csv_cell(result["job_id"]),
            sanitize_csv_cell(result["target_url"]),
            sanitize_csv_cell(link["url"]),
            sanitize_csv_cell(link["tag_type"]),
            sanitize_csv_cell(link["status_code"] if link["status_code"] is not None else "ERR"),
            "ROTO" if link["is_broken"] else "VALIDO",
            sanitize_csv_cell(link["response_time_ms"]),
            sanitize_csv_cell(link["error_detail"] or ""),
        ])

    csv_bytes = output.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="linkpulse-{job_id}.csv"'},
    )


@app.get("/health")
async def health_check():
    db_ok = False
    redis_ok = False
    try:
        async with app.state.db_pool.acquire() as conn:
            await conn.fetchval("SELECT 1")
        db_ok = True
    except Exception as exc:
        logger.error("Fallo de healthcheck PostgreSQL: %s", exc)

    try:
        pong = await app.state.redis.ping()
        redis_ok = bool(pong)
    except Exception as exc:
        logger.error("Fallo de healthcheck Redis: %s", exc)

    healthy = db_ok and redis_ok
    status_code = 200 if healthy else 503
    return JSONResponse(
        status_code=status_code,
        content={
            "status": "ok" if healthy else "degraded",
            "dependencies": {
                "postgres": "up" if db_ok else "down",
                "redis": "up" if redis_ok else "down",
            },
        },
    )


@app.get("/metrics")
async def prometheus_metrics():
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)

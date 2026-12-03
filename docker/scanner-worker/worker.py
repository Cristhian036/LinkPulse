import asyncio
import datetime
import hashlib
import ipaddress
import json
import logging
import os
import re
import socket
import ssl
import time
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

import asyncpg
import httpx
import redis.asyncio as aioredis
from arq.connections import RedisSettings
from bs4 import BeautifulSoup
from prometheus_client import Counter, Gauge, Histogram, start_http_server

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] [scanner-worker:%(process)d] %(message)s",
)
logger = logging.getLogger("linkpulse.worker")

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://linkpulse:linkpulse_secret@postgres:5432/linkpulse")
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
CACHE_TTL_SECONDS = int(os.getenv("CACHE_TTL_SECONDS", "60"))
MAX_LINKS_PER_SCAN = int(os.getenv("MAX_LINKS_PER_SCAN", "100"))
CONCURRENCY_LIMIT = int(os.getenv("CONCURRENCY_LIMIT", "10"))
LINK_TIMEOUT_SECONDS = float(os.getenv("LINK_TIMEOUT_SECONDS", "5.0"))
METRICS_PORT = int(os.getenv("METRICS_PORT") or os.getenv("PORT") or "8001")
WORKER_ID = socket.gethostname()

ALLOWED_INTERNAL_HOSTS = {"demo-site"}
BLOCKED_HOSTNAMES = {"localhost", "localhost.localdomain", "metadata.google.internal"}
SECURITY_HEADER_NAMES = [
    "Strict-Transport-Security",
    "X-Frame-Options",
    "X-Content-Type-Options",
]

# Métricas Prometheus de Producto y Rendimiento
SCANS_TOTAL = Counter(
    "linkpulse_scans_total",
    "Total de escaneos ejecutados por los workers",
    ["status"],
)
BROKEN_LINKS_FOUND_TOTAL = Counter(
    "linkpulse_broken_links_found_total",
    "Total acumulado de enlaces rotos detectados",
)
BROKEN_LINKS_RATIO_PERCENT = Gauge(
    "linkpulse_broken_links_ratio_percent",
    "Porcentaje de enlaces rotos del último escaneo por objetivo",
    ["target"],
)
WEB_HEALTH_SCORE = Gauge(
    "linkpulse_web_health_score",
    "Índice de salud web (0-100) del último escaneo por objetivo",
    ["target"],
)
SSL_DAYS_REMAINING = Gauge(
    "linkpulse_ssl_days_remaining",
    "Días restantes de vigencia del certificado SSL/TLS",
    ["target"],
)
SCAN_DURATION_SECONDS = Histogram(
    "linkpulse_scan_duration_seconds",
    "Duración total de cada escaneo en segundos",
    buckets=(0.1, 0.25, 0.5, 1.0, 2.0, 3.5, 5.0, 10.0, 20.0),
)


async def is_safe_link_url_async(url: str, dns_cache: dict[str, bool]) -> bool:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    hostname = parsed.hostname.lower().rstrip(".")
    if hostname in ALLOWED_INTERNAL_HOSTS:
        return True
    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(".local") or hostname.endswith(".internal"):
        return False
    try:
        ip_obj = ipaddress.ip_address(hostname)
        return not (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_reserved)
    except ValueError:
        if hostname in dns_cache:
            return dns_cache[hostname]
        try:
            loop = asyncio.get_running_loop()
            infos = await asyncio.wait_for(
                loop.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP),
                timeout=2.0,
            )
            for info in infos:
                ip_obj = ipaddress.ip_address(info[4][0])
                if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
                    dns_cache[hostname] = False
                    return False
            dns_cache[hostname] = True
            return True
        except Exception:
            dns_cache[hostname] = False
            return False


def build_cache_key(normalized_url: str) -> str:
    digest = hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()
    return f"linkpulse:cache:{digest}"


def inspect_ssl_certificate_sync(target_url: str) -> dict[str, Any]:
    parsed = urlparse(target_url)
    hostname = parsed.hostname or ""
    if parsed.scheme != "https":
        return {
            "hostname": hostname,
            "is_https": False,
            "is_valid": False,
            "issuer": None,
            "subject": None,
            "not_after": None,
            "days_remaining": None,
            "error_message": "El sitio usa HTTP plano (sin TLS en puerto 443).",
        }

    port = parsed.port or 443
    context = ssl.create_default_context()
    try:
        with socket.create_connection((hostname, port), timeout=5.0) as sock:
            with context.wrap_socket(sock, server_hostname=hostname) as tls_sock:
                cert = tls_sock.getpeercert()
                not_after_raw = cert.get("notAfter")
                not_after_dt: Optional[datetime.datetime] = None
                days_remaining: Optional[int] = None

                if not_after_raw:
                    ts = ssl.cert_time_to_seconds(not_after_raw)
                    not_after_dt = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc)
                    delta = not_after_dt - datetime.datetime.now(tz=datetime.timezone.utc)
                    days_remaining = max(0, delta.days) if delta.total_seconds() >= 0 else delta.days

                issuer_parts = dict(x[0] for x in cert.get("issuer", ()))
                subject_parts = dict(x[0] for x in cert.get("subject", ()))
                issuer_name = issuer_parts.get("organizationName") or issuer_parts.get("commonName") or "Autoridad desconocida"
                subject_name = subject_parts.get("commonName") or hostname

                is_valid = days_remaining is not None and days_remaining >= 0
                return {
                    "hostname": hostname,
                    "is_https": True,
                    "is_valid": is_valid,
                    "issuer": issuer_name,
                    "subject": subject_name,
                    "not_after": not_after_dt,
                    "days_remaining": days_remaining,
                    "error_message": None if is_valid else "Certificado SSL/TLS expirado.",
                }
    except ssl.SSLCertVerificationError as exc:
        return {
            "hostname": hostname,
            "is_https": True,
            "is_valid": False,
            "issuer": None,
            "subject": hostname,
            "not_after": None,
            "days_remaining": 0,
            "error_message": f"Certificado inválido o autofirmado: {exc.verify_message}",
        }
    except Exception as exc:
        return {
            "hostname": hostname,
            "is_https": True,
            "is_valid": False,
            "issuer": None,
            "subject": hostname,
            "not_after": None,
            "days_remaining": None,
            "error_message": f"No se pudo completar handshake TLS en puerto {port}: {exc}",
        }


ALLOWED_LINK_RELS = {
    "stylesheet",
    "icon",
    "shortcut",
    "apple-touch-icon",
    "manifest",
    "preload",
    "modulepreload",
    "canonical",
}

SPA_SKIP_ROUTE_PREFIXES = ("/_next/", "/static/", "/assets/", "/api/", "/__")
SPA_NOISE_DOMAINS = (
    "w3.org",
    "reactjs.org",
    "react.dev",
    "nextjs.org",
    "schema.org",
    "xmlns.com",
    "mozilla.org",
    "github.com/vercel",
)


def extract_links(html: str, base_url: str, max_links: int) -> list[dict[str, str]]:
    soup = BeautifulSoup(html, "html.parser")
    seen: set[str] = set()
    extracted: list[dict[str, str]] = []

    candidates: list[tuple[str, str]] = []
    for tag in soup.find_all("a", href=True):
        candidates.append((tag["href"].strip(), "a"))
    for tag in soup.find_all("img"):
        for attr in ("src", "data-src"):
            val = tag.get(attr)
            if isinstance(val, str) and val.strip():
                candidates.append((val.strip(), "img"))
        srcset = tag.get("srcset")
        if isinstance(srcset, str) and srcset.strip():
            for entry in srcset.split(","):
                part = entry.strip().split(" ")[0].strip()
                if part:
                    candidates.append((part, "img"))
    for tag in soup.find_all("script", src=True):
        candidates.append((tag["src"].strip(), "script"))
    for tag in soup.find_all("link", href=True):
        rels = tag.get("rel") or []
        if isinstance(rels, str):
            rels = [rels]
        if any(r.lower() in ALLOWED_LINK_RELS for r in rels):
            candidates.append((tag["href"].strip(), "link"))

    for raw_ref, tag_type in candidates:
        if not raw_ref or raw_ref.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
            continue
        absolute = urljoin(base_url, raw_ref).split("#")[0]
        parsed = urlparse(absolute)
        if parsed.scheme not in ("http", "https"):
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        extracted.append({"url": absolute, "tag_type": tag_type})
        if len(extracted) >= max_links:
            break

    return extracted


async def discover_spa_and_sitemap_links(
    client: httpx.AsyncClient,
    base_url: str,
    extracted: list[dict[str, str]],
    max_links: int,
    scan_mode: str,
) -> tuple[list[dict[str, str]], int, list[str]]:
    parsed_base = urlparse(base_url)
    origin = f"{parsed_base.scheme}://{parsed_base.netloc}"
    base_host = (parsed_base.hostname or "").lower()
    seen = {item["url"] for item in extracted}
    sources = ["html"]
    pages_crawled = 1

    def add_candidate(raw_url: str, tag_type: str, source_tag: str) -> bool:
        if len(extracted) >= max_links:
            return False
        abs_url = urljoin(base_url, raw_url).split("#")[0]
        p = urlparse(abs_url)
        if p.scheme not in ("http", "https") or abs_url in seen:
            return False
        seen.add(abs_url)
        extracted.append({"url": abs_url, "tag_type": tag_type})
        if source_tag not in sources:
            sources.append(source_tag)
        return True

    has_anchor_links = any(item["tag_type"] == "a" for item in extracted)
    should_inspect_spa = scan_mode == "deep" or not has_anchor_links

    if should_inspect_spa and len(extracted) < max_links:
        # 1. Check sitemap.xml / robots.txt
        sitemap_urls = [f"{origin}/sitemap.xml"]
        try:
            robots_resp = await client.get(f"{origin}/robots.txt", timeout=4.0)
            if robots_resp.status_code == 200:
                for line in robots_resp.text.splitlines():
                    if line.lower().startswith("sitemap:"):
                        sm = line.split(":", 1)[1].strip()
                        if sm and sm not in sitemap_urls:
                            sitemap_urls.append(sm)
        except Exception:
            pass

        for sm_url in sitemap_urls[:2]:
            if len(extracted) >= max_links:
                break
            try:
                sm_resp = await client.get(sm_url, timeout=5.0)
                if sm_resp.status_code == 200 and "<loc>" in sm_resp.text:
                    locs = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", sm_resp.text, re.IGNORECASE)
                    for loc in locs[:40]:
                        if not add_candidate(loc, "sitemap", "sitemap"):
                            break
            except Exception:
                pass

        # 2. Inspect same-origin SPA JS chunks for routes/links
        js_chunks = [
            item["url"]
            for item in extracted
            if item["tag_type"] == "script"
            and (urlparse(item["url"]).hostname or "").lower() == base_host
            and not any(skip in item["url"] for skip in ("polyfills", "webpack", "framework"))
        ]
        # Prioritize app/page/index bundles first
        js_chunks.sort(
            key=lambda u: 0 if any(k in u for k in ("app/page", "app/layout", "main", "index")) else 1
        )
        for js_url in js_chunks[:5]:
            if len(extracted) >= max_links:
                break
            try:
                js_resp = await client.get(js_url, timeout=5.0)
                if js_resp.status_code != 200 or len(js_resp.content) > 600_000:
                    continue
                js_text = js_resp.text
                # Extract static route props like href:"/producto?key=" or to:"/about"
                routes = re.findall(r'(?:href|to|pathname)\s*:\s*["\'](/[^"\'\s`{}*$]+)["\']', js_text)
                for route in routes[:20]:
                    if route.startswith(SPA_SKIP_ROUTE_PREFIXES):
                        continue
                    # Trim trailing query-param key stub like /producto?key= -> keep as /producto if ends with '='
                    clean_route = route.rstrip("=") if route.endswith("=") and "?" in route else route
                    if clean_route.endswith("?"):
                        clean_route = clean_route[:-1]
                    if not add_candidate(clean_route, "a", "spa-bundle"):
                        break

                ext_urls = re.findall(r'https?://[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:/[^\s"\'<>`\\)]*)?', js_text)
                for ext in ext_urls[:15]:
                    low = ext.lower()
                    if any(noise in low for noise in SPA_NOISE_DOMAINS):
                        continue
                    if not add_candidate(ext, "a", "spa-bundle"):
                        break
            except Exception:
                pass

    # 3. In deep mode, crawl up to 6 same-origin HTML pages to find deeper links
    if scan_mode == "deep" and len(extracted) < max_links:
        subpages = [
            item["url"]
            for item in extracted
            if item["tag_type"] == "a"
            and (urlparse(item["url"]).hostname or "").lower() == base_host
            and item["url"].rstrip("/") != base_url.rstrip("/")
        ][:6]
        for sub_url in subpages:
            if len(extracted) >= max_links:
                break
            try:
                sub_resp = await client.get(sub_url, timeout=5.0)
                if sub_resp.status_code == 200 and "html" in sub_resp.headers.get("content-type", "").lower():
                    pages_crawled += 1
                    sub_links = extract_links(sub_resp.text, str(sub_resp.url), max_links - len(extracted))
                    for sl in sub_links:
                        if not add_candidate(sl["url"], sl["tag_type"], "deep-crawl"):
                            break
            except Exception:
                pass

    return extracted, pages_crawled, sources


def _parse_retry_after_seconds(raw_header: str | None, attempt: int) -> float:
    fallback = 1.2 if attempt == 0 else 2.2
    if not raw_header:
        return fallback
    try:
        secs = float(raw_header.strip())
        return max(0.5, min(4.0, secs))
    except ValueError:
        return fallback


async def check_single_link(
    client: httpx.AsyncClient,
    semaphore: asyncio.Semaphore,
    item: dict[str, str],
    dns_cache: dict[str, bool] | None = None,
    allow_rate_limit_retry: bool = False,
) -> dict[str, Any]:
    url = item["url"]
    tag_type = item["tag_type"]

    if not await is_safe_link_url_async(url, dns_cache if dns_cache is not None else {}):
        return {
            "url": url,
            "tag_type": tag_type,
            "status_code": None,
            "is_broken": True,
            "response_time_ms": 0,
            "error_detail": "Bloqueado por filtro anti-SSRF",
        }

    max_attempts = 3 if allow_rate_limit_retry else 1
    async with semaphore:
        start = time.perf_counter()
        try:
            resp: httpx.Response | None = None
            for attempt in range(max_attempts):
                start = time.perf_counter()
                resp = await client.head(url, follow_redirects=True, timeout=LINK_TIMEOUT_SECONDS)
                if resp.status_code in (400, 403, 405, 501):
                    start = time.perf_counter()
                    resp = await client.get(url, follow_redirects=True, timeout=LINK_TIMEOUT_SECONDS)
                if resp.status_code == 429 and attempt + 1 < max_attempts:
                    wait_sec = _parse_retry_after_seconds(resp.headers.get("Retry-After"), attempt)
                    await asyncio.sleep(wait_sec)
                    continue
                break

            assert resp is not None
            elapsed_ms = max(1, int((time.perf_counter() - start) * 1000))
            is_restricted = resp.status_code in (401, 403, 429)
            is_broken = resp.status_code >= 400 and not is_restricted
            err_detail = None
            if resp.status_code == 403:
                err_detail = "Acceso restringido — posible control anti-bots/WAF (HTTP 403)"
            elif resp.status_code == 401:
                err_detail = "Requiere inicio de sesión o credenciales (HTTP 401)"
            elif resp.status_code == 429:
                err_detail = "Límite de solicitudes temporal (HTTP 429)"
            elif is_broken:
                err_detail = f"HTTP {resp.status_code}"
            return {
                "url": url,
                "tag_type": tag_type,
                "status_code": resp.status_code,
                "is_broken": is_broken,
                "access_restricted": is_restricted,
                "response_time_ms": elapsed_ms,
                "error_detail": err_detail,
            }
        except httpx.TimeoutException:
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            return {
                "url": url,
                "tag_type": tag_type,
                "status_code": None,
                "is_broken": True,
                "response_time_ms": elapsed_ms,
                "error_detail": f"Timeout > {LINK_TIMEOUT_SECONDS}s",
            }
        except Exception as exc:
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            return {
                "url": url,
                "tag_type": tag_type,
                "status_code": None,
                "is_broken": True,
                "response_time_ms": elapsed_ms,
                "error_detail": str(exc)[:180],
            }


def compute_scores(link_results: list[dict[str, Any]], ssl_info: dict[str, Any], sec_headers: dict[str, Optional[str]]) -> tuple[float, int]:
    total = len(link_results)
    broken = sum(1 for r in link_results if r["is_broken"])
    valid = total - broken

    broken_ratio_pct = round((broken / total) * 100.0, 2) if total > 0 else 0.0
    valid_ratio = (valid / total) if total > 0 else 1.0

    # 60 pts por enlaces válidos + 25 pts por SSL/TLS + 15 pts por cabeceras de seguridad
    link_points = valid_ratio * 60.0

    ssl_points = 0.0
    if ssl_info["is_https"] and ssl_info["is_valid"]:
        days = ssl_info.get("days_remaining")
        if days is not None and days >= 30:
            ssl_points = 25.0
        elif days is not None and days >= 15:
            ssl_points = 18.0
        else:
            ssl_points = 10.0

    present_headers = sum(1 for h in SECURITY_HEADER_NAMES if sec_headers.get(h))
    header_points = (present_headers / len(SECURITY_HEADER_NAMES)) * 15.0

    health_score = max(0, min(100, int(round(link_points + ssl_points + header_points))))
    return broken_ratio_pct, health_score


async def run_scan(ctx: dict[str, Any], job_id: str, target_url: str) -> dict[str, Any]:
    db_pool: asyncpg.Pool = ctx["db_pool"]
    redis_client: aioredis.Redis = ctx["redis"]
    scan_start = time.perf_counter()

    logger.info("Worker %s iniciando escaneo job_id=%s target=%s", WORKER_ID, job_id, target_url)

    async with db_pool.acquire() as conn:
        await conn.execute(
            "UPDATE scans SET status = 'RUNNING', worker_id = $2 WHERE id = $1::uuid",
            job_id,
            WORKER_ID,
        )

    try:
        async with httpx.AsyncClient(
            headers={"User-Agent": "LinkPulse-Scanner/1.0 (+https://linkpulse.local)"},
            follow_redirects=True,
            timeout=LINK_TIMEOUT_SECONDS,
        ) as client:
            main_resp = await client.get(target_url)
            main_html = main_resp.text if "html" in main_resp.headers.get("content-type", "").lower() else ""

            sec_headers = {
                header: main_resp.headers.get(header)
                for header in SECURITY_HEADER_NAMES
            }

            extracted = extract_links(main_html, str(main_resp.url), MAX_LINKS_PER_SCAN)
            semaphore = asyncio.Semaphore(CONCURRENCY_LIMIT)
            link_tasks = [check_single_link(client, semaphore, item) for item in extracted]
            ssl_task = asyncio.to_thread(inspect_ssl_certificate_sync, target_url)

            link_results, ssl_info = await asyncio.gather(
                asyncio.gather(*link_tasks),
                ssl_task,
            )

        broken_ratio_pct, health_score = compute_scores(link_results, ssl_info, sec_headers)
        total_links = len(link_results)
        broken_links = sum(1 for r in link_results if r["is_broken"])
        valid_links = total_links - broken_links
        duration_sec = time.perf_counter() - scan_start
        duration_ms = int(duration_sec * 1000)
        completed_at = datetime.datetime.now(tz=datetime.timezone.utc)

        async with db_pool.acquire() as conn:
            async with conn.transaction():
                await conn.execute(
                    """
                    UPDATE scans
                    SET status = 'COMPLETED',
                        total_links = $2,
                        valid_links = $3,
                        broken_links = $4,
                        broken_ratio_pct = $5,
                        health_score = $6,
                        security_headers = $7::jsonb,
                        worker_id = $8,
                        scan_duration_ms = $9,
                        completed_at = $10
                    WHERE id = $1::uuid
                    """,
                    job_id,
                    total_links,
                    valid_links,
                    broken_links,
                    broken_ratio_pct,
                    health_score,
                    json.dumps(sec_headers),
                    WORKER_ID,
                    duration_ms,
                    completed_at,
                )

                if link_results:
                    await conn.executemany(
                        """
                        INSERT INTO link_results (scan_id, url, tag_type, status_code, is_broken, response_time_ms, error_detail)
                        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
                        """,
                        [
                            (
                                job_id,
                                r["url"],
                                r["tag_type"],
                                r["status_code"],
                                r["is_broken"],
                                r["response_time_ms"],
                                r["error_detail"],
                            )
                            for r in link_results
                        ],
                    )

                await conn.execute(
                    """
                    INSERT INTO ssl_checks (scan_id, hostname, is_https, is_valid, issuer, subject, not_after, days_remaining, error_message)
                    VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
                    ON CONFLICT (scan_id) DO UPDATE SET
                        is_https = EXCLUDED.is_https,
                        is_valid = EXCLUDED.is_valid,
                        issuer = EXCLUDED.issuer,
                        subject = EXCLUDED.subject,
                        not_after = EXCLUDED.not_after,
                        days_remaining = EXCLUDED.days_remaining,
                        error_message = EXCLUDED.error_message
                    """,
                    job_id,
                    ssl_info["hostname"],
                    ssl_info["is_https"],
                    ssl_info["is_valid"],
                    ssl_info["issuer"],
                    ssl_info["subject"],
                    ssl_info["not_after"],
                    ssl_info["days_remaining"],
                    ssl_info["error_message"],
                )

        # Actualizar métricas Prometheus
        SCANS_TOTAL.labels(status="completed").inc()
        if broken_links > 0:
            BROKEN_LINKS_FOUND_TOTAL.inc(broken_links)
        BROKEN_LINKS_RATIO_PERCENT.labels(target=target_url).set(broken_ratio_pct)
        WEB_HEALTH_SCORE.labels(target=target_url).set(health_score)
        if ssl_info["days_remaining"] is not None:
            SSL_DAYS_REMAINING.labels(target=target_url).set(ssl_info["days_remaining"])
        SCAN_DURATION_SECONDS.observe(duration_sec)

        result_payload = {
            "job_id": job_id,
            "target_url": target_url,
            "status": "COMPLETED",
            "source": "worker",
            "cache_hit": False,
            "worker_id": WORKER_ID,
            "metrics": {
                "total_links": total_links,
                "valid_links": valid_links,
                "broken_links": broken_links,
                "restricted_links": restricted_links,
                "broken_ratio_pct": broken_ratio_pct,
                "health_score": health_score,
                "scan_duration_ms": duration_ms,
            },
            "security_headers": sec_headers,
            "ssl": {
                **ssl_info,
                "not_after": ssl_info["not_after"].isoformat() if ssl_info["not_after"] else None,
            },
            "links": link_results,
            "error_message": None,
            "completed_at": completed_at.isoformat(),
        }

        await redis_client.setex(build_cache_key(target_url), CACHE_TTL_SECONDS, json.dumps(result_payload))
        logger.info(
            "Worker %s completó job_id=%s score=%d broken=%d/%d en %dms",
            WORKER_ID,
            job_id,
            health_score,
            broken_links,
            total_links,
            duration_ms,
        )
        return result_payload

    except Exception as exc:
        duration_sec = time.perf_counter() - scan_start
        SCANS_TOTAL.labels(status="failed").inc()
        SCAN_DURATION_SECONDS.observe(duration_sec)
        logger.exception("Worker %s falló procesando job_id=%s: %s", WORKER_ID, job_id, exc)
        async with db_pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE scans
                SET status = 'FAILED',
                    worker_id = $2,
                    error_message = $3,
                    scan_duration_ms = $4,
                    completed_at = NOW()
                WHERE id = $1::uuid
                """,
                job_id,
                WORKER_ID,
                str(exc)[:300],
                int(duration_sec * 1000),
            )
        raise


async def on_startup(ctx: dict[str, Any]) -> None:
    start_http_server(METRICS_PORT)
    ctx["db_pool"] = await asyncpg.create_pool(dsn=DATABASE_URL, min_size=2, max_size=10)
    ctx["redis"] = aioredis.from_url(REDIS_URL, decode_responses=True)
    logger.info("Worker %s listo. Servidor Prometheus en puerto %d.", WORKER_ID, METRICS_PORT)


async def on_shutdown(ctx: dict[str, Any]) -> None:
    if "redis" in ctx:
        await ctx["redis"].aclose()
    if "db_pool" in ctx:
        await ctx["db_pool"].close()


class WorkerSettings:
    functions = [run_scan]
    on_startup = on_startup
    on_shutdown = on_shutdown
    redis_settings = RedisSettings.from_dsn(REDIS_URL)
    max_jobs = 10
    job_timeout = 60


async def prewarm_dns(urls: list[str]) -> None:
    """Pre-resuelve hostnames únicos para calentar la caché DNS de Docker antes de medir latencias."""
    loop = asyncio.get_running_loop()
    hosts = {
        (urlparse(u).hostname or "").lower()
        for u in urls
        if urlparse(u).hostname
    }
    sem = asyncio.Semaphore(16)

    async def _resolve(host: str) -> None:
        async with sem:
            try:
                await asyncio.wait_for(loop.getaddrinfo(host, None), timeout=1.5)
            except Exception:
                pass

    if hosts:
        await asyncio.gather(*(_resolve(h) for h in hosts))


async def process_bridge_job(redis_client: aioredis.Redis, raw_payload: str) -> None:
    """Procesa un trabajo encolado en Redis por el gateway Node.js (v1) y publica el resultado."""
    payload = json.loads(raw_payload)
    job_id = str(payload["job_id"])
    target_url = str(payload["target_url"])
    max_links = max(1, min(int(payload.get("max_links", MAX_LINKS_PER_SCAN)), 10000))
    scan_mode = "deep" if str(payload.get("scan_mode", "quick")) == "deep" else "quick"
    cache_key = str(payload.get("cache_key") or build_cache_key(target_url))
    scan_start = time.perf_counter()

    logger.info("Worker %s [bridge] iniciando job_id=%s target=%s max_links=%d mode=%s", WORKER_ID, job_id, target_url, max_links, scan_mode)

    timeline: list[dict[str, Any]] = []
    recent_links: list[dict[str, Any]] = []
    last_publish_at = 0.0

    async def publish_progress(
        phase: str,
        processed: int,
        total: int,
        valid: int,
        broken: int,
        restricted: int,
        avg_latency_ms: int,
        force: bool = False,
    ) -> None:
        nonlocal last_publish_at
        now = time.perf_counter()
        if not force and (now - last_publish_at) < 0.25:
            return
        last_publish_at = now
        elapsed_ms = max(0, int((now - scan_start) * 1000))
        percent = 100 if phase == "completed" else (min(99, round((processed / total) * 100)) if total > 0 else (8 if phase == "discovering" else 2))
        prog_payload = {
            "job_id": job_id,
            "status": "RUNNING",
            "worker_id": WORKER_ID,
            "progress": {
                "phase": phase,
                "processed_links": processed,
                "total_links": total,
                "valid_links": valid,
                "broken_links": broken,
                "restricted_links": restricted,
                "percent": percent,
                "elapsed_ms": elapsed_ms,
                "avg_latency_ms": avg_latency_ms,
                "recent_links": list(recent_links),
                "timeline": list(timeline),
            },
        }
        await redis_client.setex(f"linkpulse:job:{job_id}", 3600, json.dumps(prog_payload))
        await redis_client.publish("linkpulse:events", job_id)

    await publish_progress("fetching", 0, 0, 0, 0, 0, 0, force=True)

    try:
        async with httpx.AsyncClient(
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"},
            follow_redirects=True,
            timeout=LINK_TIMEOUT_SECONDS,
            limits=httpx.Limits(max_connections=40, max_keepalive_connections=25, keepalive_expiry=60.0),
            transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0"),
        ) as client:
            main_resp = await client.get(target_url)
            main_html = main_resp.text if "html" in main_resp.headers.get("content-type", "").lower() else ""
            sec_headers = {h: main_resp.headers.get(h) for h in SECURITY_HEADER_NAMES}

            extracted = extract_links(main_html, str(main_resp.url), max_links)
            extracted, pages_crawled, discovery_sources = await discover_spa_and_sitemap_links(
                client,
                str(main_resp.url),
                extracted,
                max_links,
                scan_mode,
            )
            total_to_check = len(extracted)
            await publish_progress("discovering", 0, total_to_check, 0, 0, 0, 0, force=True)
            await prewarm_dns([item["url"] for item in extracted])

            global_sem = asyncio.Semaphore(6 if scan_mode == "deep" else min(CONCURRENCY_LIMIT, 12))
            host_sems: dict[str, asyncio.Semaphore] = {}
            dns_cache: dict[str, bool] = {}
            processed_count = 0
            valid_count = 0
            broken_count = 0
            restricted_count = 0
            latency_sum = 0
            measured_count = 0
            lock = asyncio.Lock()

            async def check_and_track(item: dict[str, str]) -> dict[str, Any]:
                nonlocal processed_count, valid_count, broken_count, restricted_count, latency_sum, measured_count
                if scan_mode == "deep":
                    host = (urlparse(item["url"]).hostname or "unknown").lower()
                    if host not in host_sems:
                        host_sems[host] = asyncio.Semaphore(1)
                    async with host_sems[host]:
                        res = await check_single_link(
                            client,
                            global_sem,
                            item,
                            dns_cache,
                            allow_rate_limit_retry=True,
                        )
                        await asyncio.sleep(0.18)
                else:
                    res = await check_single_link(client, global_sem, item, dns_cache)

                async with lock:
                    processed_count += 1
                    if res.get("access_restricted"):
                        restricted_count += 1
                        pt_status = "restricted"
                    elif res["is_broken"]:
                        broken_count += 1
                        pt_status = "broken"
                    elif res["response_time_ms"] >= 1000:
                        valid_count += 1
                        pt_status = "slow"
                    else:
                        valid_count += 1
                        pt_status = "ok"

                    if res["response_time_ms"] > 0:
                        latency_sum += res["response_time_ms"]
                        measured_count += 1

                    recent_links.insert(0, {
                        "url": res["url"],
                        "status_code": res["status_code"],
                        "is_broken": res["is_broken"],
                        "access_restricted": res.get("access_restricted", False),
                        "response_time_ms": res["response_time_ms"],
                    })
                    if len(recent_links) > 5:
                        recent_links.pop()

                    timeline.append({
                        "elapsed_ms": int((time.perf_counter() - scan_start) * 1000),
                        "processed": processed_count,
                        "valid": valid_count,
                        "broken": broken_count,
                        "restricted": restricted_count,
                        "latency_ms": res["response_time_ms"],
                        "status": pt_status,
                        "label": f"#{processed_count}",
                    })
                    if len(timeline) > 45:
                        timeline.pop(0)

                    avg_ms = round(latency_sum / measured_count) if measured_count > 0 else 0
                    await publish_progress(
                        "verifying",
                        processed_count,
                        total_to_check,
                        valid_count,
                        broken_count,
                        restricted_count,
                        avg_ms,
                        force=(processed_count == total_to_check),
                    )
                return res

            link_tasks = [check_and_track(item) for item in extracted]
            ssl_task = asyncio.to_thread(inspect_ssl_certificate_sync, target_url)

            link_results, ssl_info = await asyncio.gather(
                asyncio.gather(*link_tasks),
                ssl_task,
            )

        broken_ratio_pct, health_score = compute_scores(link_results, ssl_info, sec_headers)
        total_links = len(link_results)
        broken_links = sum(1 for r in link_results if r["is_broken"])
        restricted_links = sum(1 for r in link_results if r.get("access_restricted"))
        valid_links = total_links - broken_links - restricted_links
        duration_sec = time.perf_counter() - scan_start
        duration_ms = int(duration_sec * 1000)
        completed_at = datetime.datetime.now(tz=datetime.timezone.utc)

        SCANS_TOTAL.labels(status="completed").inc()
        if broken_links > 0:
            BROKEN_LINKS_FOUND_TOTAL.inc(broken_links)
        BROKEN_LINKS_RATIO_PERCENT.labels(target=target_url).set(broken_ratio_pct)
        WEB_HEALTH_SCORE.labels(target=target_url).set(health_score)
        if ssl_info["days_remaining"] is not None:
            SSL_DAYS_REMAINING.labels(target=target_url).set(ssl_info["days_remaining"])
        SCAN_DURATION_SECONDS.observe(duration_sec)

        result_payload = {
            "job_id": job_id,
            "target_url": target_url,
            "status": "COMPLETED",
            "source": "worker",
            "cache_hit": False,
            "worker_id": WORKER_ID,
            "metrics": {
                "total_links": total_links,
                "valid_links": valid_links,
                "broken_links": broken_links,
                "restricted_links": restricted_links,
                "broken_ratio_pct": broken_ratio_pct,
                "health_score": health_score,
                "scan_duration_ms": duration_ms,
                "max_links_applied": max_links,
                "scan_mode": scan_mode,
                "pages_crawled": pages_crawled,
                "discovery_sources": discovery_sources,
            },
            "security_headers": sec_headers,
            "ssl": {
                **ssl_info,
                "not_after": ssl_info["not_after"].isoformat() if ssl_info["not_after"] else None,
            },
            "links": link_results,
            "error_message": None,
            "created_at": payload.get("created_at") or completed_at.isoformat(),
            "completed_at": completed_at.isoformat(),
        }

        await redis_client.setex(f"linkpulse:job:{job_id}", 3600, json.dumps(result_payload))
        await redis_client.setex(cache_key, CACHE_TTL_SECONDS, json.dumps(result_payload))
        await redis_client.publish("linkpulse:events", job_id)
        logger.info("Worker %s [bridge] completó job_id=%s score=%d broken=%d/%d en %dms", WORKER_ID, job_id, health_score, broken_links, total_links, duration_ms)

    except Exception as exc:
        duration_sec = time.perf_counter() - scan_start
        SCANS_TOTAL.labels(status="failed").inc()
        SCAN_DURATION_SECONDS.observe(duration_sec)
        logger.exception("Worker %s [bridge] falló job_id=%s: %s", WORKER_ID, job_id, exc)
        fail_payload = {
            "job_id": job_id,
            "target_url": target_url,
            "status": "FAILED",
            "source": "worker",
            "cache_hit": False,
            "worker_id": WORKER_ID,
            "error_message": str(exc)[:300],
            "completed_at": datetime.datetime.now(tz=datetime.timezone.utc).isoformat(),
        }
        await redis_client.setex(f"linkpulse:job:{job_id}", 3600, json.dumps(fail_payload))
        await redis_client.publish("linkpulse:events", job_id)


async def run_bridge_loop() -> None:
    """Bucle principal del worker Docker escuchando trabajos en Redis."""
    start_http_server(METRICS_PORT)
    redis_client = aioredis.from_url(REDIS_URL, decode_responses=True)
    logger.info("Worker %s escuchando cola 'linkpulse:queue:jobs' (Prometheus :%d)", WORKER_ID, METRICS_PORT)
    try:
        while True:
            item = await redis_client.brpop("linkpulse:queue:jobs", timeout=5)
            if item:
                _, raw_payload = item
                await process_bridge_job(redis_client, raw_payload)
    finally:
        await redis_client.aclose()


if __name__ == "__main__":
    asyncio.run(run_bridge_loop())

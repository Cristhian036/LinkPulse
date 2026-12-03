import json
from typing import Any, Optional
import asyncpg


async def create_db_pool(database_url: str) -> asyncpg.Pool:
    return await asyncpg.create_pool(dsn=database_url, min_size=2, max_size=10, command_timeout=10)


async def insert_pending_scan(pool: asyncpg.Pool, target_url: str) -> str:
    query = """
        INSERT INTO scans (target_url, status)
        VALUES ($1, 'PENDING')
        RETURNING id::text
    """
    async with pool.acquire() as conn:
        scan_id = await conn.fetchval(query, target_url)
    return scan_id


async def fetch_scan_details(pool: asyncpg.Pool, scan_id: str) -> Optional[dict[str, Any]]:
    async with pool.acquire() as conn:
        scan_row = await conn.fetchrow(
            """
            SELECT
                id::text AS job_id,
                target_url,
                status,
                total_links,
                valid_links,
                broken_links,
                broken_ratio_pct::float AS broken_ratio_pct,
                health_score,
                security_headers,
                worker_id,
                scan_duration_ms,
                error_message,
                created_at,
                completed_at
            FROM scans
            WHERE id = $1::uuid
            """,
            scan_id,
        )
        if not scan_row:
            return None

        link_rows = await conn.fetch(
            """
            SELECT
                url,
                tag_type,
                status_code,
                is_broken,
                response_time_ms,
                error_detail
            FROM link_results
            WHERE scan_id = $1::uuid
            ORDER BY is_broken DESC, id ASC
            """,
            scan_id,
        )

        ssl_row = await conn.fetchrow(
            """
            SELECT
                hostname,
                is_https,
                is_valid,
                issuer,
                subject,
                not_after,
                days_remaining,
                error_message
            FROM ssl_checks
            WHERE scan_id = $1::uuid
            """,
            scan_id,
        )

    sec_headers = scan_row["security_headers"]
    if isinstance(sec_headers, str):
        sec_headers = json.loads(sec_headers)

    ssl_payload: Optional[dict[str, Any]] = None
    if ssl_row:
        ssl_payload = {
            "hostname": ssl_row["hostname"],
            "is_https": ssl_row["is_https"],
            "is_valid": ssl_row["is_valid"],
            "issuer": ssl_row["issuer"],
            "subject": ssl_row["subject"],
            "not_after": ssl_row["not_after"].isoformat() if ssl_row["not_after"] else None,
            "days_remaining": ssl_row["days_remaining"],
            "error_message": ssl_row["error_message"],
        }

    return {
        "job_id": scan_row["job_id"],
        "target_url": scan_row["target_url"],
        "status": scan_row["status"],
        "source": "worker",
        "cache_hit": False,
        "worker_id": scan_row["worker_id"],
        "metrics": {
            "total_links": scan_row["total_links"],
            "valid_links": scan_row["valid_links"],
            "broken_links": scan_row["broken_links"],
            "broken_ratio_pct": float(scan_row["broken_ratio_pct"]),
            "health_score": scan_row["health_score"],
            "scan_duration_ms": scan_row["scan_duration_ms"],
        },
        "security_headers": sec_headers or {},
        "ssl": ssl_payload,
        "links": [
            {
                "url": r["url"],
                "tag_type": r["tag_type"],
                "status_code": r["status_code"],
                "is_broken": r["is_broken"],
                "response_time_ms": r["response_time_ms"],
                "error_detail": r["error_detail"],
            }
            for r in link_rows
        ],
        "error_message": scan_row["error_message"],
        "created_at": scan_row["created_at"].isoformat() if scan_row["created_at"] else None,
        "completed_at": scan_row["completed_at"].isoformat() if scan_row["completed_at"] else None,
    }

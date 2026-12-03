from prometheus_client import Counter, Histogram

CACHE_HITS_TOTAL = Counter(
    "linkpulse_cache_hits_total",
    "Total de solicitudes resueltas desde caché de Redis (Cache HIT)",
)

CACHE_MISSES_TOTAL = Counter(
    "linkpulse_cache_misses_total",
    "Total de solicitudes enviadas a la cola de workers (Cache MISS)",
)

API_HTTP_REQUESTS_TOTAL = Counter(
    "linkpulse_api_requests_total",
    "Total de peticiones HTTP recibidas por api-gateway",
    ["method", "endpoint", "status"],
)

API_HTTP_DURATION_SECONDS = Histogram(
    "linkpulse_api_request_duration_seconds",
    "Latencia de peticiones HTTP en api-gateway",
    ["endpoint"],
    buckets=(0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0),
)

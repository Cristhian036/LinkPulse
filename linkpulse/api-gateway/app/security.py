import ipaddress
import socket
from urllib.parse import urlparse, urlunparse

ALLOWED_INTERNAL_HOSTS = {"demo-site"}
BLOCKED_HOSTNAMES = {"localhost", "localhost.localdomain", "metadata.google.internal"}
BLOCKED_NETWORKS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
]


class SSRFValidationError(ValueError):
    """Error lanzado cuando una URL viola las políticas anti-SSRF."""


def is_ip_blocked(ip_str: str) -> bool:
    ip_obj = ipaddress.ip_address(ip_str)
    if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_reserved or ip_obj.is_unspecified:
        return True
    return any(ip_obj in net for net in BLOCKED_NETWORKS)


def validate_and_normalize_url(raw_url: str) -> str:
    if not raw_url or not isinstance(raw_url, str):
        raise SSRFValidationError("Debes ingresar una URL válida.")

    cleaned = raw_url.strip()
    if len(cleaned) > 2048:
        raise SSRFValidationError("La URL excede el límite permitido de 2048 caracteres.")

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise SSRFValidationError("Solo se permiten esquemas http:// o https://.")

    if not parsed.hostname:
        raise SSRFValidationError("La URL debe incluir un nombre de host válido.")

    hostname = parsed.hostname.lower().rstrip(".")

    if hostname in ALLOWED_INTERNAL_HOSTS:
        port_part = f":{parsed.port}" if parsed.port else ""
        path = parsed.path or "/"
        return urlunparse((parsed.scheme, f"{hostname}{port_part}", path, "", parsed.query, ""))

    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(".local") or hostname.endswith(".internal"):
        raise SSRFValidationError(f"Host interno bloqueado por seguridad anti-SSRF: {hostname}")

    # 1. Validación directa si el host es una dirección IP literal
    try:
        ipaddress.ip_address(hostname)
        if is_ip_blocked(hostname):
            raise SSRFValidationError(f"Dirección IP privada o reservada bloqueada por filtro anti-SSRF: {hostname}")
    except ValueError:
        # 2. Resolución DNS y verificación de cada IP resuelta para prevenir DNS rebinding
        try:
            addr_info = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
        except socket.gaierror as exc:
            raise SSRFValidationError(f"No se pudo resolver el dominio '{hostname}'.") from exc

        for entry in addr_info:
            resolved_ip = entry[4][0]
            if is_ip_blocked(resolved_ip):
                raise SSRFValidationError(
                    f"El dominio '{hostname}' resuelve a una IP privada/interna bloqueada ({resolved_ip})."
                )

    port_part = f":{parsed.port}" if parsed.port else ""
    path = parsed.path or "/"
    return urlunparse((parsed.scheme, f"{hostname}{port_part}", path, "", parsed.query, ""))

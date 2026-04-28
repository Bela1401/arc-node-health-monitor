from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import re
import socket
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .monitor import MonitorConfig, run_monitor


ASSET_DIR = files("arc_health").joinpath("web_assets")
CONTENT_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
}
HOSTNAME_RE = re.compile(r"^(?=.{1,253}$)(?!-)[A-Za-z0-9.-]+(?<!-)$")
MISSING = object()


@dataclass(slots=True)
class WebConfig:
    bind_host: str
    bind_port: int
    network: str
    expected_chain_id: int | None
    timeout_seconds: float
    stall_threshold_seconds: float
    high_latency_ms: float
    state_dir: Path
    allow_private_targets: bool
    rate_limit_requests: int
    rate_limit_window_seconds: int
    self_target_aliases: frozenset[str]
    self_rpc_url: str | None
    self_execution_metrics_url: str | None
    self_consensus_metrics_url: str | None


@dataclass(slots=True)
class ParsedTarget:
    display_host: str
    resolved_host: str
    probe_mode: str
    monitor_config: MonitorConfig


@dataclass(slots=True)
class ParsedRemoteUrl:
    url: str
    display_host: str
    resolved_ip: str


class InputError(ValueError):
    pass


class RateLimiter:
    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> tuple[bool, int]:
        now = time.time()
        cutoff = now - self.window_seconds
        with self._lock:
            queue = self._events[key]
            while queue and queue[0] < cutoff:
                queue.popleft()
            if len(queue) >= self.limit:
                retry_after = max(1, int(self.window_seconds - (now - queue[0])))
                return False, retry_after
            queue.append(now)
            return True, 0


class ArcHealthWebApp:
    def __init__(self, config: WebConfig) -> None:
        self.config = config
        self.rate_limiter = RateLimiter(
            limit=config.rate_limit_requests,
            window_seconds=config.rate_limit_window_seconds,
        )
        self.config.state_dir.mkdir(parents=True, exist_ok=True)

    def check_target(self, payload: dict[str, Any], client_ip: str) -> tuple[int, dict[str, Any]]:
        allowed, retry_after = self.rate_limiter.allow(client_ip)
        if not allowed:
            return HTTPStatus.TOO_MANY_REQUESTS, {
                "error": "Too many requests from this client.",
                "retry_after_seconds": retry_after,
            }

        try:
            target = _parse_target_request(payload, self.config)
            snapshot = run_monitor(target.monitor_config)
        except InputError as exc:
            return HTTPStatus.BAD_REQUEST, {"error": str(exc)}
        except Exception as exc:  # pragma: no cover - defensive
            return HTTPStatus.INTERNAL_SERVER_ERROR, {
                "error": "The server could not complete the health check.",
                "details": str(exc),
            }

        return HTTPStatus.OK, {
            "target": {
                "display_host": target.display_host,
                "resolved_host": target.resolved_host,
                "probe_mode": target.probe_mode,
                "rpc_url": target.monitor_config.rpc_url,
                "execution_metrics_url": target.monitor_config.execution_metrics_url,
                "consensus_metrics_url": target.monitor_config.consensus_metrics_url,
                "network": target.monitor_config.network,
                "expected_chain_id": target.monitor_config.expected_chain_id,
            },
            "snapshot": snapshot,
        }


class ArcHealthRequestHandler(BaseHTTPRequestHandler):
    server: "ArcHealthWebServer"

    def do_HEAD(self) -> None:  # noqa: N802
        if self.path in {"/", "/index.html"}:
            self._write_head_response("index.html")
            return
        if self.path == "/static/styles.css":
            self._write_head_response("styles.css")
            return
        if self.path == "/static/app.js":
            self._write_head_response("app.js")
            return
        if self.path == "/healthz":
            payload = json.dumps({"status": "ok"}).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        self.send_response(HTTPStatus.NOT_FOUND)
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path in {"/", "/index.html"}:
            self._serve_asset("index.html")
            return
        if self.path == "/static/styles.css":
            self._serve_asset("styles.css")
            return
        if self.path == "/static/app.js":
            self._serve_asset("app.js")
            return
        if self.path == "/healthz":
            self._write_json(HTTPStatus.OK, {"status": "ok"})
            return
        self._write_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/api/check":
            self._write_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._write_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length header."})
            return

        if length <= 0 or length > 4096:
            self._write_json(HTTPStatus.BAD_REQUEST, {"error": "Request body is missing or too large."})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except json.JSONDecodeError:
            self._write_json(HTTPStatus.BAD_REQUEST, {"error": "Request body must be valid JSON."})
            return

        status, body = self.server.app.check_target(payload, self.client_address[0])
        extra_headers: dict[str, str] | None = None
        if status == HTTPStatus.TOO_MANY_REQUESTS and "retry_after_seconds" in body:
            extra_headers = {"Retry-After": str(body["retry_after_seconds"])}
        self._write_json(status, body, extra_headers=extra_headers)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A003
        return

    def _serve_asset(self, name: str) -> None:
        try:
            content = ASSET_DIR.joinpath(name).read_bytes()
        except FileNotFoundError:
            self._write_json(HTTPStatus.NOT_FOUND, {"error": "Asset not found."})
            return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", CONTENT_TYPES.get(Path(name).suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def _write_head_response(self, name: str) -> None:
        try:
            content = ASSET_DIR.joinpath(name).read_bytes()
        except FileNotFoundError:
            self.send_response(HTTPStatus.NOT_FOUND)
            self.end_headers()
            return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", CONTENT_TYPES.get(Path(name).suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _write_json(
        self,
        status: int,
        body: dict[str, Any],
        *,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        payload = json.dumps(body, indent=2, sort_keys=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for key, value in extra_headers.items():
                self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)


class ArcHealthWebServer(ThreadingHTTPServer):
    def __init__(self, server_address: tuple[str, int], app: ArcHealthWebApp) -> None:
        super().__init__(server_address, ArcHealthRequestHandler)
        self.app = app


def main() -> int:
    parser = argparse.ArgumentParser(description="Arc node public health checker web server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host for the HTTP server.")
    parser.add_argument("--port", type=int, default=8080, help="Bind port for the HTTP server.")
    parser.add_argument("--network", default="arc-testnet", help="Default network label.")
    parser.add_argument("--expected-chain-id", type=int, default=5042002, help="Expected Arc chain ID.")
    parser.add_argument("--timeout-seconds", type=float, default=5.0, help="Default probe timeout.")
    parser.add_argument("--stall-threshold-seconds", type=float, default=180.0, help="Block stall threshold.")
    parser.add_argument("--high-latency-ms", type=float, default=1500.0, help="RPC latency threshold.")
    parser.add_argument("--state-dir", default=".state/web-targets", help="Per-target state directory.")
    parser.add_argument(
        "--allow-private-targets",
        action="store_true",
        help="Allow private and loopback targets. Keep disabled for public deployments.",
    )
    parser.add_argument("--rate-limit-requests", type=int, default=15, help="Checks per client in the window.")
    parser.add_argument("--rate-limit-window-seconds", type=int, default=60, help="Window size for rate limiting.")
    parser.add_argument(
        "--self-target-alias",
        dest="self_target_aliases",
        action="append",
        default=[],
        help="Hostname or IP that should be treated as this same server and checked through local node endpoints.",
    )
    parser.add_argument(
        "--self-rpc-url",
        default=None,
        help="Local RPC URL to use when the requested target matches a self-target alias.",
    )
    parser.add_argument(
        "--self-execution-metrics-url",
        default=None,
        help="Local EL metrics URL to use when the requested target matches a self-target alias.",
    )
    parser.add_argument(
        "--self-consensus-metrics-url",
        default=None,
        help="Local CL metrics URL to use when the requested target matches a self-target alias.",
    )
    args = parser.parse_args()

    app = ArcHealthWebApp(
        WebConfig(
            bind_host=args.host,
            bind_port=args.port,
            network=args.network,
            expected_chain_id=args.expected_chain_id,
            timeout_seconds=args.timeout_seconds,
            stall_threshold_seconds=args.stall_threshold_seconds,
            high_latency_ms=args.high_latency_ms,
            state_dir=Path(args.state_dir),
            allow_private_targets=args.allow_private_targets,
            rate_limit_requests=args.rate_limit_requests,
            rate_limit_window_seconds=args.rate_limit_window_seconds,
            self_target_aliases=frozenset(_normalize_alias(item) for item in args.self_target_aliases if item),
            self_rpc_url=args.self_rpc_url,
            self_execution_metrics_url=args.self_execution_metrics_url,
            self_consensus_metrics_url=args.self_consensus_metrics_url,
        )
    )
    server = ArcHealthWebServer((args.host, args.port), app)
    try:
        server.serve_forever()
    except KeyboardInterrupt:  # pragma: no cover - normal shutdown
        pass
    finally:
        server.server_close()
    return 0


def _parse_target_request(payload: dict[str, Any], web_config: WebConfig) -> ParsedTarget:
    direct_rpc_url = _parse_optional_public_https_url(
        payload.get("rpc_url"),
        field_name="rpc_url",
        allow_private_targets=web_config.allow_private_targets,
    )
    explicit_host = _parse_optional_host(payload.get("host"))
    timeout_seconds = _parse_float(
        payload.get("timeout_seconds"),
        default=web_config.timeout_seconds,
        field_name="timeout_seconds",
        minimum=1.0,
        maximum=15.0,
    )
    network = str(payload.get("network") or web_config.network).strip() or web_config.network
    expected_chain_id = _parse_optional_int(
        payload.get("expected_chain_id"),
        default=web_config.expected_chain_id,
        field_name="expected_chain_id",
    )

    if direct_rpc_url is not None:
        display_host = explicit_host or direct_rpc_url.display_host
        resolved_ip = direct_rpc_url.resolved_ip
        probe_mode = "public_rpc_url"
        rpc_url = direct_rpc_url.url
        execution_metrics_url = _parse_optional_public_https_url(
            payload.get("execution_metrics_url"),
            field_name="execution_metrics_url",
            allow_private_targets=web_config.allow_private_targets,
        )
        consensus_metrics_url = _parse_optional_public_https_url(
            payload.get("consensus_metrics_url"),
            field_name="consensus_metrics_url",
            allow_private_targets=web_config.allow_private_targets,
        )
        execution_metrics_url = None if execution_metrics_url is None else execution_metrics_url.url
        consensus_metrics_url = None if consensus_metrics_url is None else consensus_metrics_url.url
    else:
        if not explicit_host:
            raise InputError("Enter either a public HTTPS RPC URL or a public IP or hostname.")
        display_host = explicit_host
        rpc_port = _parse_port(payload.get("rpc_port"), default=8545, field_name="rpc_port")
        execution_metrics_port = _parse_optional_port(
            payload.get("execution_metrics_port", MISSING),
            default=9001,
            field_name="execution_metrics_port",
        )
        consensus_metrics_port = _parse_optional_port(
            payload.get("consensus_metrics_port", MISSING),
            default=29000,
            field_name="consensus_metrics_port",
        )
        resolved_ip = _resolve_host(display_host, allow_private_targets=web_config.allow_private_targets)
        url_host = _url_host(resolved_ip)
        probe_mode = "public_host_ports"
        rpc_url = f"http://{url_host}:{rpc_port}"
        execution_metrics_url = (
            None if execution_metrics_port is None else f"http://{url_host}:{execution_metrics_port}/metrics"
        )
        consensus_metrics_url = (
            None if consensus_metrics_port is None else f"http://{url_host}:{consensus_metrics_port}/metrics"
        )

    if _should_use_self_probe(display_host, resolved_ip, web_config):
        probe_mode = "local_self"
        if web_config.self_rpc_url:
            rpc_url = web_config.self_rpc_url
        if execution_metrics_port is not None and web_config.self_execution_metrics_url:
            execution_metrics_url = web_config.self_execution_metrics_url
        if consensus_metrics_port is not None and web_config.self_consensus_metrics_url:
            consensus_metrics_url = web_config.self_consensus_metrics_url

    target_key = hashlib.sha256(
        f"{probe_mode}|{display_host}|{resolved_ip}|{rpc_url}|{execution_metrics_url}|{consensus_metrics_url}|{expected_chain_id}".encode(
            "utf-8"
        )
    ).hexdigest()[:24]

    monitor_config = MonitorConfig(
        node_name=display_host,
        network=network,
        rpc_url=rpc_url,
        expected_chain_id=expected_chain_id,
        execution_metrics_url=execution_metrics_url,
        consensus_metrics_url=consensus_metrics_url,
        timeout_seconds=timeout_seconds,
        stall_threshold_seconds=web_config.stall_threshold_seconds,
        high_latency_ms=web_config.high_latency_ms,
        state_file=web_config.state_dir / f"{target_key}.json",
        metrics_output=None,
        log_checks=[],
    )

    return ParsedTarget(
        display_host=display_host,
        resolved_host=resolved_ip,
        probe_mode=probe_mode,
        monitor_config=monitor_config,
    )


def _parse_optional_host(value: Any) -> str | None:
    host = str(value or "").strip()
    if not host:
        return None
    return _parse_host(host)


def _parse_host(value: Any) -> str:
    host = str(value or "").strip()
    if not host:
        raise InputError("A public IP or hostname is required.")
    if any(token in host for token in ("://", "/", "\\", "?", "#", "@")):
        raise InputError("Enter only an IP address or hostname, not a full URL.")
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    return host


def _parse_optional_public_https_url(
    value: Any,
    *,
    field_name: str,
    allow_private_targets: bool,
) -> ParsedRemoteUrl | None:
    raw = str(value or "").strip()
    if not raw:
        return None

    parsed = urlsplit(raw)
    if parsed.scheme.lower() != "https":
        raise InputError(f"{field_name} must be a full https:// URL.")
    if not parsed.hostname:
        raise InputError(f"{field_name} must include a hostname.")
    if parsed.username or parsed.password:
        raise InputError(f"{field_name} must not include user credentials.")
    if parsed.query or parsed.fragment:
        raise InputError(f"{field_name} must not include query strings or fragments.")

    normalized_host = parsed.hostname
    resolved_ip = _resolve_host(normalized_host, allow_private_targets=allow_private_targets)
    normalized_netloc = _url_host(normalized_host)
    if parsed.port is not None:
        normalized_netloc = f"{normalized_netloc}:{parsed.port}"
    normalized_path = parsed.path or "/"

    return ParsedRemoteUrl(
        url=urlunsplit(("https", normalized_netloc, normalized_path, "", "")),
        display_host=normalized_host,
        resolved_ip=resolved_ip,
    )


def _parse_port(value: Any, *, default: int, field_name: str) -> int:
    if value in {None, ""}:
        return default
    try:
        port = int(value)
    except (TypeError, ValueError) as exc:
        raise InputError(f"{field_name} must be a valid TCP port.") from exc
    if not 1 <= port <= 65535:
        raise InputError(f"{field_name} must be between 1 and 65535.")
    return port


def _parse_optional_port(value: Any, *, default: int | None, field_name: str) -> int | None:
    if value is MISSING:
        return default
    if value in {None, ""}:
        return None
    return _parse_port(value, default=default or 0, field_name=field_name)


def _parse_optional_int(value: Any, *, default: int | None, field_name: str) -> int | None:
    if value in {None, ""}:
        return default
    try:
        return int(value)
    except (TypeError, ValueError) as exc:
        raise InputError(f"{field_name} must be an integer.") from exc


def _parse_float(
    value: Any,
    *,
    default: float,
    field_name: str,
    minimum: float,
    maximum: float,
) -> float:
    if value in {None, ""}:
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise InputError(f"{field_name} must be numeric.") from exc
    if parsed < minimum or parsed > maximum:
        raise InputError(f"{field_name} must be between {minimum:g} and {maximum:g}.")
    return parsed


def _resolve_host(host: str, *, allow_private_targets: bool) -> str:
    try:
        parsed_ip = ipaddress.ip_address(host)
        _validate_ip(parsed_ip, allow_private_targets=allow_private_targets)
        return str(parsed_ip)
    except ValueError:
        pass

    if not HOSTNAME_RE.fullmatch(host):
        raise InputError("Hostname contains unsupported characters.")

    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise InputError(f"Could not resolve hostname: {host}") from exc

    unique_ips: list[ipaddress._BaseAddress] = []
    seen: set[str] = set()
    for family, _, _, _, sockaddr in infos:
        if family not in {socket.AF_INET, socket.AF_INET6}:
            continue
        candidate = ipaddress.ip_address(sockaddr[0])
        if str(candidate) in seen:
            continue
        seen.add(str(candidate))
        _validate_ip(candidate, allow_private_targets=allow_private_targets)
        unique_ips.append(candidate)

    if not unique_ips:
        raise InputError(f"Could not resolve hostname: {host}")
    return str(unique_ips[0])


def _validate_ip(value: ipaddress._BaseAddress, *, allow_private_targets: bool) -> None:
    if allow_private_targets:
        return
    if not value.is_global:
        raise InputError(
            "This public checker only allows public IPs or hostnames that resolve to public IPs. "
            "Private, loopback, link-local, and reserved ranges are blocked by default."
        )


def _url_host(host: str) -> str:
    if ":" in host and not host.startswith("["):
        return f"[{host}]"
    return host


def _normalize_alias(value: str) -> str:
    candidate = value.strip()
    if candidate.startswith("[") and candidate.endswith("]"):
        candidate = candidate[1:-1]
    return candidate.lower()


def _should_use_self_probe(display_host: str, resolved_ip: str, web_config: WebConfig) -> bool:
    if not web_config.self_target_aliases:
        return False
    display_alias = _normalize_alias(display_host)
    resolved_alias = _normalize_alias(resolved_ip)
    return (
        display_alias in web_config.self_target_aliases
        or resolved_alias in web_config.self_target_aliases
    )


if __name__ == "__main__":
    raise SystemExit(main())

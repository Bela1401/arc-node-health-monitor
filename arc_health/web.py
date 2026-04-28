from __future__ import annotations

import argparse
import errno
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

from .monitor import MonitorConfig, run_monitor


ASSET_DIR = files("arc_health").joinpath("web_assets")
CONTENT_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
}
HOSTNAME_RE = re.compile(r"^(?=.{1,253}$)(?!-)[A-Za-z0-9.-]+(?<!-)$")
DEFAULT_REMOTE_PORTS = {
    "rpc": 8545,
    "execution_metrics": 9001,
    "consensus_metrics": 29000,
}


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
            port_details = _check_public_ports(target.resolved_host, self.config.timeout_seconds)
            diagnostics = _build_public_diagnostics(snapshot, port_details)
        except InputError as exc:
            return HTTPStatus.BAD_REQUEST, {"error": str(exc)}
        except Exception as exc:  # pragma: no cover - defensive
            return HTTPStatus.INTERNAL_SERVER_ERROR, {
                "error": "The server could not complete the health check.",
                "details": str(exc),
            }

        rpc = snapshot["checks"]["rpc"]
        execution = snapshot["checks"]["execution_metrics"]
        consensus = snapshot["checks"]["consensus_metrics"]

        return HTTPStatus.OK, {
            "target": target.display_host,
            "mode": target.probe_mode,
            "overall": snapshot["overall"]["status"],
            "rpc": {
                "reachable": bool(rpc["success"]),
                "latencyMs": rpc["latency_ms"],
                "blockNumber": rpc["block_number"],
                "chainId": rpc["chain_id"],
                "clientVersion": rpc["client_version"],
                "peerCount": rpc["peer_count"],
                "syncing": rpc["syncing"],
                "syncDistance": rpc["sync_distance"],
                "error": rpc["error"],
            },
            "metrics": {
                "execution": {
                    "reachable": bool(execution["success"]),
                    "latencyMs": execution["latency_ms"],
                    "httpStatus": execution["http_status"],
                    "prometheusText": execution.get("prometheus_text"),
                    "sampleCount": execution.get("sample_count"),
                    "bytesRead": execution.get("bytes_read"),
                    "truncated": execution.get("truncated"),
                    "contentType": execution.get("content_type"),
                    "error": execution["error"],
                },
                "consensus": {
                    "reachable": bool(consensus["success"]),
                    "latencyMs": consensus["latency_ms"],
                    "httpStatus": consensus["http_status"],
                    "prometheusText": consensus.get("prometheus_text"),
                    "sampleCount": consensus.get("sample_count"),
                    "bytesRead": consensus.get("bytes_read"),
                    "truncated": consensus.get("truncated"),
                    "contentType": consensus.get("content_type"),
                    "error": consensus["error"],
                },
            },
            "ports": {str(item["port"]): item["status"] for item in port_details},
            "portDetails": port_details,
            "diagnostics": diagnostics,
            "targetDetails": {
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
        if self.path == "/static/arc-logo.svg":
            self._serve_asset("arc-logo.svg")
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
        help="Hostname or IP that may be checked via local self-host mode when mode=local_self is explicitly requested.",
    )
    parser.add_argument(
        "--self-rpc-url",
        default=None,
        help="Local RPC URL to use for explicit local self-host checks.",
    )
    parser.add_argument(
        "--self-execution-metrics-url",
        default=None,
        help="Local EL metrics URL to use for explicit local self-host checks.",
    )
    parser.add_argument(
        "--self-consensus-metrics-url",
        default=None,
        help="Local CL metrics URL to use for explicit local self-host checks.",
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
    requested_mode = str(payload.get("mode") or "remote").strip().lower()
    if requested_mode not in {"remote", "local_self"}:
        raise InputError("mode must be either 'remote' or 'local_self'.")

    timeout_seconds = _parse_float(
        payload.get("timeout_seconds"),
        default=web_config.timeout_seconds,
        field_name="timeout_seconds",
        minimum=1.0,
        maximum=5.0,
    )
    network = str(payload.get("network") or web_config.network).strip() or web_config.network
    expected_chain_id = _parse_optional_int(
        payload.get("expected_chain_id"),
        default=web_config.expected_chain_id,
        field_name="expected_chain_id",
    )

    if requested_mode == "remote":
        for field_name in (
            "rpc_url",
            "execution_metrics_url",
            "consensus_metrics_url",
            "rpc_port",
            "execution_metrics_port",
            "consensus_metrics_port",
        ):
            value = payload.get(field_name)
            if value not in {None, ""}:
                raise InputError(
                    "Remote public mode accepts only a public IP or hostname. "
                    "Do not send custom URLs or ports."
                )

        display_host = _parse_target(payload.get("target", payload.get("host")))
        resolved_ip = _resolve_host(display_host, allow_private_targets=web_config.allow_private_targets)
        url_host = _url_host(resolved_ip)
        rpc_url = f"http://{url_host}:{DEFAULT_REMOTE_PORTS['rpc']}"
        execution_metrics_url = f"http://{url_host}:{DEFAULT_REMOTE_PORTS['execution_metrics']}/metrics"
        consensus_metrics_url = f"http://{url_host}:{DEFAULT_REMOTE_PORTS['consensus_metrics']}/metrics"
        probe_mode = "remote"
    else:
        display_host = _parse_target(payload.get("target", payload.get("host")))
        resolved_ip = _resolve_host(display_host, allow_private_targets=True)
        if not _should_use_self_probe(display_host, resolved_ip, web_config):
            raise InputError("This target is not configured as a local self-host alias.")
        probe_mode = "local_self"
        rpc_url = web_config.self_rpc_url or "http://127.0.0.1:8545"
        execution_metrics_url = web_config.self_execution_metrics_url
        consensus_metrics_url = web_config.self_consensus_metrics_url

    target_key = _build_target_key(
        probe_mode,
        display_host,
        resolved_ip,
        rpc_url,
        execution_metrics_url,
        consensus_metrics_url,
        expected_chain_id,
    )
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


def _parse_target(value: Any) -> str:
    target = str(value or "").strip()
    if not target:
        raise InputError("A public Arc node IP or hostname is required.")
    if any(token in target for token in ("://", "/", "\\", "?", "#", "@")):
        raise InputError("Enter only a public IP or hostname, not a full URL.")
    if target.startswith("[") and target.endswith("]"):
        target = target[1:-1]
    if ":" in target:
        try:
            ipaddress.ip_address(target)
        except ValueError as exc:
            raise InputError(
                "Enter only a bare hostname or IP. Custom ports and URL fragments are not allowed."
            ) from exc
    return target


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
            "Private, loopback, link-local, multicast, and reserved ranges are blocked."
        )


def _build_target_key(*parts: Any) -> str:
    payload = "::".join("" if part is None else str(part) for part in parts)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def _check_public_ports(host: str, timeout_seconds: float) -> list[dict[str, Any]]:
    return [
        _probe_tcp_port(host, port, timeout_seconds)
        for port in (
            DEFAULT_REMOTE_PORTS["rpc"],
            DEFAULT_REMOTE_PORTS["execution_metrics"],
            DEFAULT_REMOTE_PORTS["consensus_metrics"],
        )
    ]


def _probe_tcp_port(host: str, port: int, timeout_seconds: float) -> dict[str, Any]:
    start = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=timeout_seconds):
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            return {
                "port": port,
                "status": "open",
                "latencyMs": latency_ms,
                "error": None,
            }
    except socket.timeout:
        return {
            "port": port,
            "status": "timeout",
            "latencyMs": None,
            "error": "Connection timed out.",
        }
    except ConnectionRefusedError:
        return {
            "port": port,
            "status": "connection_refused",
            "latencyMs": None,
            "error": "Connection refused.",
        }
    except OSError as exc:
        if exc.errno == errno.ECONNREFUSED:
            status = "connection_refused"
        elif exc.errno in {errno.ETIMEDOUT, errno.EHOSTUNREACH, errno.ENETUNREACH}:
            status = "timeout"
        else:
            status = "closed"
        return {
            "port": port,
            "status": status,
            "latencyMs": None,
            "error": str(exc),
        }


def _build_public_diagnostics(
    snapshot: dict[str, Any],
    port_details: list[dict[str, Any]],
) -> list[dict[str, str]]:
    diagnostics: list[dict[str, str]] = []
    rpc = snapshot["checks"]["rpc"]
    execution = snapshot["checks"]["execution_metrics"]
    consensus = snapshot["checks"]["consensus_metrics"]
    block = snapshot["block_observation"]
    port_by_number = {item["port"]: item for item in port_details}

    if rpc["success"] is False:
        rpc_port = port_by_number.get(DEFAULT_REMOTE_PORTS["rpc"])
        diagnostics.append(
            _diagnostic(
                severity="critical",
                title="RPC port 8545 is not publicly reachable",
                message=_port_message(
                    rpc_port,
                    "The checker could not complete JSON-RPC calls against the submitted node.",
                ),
                suggested_fix=(
                    "Check firewall rules, Docker port mapping, the RPC bind address, and confirm the node exposes "
                    "a public read-only RPC endpoint."
                ),
                affected_service="RPC",
            )
        )

    if rpc["success"] and block["progressing"] is False:
        diagnostics.append(
            _diagnostic(
                severity="warning",
                title="RPC is reachable, but block progression is not detected",
                message=(
                    "The checker reached the RPC endpoint and read the latest block, but block height did not move "
                    "within the configured stall threshold."
                ),
                suggested_fix=(
                    "Check sync status, consensus connectivity, peer health, and compare the latest block height "
                    "with a trusted Arc RPC."
                ),
                affected_service="Sync / RPC",
            )
        )

    if rpc["success"] and rpc.get("chain_id_matches_expected") is False:
        diagnostics.append(
            _diagnostic(
                severity="critical",
                title="RPC chain ID does not match Arc Testnet",
                message=(
                    f"Expected chain ID {snapshot['config']['expected_chain_id']}, but the public endpoint returned "
                    f"{rpc.get('chain_id')}."
                ),
                suggested_fix="Confirm the operator submitted an Arc Testnet RPC endpoint and not another EVM chain.",
                affected_service="RPC / Network",
            )
        )

    if execution["configured"] and execution["success"] is False:
        execution_port = port_by_number.get(DEFAULT_REMOTE_PORTS["execution_metrics"])
        diagnostics.append(
            _diagnostic(
                severity="warning",
                title="Execution metrics unreachable",
                message=_port_message(
                    execution_port,
                    "The execution metrics endpoint did not respond with public Prometheus data.",
                ),
                suggested_fix=(
                    "Expose port 9001 if public metrics are intended, verify the metrics service is enabled, and "
                    "check firewall or container port publishing."
                ),
                affected_service="Execution metrics",
            )
        )

    if consensus["configured"] and consensus["success"] is False:
        consensus_port = port_by_number.get(DEFAULT_REMOTE_PORTS["consensus_metrics"])
        diagnostics.append(
            _diagnostic(
                severity="warning",
                title="Consensus metrics unreachable",
                message=_port_message(
                    consensus_port,
                    "The consensus metrics endpoint did not respond with public Prometheus data.",
                ),
                suggested_fix=(
                    "Expose port 29000 if public metrics are intended, verify the consensus metrics service is "
                    "enabled, and check firewall or container port publishing."
                ),
                affected_service="Consensus metrics",
            )
        )

    if not diagnostics:
        diagnostics.append(
            _diagnostic(
                severity="healthy",
                title="Node public endpoints look healthy",
                message=(
                    "RPC and the configured public metrics endpoints responded successfully, and the latest block "
                    "looks current from the public internet."
                ),
                suggested_fix="No immediate action required. Keep monitoring for latency drift or sync stalls.",
                affected_service="All services",
            )
        )
    return diagnostics


def _diagnostic(
    *,
    severity: str,
    title: str,
    message: str,
    suggested_fix: str,
    affected_service: str,
) -> dict[str, str]:
    return {
        "severity": severity,
        "title": title,
        "message": message,
        "suggestedFix": suggested_fix,
        "affectedService": affected_service,
    }


def _port_message(port_detail: dict[str, Any] | None, fallback: str) -> str:
    if not port_detail:
        return fallback
    status = port_detail["status"]
    if status == "open":
        return fallback
    if status == "connection_refused":
        return f"Port {port_detail['port']} is reachable at the TCP level but refused the connection."
    if status == "timeout":
        return f"Port {port_detail['port']} timed out from the public internet."
    return f"Port {port_detail['port']} appears closed or unreachable from the public internet."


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

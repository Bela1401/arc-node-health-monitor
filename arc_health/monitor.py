from __future__ import annotations

import json
import re
import socket
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


PRIMARY_CHECKS = ("rpc", "execution_metrics", "consensus_metrics")
STATUS_CODE_BY_NAME = {
    "unknown": -1,
    "critical": 0,
    "warning": 1,
    "healthy": 2,
}
USER_AGENT = "arc-health-monitor/0.1"
MAX_RPC_RESPONSE_BYTES = 262_144
MAX_METRICS_RESPONSE_BYTES = 524_288


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


@dataclass(slots=True)
class LogCheckConfig:
    name: str
    path: Path
    pattern: str
    tail_lines: int = 2000
    ignore_case: bool = True


@dataclass(slots=True)
class MonitorConfig:
    node_name: str
    network: str
    rpc_url: str
    expected_chain_id: int | None
    execution_metrics_url: str | None
    consensus_metrics_url: str | None
    timeout_seconds: float
    stall_threshold_seconds: float
    high_latency_ms: float
    state_file: Path
    metrics_output: Path | None = None
    log_checks: list[LogCheckConfig] = field(default_factory=list)


def load_config(config_path: str | None, overrides: dict[str, Any]) -> MonitorConfig:
    base: dict[str, Any] = {}
    if config_path:
        base = json.loads(Path(config_path).read_text(encoding="utf-8"))

    merged: dict[str, Any] = {
        "node_name": socket.gethostname(),
        "network": "arc-testnet",
        "rpc_url": "http://127.0.0.1:8545",
        "expected_chain_id": None,
        "execution_metrics_url": None,
        "consensus_metrics_url": None,
        "timeout_seconds": 5.0,
        "stall_threshold_seconds": 180.0,
        "high_latency_ms": 1500.0,
        "state_file": ".state/arc-node-health-state.json",
        "metrics_output": None,
        "log_checks": [],
    }
    merged.update(base)

    for key, value in overrides.items():
        if value is not None:
            merged[key] = value

    log_checks = [
        LogCheckConfig(
            name=str(item["name"]),
            path=Path(item["path"]),
            pattern=str(item["pattern"]),
            tail_lines=int(item.get("tail_lines", 2000)),
            ignore_case=bool(item.get("ignore_case", True)),
        )
        for item in merged.get("log_checks", [])
    ]

    return MonitorConfig(
        node_name=str(merged["node_name"]),
        network=str(merged["network"]),
        rpc_url=str(merged["rpc_url"]),
        expected_chain_id=(
            None if merged["expected_chain_id"] is None else int(merged["expected_chain_id"])
        ),
        execution_metrics_url=(
            None if not merged["execution_metrics_url"] else str(merged["execution_metrics_url"])
        ),
        consensus_metrics_url=(
            None if not merged["consensus_metrics_url"] else str(merged["consensus_metrics_url"])
        ),
        timeout_seconds=float(merged["timeout_seconds"]),
        stall_threshold_seconds=float(merged["stall_threshold_seconds"]),
        high_latency_ms=float(merged["high_latency_ms"]),
        state_file=Path(str(merged["state_file"])),
        metrics_output=(
            None if not merged.get("metrics_output") else Path(str(merged["metrics_output"]))
        ),
        log_checks=log_checks,
    )


def run_monitor(config: MonitorConfig) -> dict[str, Any]:
    now = time.time()
    iso_now = datetime.fromtimestamp(now, tz=timezone.utc).isoformat()
    state = _load_state(config.state_file)

    rpc_result = _check_rpc(config)
    execution_result = _check_metrics_endpoint(
        "execution_metrics",
        config.execution_metrics_url,
        config.timeout_seconds,
    )
    consensus_result = _check_metrics_endpoint(
        "consensus_metrics",
        config.consensus_metrics_url,
        config.timeout_seconds,
    )

    block_observation = _evaluate_block_observation(
        state=state,
        now=now,
        stall_threshold_seconds=config.stall_threshold_seconds,
        rpc_result=rpc_result,
    )

    execution_service = _derive_execution_service_state(rpc_result, execution_result)
    consensus_service = _derive_consensus_service_state(
        rpc_result,
        consensus_result,
        block_observation,
    )
    log_results = [_run_log_check(log_check) for log_check in config.log_checks]

    checks = {
        "rpc": rpc_result,
        "execution_metrics": execution_result,
        "consensus_metrics": consensus_result,
    }

    _update_check_state(state, checks, now)
    status_name, notes, summary = _derive_overall_status(
        config=config,
        checks=checks,
        block_observation=block_observation,
        execution_service=execution_service,
        consensus_service=consensus_service,
    )

    current_failed_checks = sum(
        1 for result in checks.values() if result["configured"] and result["success"] is False
    )
    if any(result["configured"] and result["success"] for result in checks.values()):
        state["overall"]["last_success_timestamp"] = now
    state["overall"]["runs_total"] += 1
    if status_name in {"critical", "unknown"}:
        state["overall"]["failures_total"] += 1

    snapshot = {
        "generated_at": iso_now,
        "generated_at_epoch": now,
        "node_name": config.node_name,
        "network": config.network,
        "overall": {
            "status": status_name,
            "status_code": STATUS_CODE_BY_NAME[status_name],
            "summary": summary,
            "notes": notes,
        },
        "config": {
            "rpc_url": config.rpc_url,
            "expected_chain_id": config.expected_chain_id,
            "execution_metrics_url": config.execution_metrics_url,
            "consensus_metrics_url": config.consensus_metrics_url,
            "timeout_seconds": config.timeout_seconds,
            "stall_threshold_seconds": config.stall_threshold_seconds,
            "high_latency_ms": config.high_latency_ms,
            "state_file": str(config.state_file),
        },
        "checks": checks,
        "services": {
            "execution": execution_service,
            "consensus": consensus_service,
        },
        "block_observation": block_observation,
        "log_checks": log_results,
        "counters": {
            "current_failed_checks": current_failed_checks,
            "total_runs": state["overall"]["runs_total"],
            "overall_failures_total": state["overall"]["failures_total"],
            "checks": state["checks"],
        },
        "state_timestamps": {
            "overall_last_success_timestamp": state["overall"]["last_success_timestamp"],
            "block_last_progress_timestamp": state["block"].get("last_progress_timestamp"),
        },
    }

    _save_state(config.state_file, state)
    return snapshot


def render_text(snapshot: dict[str, Any]) -> str:
    overall = snapshot["overall"]
    rpc = snapshot["checks"]["rpc"]
    block = snapshot["block_observation"]
    execution = snapshot["checks"]["execution_metrics"]
    consensus = snapshot["checks"]["consensus_metrics"]
    lines = [
        f"Arc node health: {overall['status'].upper()}",
        f"Node: {snapshot['node_name']} ({snapshot['network']})",
        f"RPC: {_format_check_line(rpc)}",
        f"Execution metrics: {_format_check_line(execution)}",
        f"Consensus metrics: {_format_check_line(consensus)}",
    ]
    if block["block_number"] is not None:
        progressing = "yes" if block["progressing"] else "no"
        lines.append(
            "Block: "
            f"{block['block_number']} "
            f"(progressing={progressing}, delta={block['block_delta']}, "
            f"seconds_since_last_progress={_format_optional_number(block['seconds_since_last_progress'], 1)})"
        )
    else:
        lines.append("Block: unavailable")

    if overall["notes"]:
        lines.append("Notes:")
        for note in overall["notes"]:
            lines.append(f"- {note}")

    return "\n".join(lines)


def render_discord(snapshot: dict[str, Any]) -> str:
    overall = snapshot["overall"]
    rpc = snapshot["checks"]["rpc"]
    execution = snapshot["checks"]["execution_metrics"]
    consensus = snapshot["checks"]["consensus_metrics"]
    block = snapshot["block_observation"]
    services = snapshot["services"]

    lines = [
        f"**Arc node health: {overall['status'].upper()}**",
        f"Node: `{snapshot['node_name']}` on `{snapshot['network']}`",
        f"RPC: {_format_compact_check(rpc)}",
        f"EL metrics: {_format_compact_check(execution)}",
        f"CL metrics: {_format_compact_check(consensus)}",
        f"Execution service: {'up' if services['execution']['up'] else 'down'}",
        f"Consensus service: {'up' if services['consensus']['up'] else 'down'}",
    ]
    if block["block_number"] is not None:
        lines.append(
            f"Latest block: `{block['block_number']}` | progressing: "
            f"`{'yes' if block['progressing'] else 'no'}`"
        )
    if overall["notes"]:
        lines.append("Notes:")
        for note in overall["notes"]:
            lines.append(f"- {note}")
    return "\n".join(lines)


def _check_metrics_endpoint(name: str, url: str | None, timeout_seconds: float) -> dict[str, Any]:
    result = {
        "name": name,
        "configured": bool(url),
        "endpoint": url,
        "success": None,
        "latency_ms": None,
        "http_status": None,
        "sample_count": None,
        "prometheus_text": None,
        "content_type": None,
        "bytes_read": None,
        "truncated": False,
        "error": None,
        "status": "not_configured" if not url else "pending",
    }
    if not url:
        return result

    start = time.perf_counter()
    try:
        with _open_request(
            Request(url, headers={"Accept": "text/plain, */*", "User-Agent": USER_AGENT}, method="GET"),
            timeout_seconds,
        ) as response:
            raw_body, truncated = _read_limited_prefix(response, MAX_METRICS_RESPONSE_BYTES)
            body = raw_body.decode("utf-8", errors="replace")
            latency_ms = (time.perf_counter() - start) * 1000
            sample_count = sum(
                1
                for line in body.splitlines()
                if line.strip() and not line.lstrip().startswith("#")
            )
            prometheus_text = _looks_like_prometheus_text(body)
            success = 200 <= response.status < 300 and prometheus_text
            result.update(
                {
                    "success": success,
                    "latency_ms": round(latency_ms, 2),
                    "http_status": response.status,
                    "sample_count": sample_count,
                    "prometheus_text": prometheus_text,
                    "content_type": response.headers.get("Content-Type"),
                    "bytes_read": len(raw_body),
                    "truncated": truncated,
                    "status": (
                        "ok"
                        if success
                        else "http_error"
                        if not 200 <= response.status < 300
                        else "unexpected_format"
                    ),
                    "error": None if success else "Response did not look like Prometheus text.",
                }
            )
    except HTTPError as exc:
        latency_ms = (time.perf_counter() - start) * 1000
        result.update(
            {
                "success": False,
                "latency_ms": round(latency_ms, 2),
                "http_status": exc.code,
                "error": str(exc),
                "status": "http_error",
            }
        )
    except URLError as exc:
        result.update({"success": False, "error": str(exc.reason), "status": "network_error"})
    except Exception as exc:  # pragma: no cover - defensive
        result.update({"success": False, "error": str(exc), "status": "error"})
    return result


def _check_rpc(config: MonitorConfig) -> dict[str, Any]:
    result = {
        "name": "rpc",
        "configured": bool(config.rpc_url),
        "endpoint": config.rpc_url,
        "success": None,
        "latency_ms": None,
        "block_number": None,
        "chain_id": None,
        "expected_chain_id": config.expected_chain_id,
        "chain_id_matches_expected": None,
        "client_version": None,
        "peer_count": None,
        "syncing": None,
        "highest_block": None,
        "sync_distance": None,
        "error": None,
        "status": "not_configured" if not config.rpc_url else "pending",
    }
    if not config.rpc_url:
        return result

    start = time.perf_counter()
    try:
        block_response = _post_json_rpc(config.rpc_url, "eth_blockNumber", [], config.timeout_seconds)
        latency_ms = (time.perf_counter() - start) * 1000
        block_number = int(block_response["result"], 16)
        result.update(
            {
                "success": True,
                "latency_ms": round(latency_ms, 2),
                "block_number": block_number,
                "status": "ok",
            }
        )
        chain_id = _fetch_chain_id(config.rpc_url, config.timeout_seconds)
        result["chain_id"] = chain_id
        if config.expected_chain_id is not None and chain_id is not None:
            result["chain_id_matches_expected"] = chain_id == config.expected_chain_id

        client_version_response = _try_post_json_rpc(
            config.rpc_url,
            "web3_clientVersion",
            [],
            config.timeout_seconds,
        )
        if client_version_response and isinstance(client_version_response.get("result"), str):
            result["client_version"] = client_version_response["result"]

        peer_count_response = _try_post_json_rpc(
            config.rpc_url,
            "net_peerCount",
            [],
            config.timeout_seconds,
        )
        peer_count_value = peer_count_response.get("result") if peer_count_response else None
        if isinstance(peer_count_value, str):
            try:
                result["peer_count"] = int(peer_count_value, 16)
            except ValueError:
                result["peer_count"] = None

        syncing_response = _try_post_json_rpc(
            config.rpc_url,
            "eth_syncing",
            [],
            config.timeout_seconds,
        )
        syncing_value = syncing_response.get("result") if syncing_response else None
        if syncing_value is False:
            result["syncing"] = False
            result["sync_distance"] = 0
        elif isinstance(syncing_value, dict):
            highest_block = _parse_hex_maybe(syncing_value.get("highestBlock"))
            current_block = _parse_hex_maybe(syncing_value.get("currentBlock")) or block_number
            result["syncing"] = True
            result["highest_block"] = highest_block
            if highest_block is not None and current_block is not None:
                result["sync_distance"] = max(0, highest_block - current_block)
    except Exception as exc:
        result.update({"success": False, "error": str(exc), "status": "error"})
    return result


def _post_json_rpc(url: str, method: str, params: list[Any], timeout_seconds: float) -> dict[str, Any]:
    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": method,
            "params": params,
        }
    ).encode("utf-8")
    request = Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    with _open_request(request, timeout_seconds) as response:
        if response.status < 200 or response.status >= 300:
            raise RuntimeError(f"RPC returned HTTP {response.status}")
        data = json.loads(_read_limited(response, MAX_RPC_RESPONSE_BYTES).decode("utf-8"))
    if "error" in data:
        raise RuntimeError(str(data["error"]))
    return data


def _try_post_json_rpc(
    url: str,
    method: str,
    params: list[Any],
    timeout_seconds: float,
) -> dict[str, Any] | None:
    try:
        return _post_json_rpc(url, method, params, timeout_seconds)
    except Exception:
        return None


def _fetch_chain_id(url: str, timeout_seconds: float) -> int | None:
    eth_chain_id_response = _try_post_json_rpc(url, "eth_chainId", [], timeout_seconds)
    eth_chain_id_value = eth_chain_id_response.get("result") if eth_chain_id_response else None
    if isinstance(eth_chain_id_value, str):
        try:
            return int(eth_chain_id_value, 16)
        except ValueError:
            return None

    net_version_response = _try_post_json_rpc(url, "net_version", [], timeout_seconds)
    net_version_value = net_version_response.get("result") if net_version_response else None
    if isinstance(net_version_value, str):
        try:
            return int(net_version_value)
        except ValueError:
            return None
    return None


def _open_request(request: Request, timeout_seconds: float):
    opener = build_opener(_NoRedirectHandler())
    return opener.open(request, timeout=timeout_seconds)


def _read_limited(response: Any, limit_bytes: int) -> bytes:
    body = response.read(limit_bytes + 1)
    if len(body) > limit_bytes:
        raise RuntimeError(f"Response exceeded {limit_bytes} bytes.")
    return body


def _read_limited_prefix(response: Any, limit_bytes: int) -> tuple[bytes, bool]:
    body = response.read(limit_bytes + 1)
    if len(body) > limit_bytes:
        return body[:limit_bytes], True
    return body, False


def _looks_like_prometheus_text(body: str) -> bool:
    lines = [line.strip() for line in body.splitlines() if line.strip()]
    if not lines:
        return False
    if any(line.startswith("# HELP ") or line.startswith("# TYPE ") for line in lines[:20]):
        return True
    metric_pattern = re.compile(r"^[A-Za-z_:][A-Za-z0-9_:]*(\{[^}]*\})?\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$")
    return any(metric_pattern.match(line) for line in lines[:80] if not line.startswith("#"))


def _parse_hex_maybe(value: Any) -> int | None:
    if not isinstance(value, str):
        return None
    try:
        return int(value, 16)
    except ValueError:
        return None


def _evaluate_block_observation(
    state: dict[str, Any],
    now: float,
    stall_threshold_seconds: float,
    rpc_result: dict[str, Any],
) -> dict[str, Any]:
    previous_block_number = state["block"].get("last_number")
    last_progress_timestamp = state["block"].get("last_progress_timestamp")
    block_number = rpc_result.get("block_number") if rpc_result.get("success") else None

    if block_number is None:
        seconds_since_last_progress = (
            None
            if last_progress_timestamp is None
            else round(max(0.0, now - last_progress_timestamp), 2)
        )
        return {
            "block_number": None,
            "previous_block_number": previous_block_number,
            "block_delta": None,
            "progressing": None,
            "regressed": False,
            "seconds_since_last_progress": seconds_since_last_progress,
            "stall_threshold_seconds": stall_threshold_seconds,
        }

    regressed = previous_block_number is not None and block_number < previous_block_number
    if previous_block_number is None or block_number > previous_block_number:
        last_progress_timestamp = now
    elif last_progress_timestamp is None:
        last_progress_timestamp = now

    state["block"]["last_number"] = block_number
    state["block"]["last_progress_timestamp"] = last_progress_timestamp

    seconds_since_last_progress = round(max(0.0, now - last_progress_timestamp), 2)
    progressing = (
        True
        if previous_block_number is None
        else seconds_since_last_progress <= stall_threshold_seconds and not regressed
    )
    block_delta = None if previous_block_number is None else block_number - previous_block_number
    return {
        "block_number": block_number,
        "previous_block_number": previous_block_number,
        "block_delta": block_delta,
        "progressing": progressing,
        "regressed": regressed,
        "seconds_since_last_progress": seconds_since_last_progress,
        "stall_threshold_seconds": stall_threshold_seconds,
    }


def _derive_execution_service_state(
    rpc_result: dict[str, Any], execution_result: dict[str, Any]
) -> dict[str, Any]:
    evidence: list[str] = []
    if rpc_result["configured"] and rpc_result["success"]:
        evidence.append("rpc")
    if execution_result["configured"] and execution_result["success"]:
        evidence.append("execution_metrics")
    return {"up": bool(evidence), "evidence": evidence}


def _derive_consensus_service_state(
    rpc_result: dict[str, Any],
    consensus_result: dict[str, Any],
    block_observation: dict[str, Any],
) -> dict[str, Any]:
    evidence: list[str] = []
    if consensus_result["configured"] and consensus_result["success"]:
        evidence.append("consensus_metrics")
    if rpc_result["success"] and block_observation["progressing"]:
        evidence.append("block_progressing")
    return {"up": bool(evidence), "evidence": evidence}


def _derive_overall_status(
    config: MonitorConfig,
    checks: dict[str, dict[str, Any]],
    block_observation: dict[str, Any],
    execution_service: dict[str, Any],
    consensus_service: dict[str, Any],
) -> tuple[str, list[str], str]:
    critical_notes: list[str] = []
    warning_notes: list[str] = []

    rpc = checks["rpc"]
    execution = checks["execution_metrics"]
    consensus = checks["consensus_metrics"]

    if not any(result["configured"] for result in checks.values()):
        return "unknown", ["No health checks are configured."], "No probes are configured."

    if rpc["configured"] and rpc["success"] is False:
        critical_notes.append("RPC endpoint is unreachable or returning an error.")
    if rpc["configured"] and rpc["success"] and not execution_service["up"]:
        critical_notes.append("Execution service could not be confirmed from RPC or EL metrics.")
    if rpc["configured"] and rpc["success"] and not consensus_service["up"]:
        critical_notes.append("Consensus service could not be confirmed from CL metrics or chain progress.")
    if rpc.get("chain_id_matches_expected") is False:
        critical_notes.append(
            f"RPC chain ID mismatch: expected {config.expected_chain_id}, got {rpc.get('chain_id')}."
        )
    if block_observation["regressed"]:
        critical_notes.append("Observed block number moved backwards compared with the previous run.")

    if execution["configured"] and execution["success"] is False and execution_service["up"]:
        warning_notes.append("Execution metrics endpoint is unavailable but the execution service still looks up.")
    if consensus["configured"] and consensus["success"] is False and consensus_service["up"]:
        warning_notes.append("Consensus metrics endpoint is unavailable but the chain still looks live.")
    if (
        rpc["configured"]
        and rpc["success"]
        and rpc["latency_ms"] is not None
        and rpc["latency_ms"] > config.high_latency_ms
    ):
        warning_notes.append(
            f"RPC latency is high at {rpc['latency_ms']} ms (threshold {config.high_latency_ms} ms)."
        )
    if block_observation["progressing"] is False:
        warning_notes.append(
            "Block height has not increased within the configured stall threshold."
        )
    if (
        rpc["configured"]
        and rpc["success"]
        and config.expected_chain_id is not None
        and rpc.get("chain_id") is None
    ):
        warning_notes.append("Could not confirm the RPC chain ID against the expected chain ID.")
    if rpc["configured"] and rpc["success"] and rpc.get("syncing") is True:
        sync_distance = rpc.get("sync_distance")
        if sync_distance is None:
            warning_notes.append("The node reports that it is still syncing.")
        else:
            warning_notes.append(f"The node reports syncing and is about {sync_distance} blocks behind.")

    if critical_notes:
        return "critical", critical_notes + warning_notes, critical_notes[0]
    if warning_notes:
        return "warning", warning_notes, warning_notes[0]
    return "healthy", [], "RPC and configured metrics endpoints are reachable, and the latest block looks current."


def _run_log_check(log_check: LogCheckConfig) -> dict[str, Any]:
    result = {
        "name": log_check.name,
        "path": str(log_check.path),
        "pattern": log_check.pattern,
        "tail_lines": log_check.tail_lines,
        "success": None,
        "match_count": None,
        "error": None,
    }
    try:
        pattern = re.compile(
            log_check.pattern,
            re.IGNORECASE if log_check.ignore_case else 0,
        )
        tail = deque(maxlen=log_check.tail_lines)
        with log_check.path.open("r", encoding="utf-8", errors="replace") as handle:
            for line in handle:
                tail.append(line)
        match_count = sum(1 for line in tail if pattern.search(line))
        result.update({"success": True, "match_count": match_count})
    except Exception as exc:
        result.update({"success": False, "error": str(exc)})
    return result


def _load_state(path: Path) -> dict[str, Any]:
    default_state = {
        "overall": {
            "runs_total": 0,
            "failures_total": 0,
            "last_success_timestamp": 0.0,
        },
        "block": {
            "last_number": None,
            "last_progress_timestamp": None,
        },
        "checks": {},
    }
    if not path.exists():
        return default_state
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default_state

    default_state["overall"].update(loaded.get("overall", {}))
    default_state["block"].update(loaded.get("block", {}))
    default_state["checks"].update(loaded.get("checks", {}))
    if not default_state["block"].get("last_progress_timestamp"):
        default_state["block"]["last_progress_timestamp"] = None
    return default_state


def _update_check_state(state: dict[str, Any], checks: dict[str, dict[str, Any]], now: float) -> None:
    for check_name, result in checks.items():
        check_state = state["checks"].setdefault(
            check_name,
            {
                "runs_total": 0,
                "failures_total": 0,
                "consecutive_failures": 0,
                "last_success_timestamp": 0.0,
            },
        )
        if not result["configured"]:
            continue
        check_state["runs_total"] += 1
        if result["success"]:
            check_state["last_success_timestamp"] = now
            check_state["consecutive_failures"] = 0
        else:
            check_state["failures_total"] += 1
            check_state["consecutive_failures"] += 1


def _save_state(path: Path, state: dict[str, Any]) -> None:
    _atomic_write(path, json.dumps(state, indent=2, sort_keys=True) + "\n")


def _atomic_write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.replace(path)


def _format_check_line(result: dict[str, Any]) -> str:
    if not result["configured"]:
        return "not configured"
    if result["success"]:
        latency = (
            f", latency={_format_optional_number(result['latency_ms'], 2)} ms"
            if result["latency_ms"] is not None
            else ""
        )
        extra = ""
        if result["name"] == "rpc" and result["block_number"] is not None:
            extra = f", block={result['block_number']}"
        return f"ok{latency}{extra}"
    return f"failed ({result['error'] or result['status']})"


def _format_compact_check(result: dict[str, Any]) -> str:
    if not result["configured"]:
        return "not configured"
    if result["success"]:
        if result["latency_ms"] is not None:
            return f"ok ({_format_optional_number(result['latency_ms'], 1)} ms)"
        return "ok"
    return f"failed ({result['status']})"


def _format_optional_number(value: float | None, decimals: int) -> str:
    if value is None:
        return "n/a"
    return f"{value:.{decimals}f}"

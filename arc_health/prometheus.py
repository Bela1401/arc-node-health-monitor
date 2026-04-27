from __future__ import annotations

from typing import Any


def render_prometheus(snapshot: dict[str, Any]) -> str:
    common_labels = {
        "node_name": snapshot["node_name"],
        "network": snapshot["network"],
    }
    lines: list[str] = []

    def emit_header(name: str, kind: str, help_text: str) -> None:
        lines.append(f"# HELP {name} {help_text}")
        lines.append(f"# TYPE {name} {kind}")

    def emit_metric(name: str, value: Any, labels: dict[str, Any] | None = None) -> None:
        merged_labels = dict(common_labels)
        if labels:
            merged_labels.update(labels)
        if merged_labels:
            formatted_labels = ",".join(
                f'{key}="{_escape_label(value)}"' for key, value in sorted(merged_labels.items())
            )
            lines.append(f"{name}{{{formatted_labels}}} {value}")
        else:
            lines.append(f"{name} {value}")

    overall = snapshot["overall"]
    checks = snapshot["checks"]
    services = snapshot["services"]
    counters = snapshot["counters"]["checks"]
    block = snapshot["block_observation"]
    timestamps = snapshot["state_timestamps"]

    emit_header(
        "arc_health_overall_status",
        "gauge",
        "Arc node overall health status coded as -1 unknown, 0 critical, 1 warning, 2 healthy.",
    )
    emit_metric("arc_health_overall_status", overall["status_code"])

    emit_header(
        "arc_health_run_timestamp",
        "gauge",
        "Unix timestamp of the most recent Arc health monitor run.",
    )
    emit_metric("arc_health_run_timestamp", _format_float(snapshot["generated_at_epoch"]))

    emit_header(
        "arc_health_check_configured",
        "gauge",
        "Whether a health check is configured for this node: 1 for yes, 0 for no.",
    )
    for check_name, result in checks.items():
        emit_metric(
            "arc_health_check_configured",
            1 if result["configured"] else 0,
            {"check": check_name},
        )

    emit_header(
        "arc_health_check_success",
        "gauge",
        "Whether the most recent configured health check succeeded: 1 for success, 0 for failure.",
    )
    for check_name, result in checks.items():
        if result["configured"]:
            emit_metric("arc_health_check_success", 1 if result["success"] else 0, {"check": check_name})

    emit_header(
        "arc_health_check_runs_total",
        "counter",
        "Total number of completed configured health check runs.",
    )
    for check_name, values in counters.items():
        emit_metric("arc_health_check_runs_total", values["runs_total"], {"check": check_name})

    emit_header(
        "arc_health_check_failures_total",
        "counter",
        "Total number of failed configured health check runs.",
    )
    for check_name, values in counters.items():
        emit_metric("arc_health_check_failures_total", values["failures_total"], {"check": check_name})

    emit_header(
        "arc_health_last_success_timestamp",
        "gauge",
        "Unix timestamp of the last successful health check. Use check=\"overall\" for any successful primary probe.",
    )
    emit_metric(
        "arc_health_last_success_timestamp",
        _format_float(timestamps["overall_last_success_timestamp"]),
        {"check": "overall"},
    )
    for check_name, values in counters.items():
        emit_metric(
            "arc_health_last_success_timestamp",
            _format_float(values["last_success_timestamp"]),
            {"check": check_name},
        )

    emit_header(
        "arc_execution_service_up",
        "gauge",
        "Best-effort execution service state derived from RPC reachability and EL metrics reachability.",
    )
    emit_metric("arc_execution_service_up", 1 if services["execution"]["up"] else 0)

    emit_header(
        "arc_consensus_service_up",
        "gauge",
        "Best-effort consensus service state derived from CL metrics reachability and observed chain progress.",
    )
    emit_metric("arc_consensus_service_up", 1 if services["consensus"]["up"] else 0)

    emit_header(
        "arc_metrics_endpoint_up",
        "gauge",
        "Direct HTTP reachability of a configured metrics endpoint.",
    )
    endpoint_labels = {
        "execution_metrics": "execution",
        "consensus_metrics": "consensus",
    }
    for check_name, endpoint in endpoint_labels.items():
        result = checks[check_name]
        if result["configured"]:
            emit_metric(
                "arc_metrics_endpoint_up",
                1 if result["success"] else 0,
                {"endpoint": endpoint},
            )

    rpc = checks["rpc"]
    if rpc["configured"] and rpc["latency_ms"] is not None:
        emit_header(
            "arc_rpc_latency_ms",
            "gauge",
            "Latency of the most recent Arc RPC health check in milliseconds.",
        )
        emit_metric("arc_rpc_latency_ms", _format_float(rpc["latency_ms"]))

    if block["block_number"] is not None:
        emit_header(
            "arc_block_number",
            "gauge",
            "Latest block number observed through the Arc RPC endpoint.",
        )
        emit_metric("arc_block_number", block["block_number"])

        emit_header(
            "arc_block_progressing",
            "gauge",
            "Whether block height is still progressing within the configured stall threshold: 1 for yes, 0 for no.",
        )
        emit_metric("arc_block_progressing", 1 if block["progressing"] else 0)

    emit_header(
        "arc_block_last_progress_timestamp",
        "gauge",
        "Unix timestamp of the most recent observed increase in block height.",
    )
    emit_metric(
        "arc_block_last_progress_timestamp",
        _format_float(timestamps["block_last_progress_timestamp"]),
    )

    successful_log_checks = [item for item in snapshot["log_checks"] if item["success"]]
    if successful_log_checks:
        emit_header(
            "arc_log_issue_count",
            "gauge",
            "Number of log lines matching a configured issue pattern in the inspected log tail.",
        )
        for item in successful_log_checks:
            emit_metric("arc_log_issue_count", item["match_count"], {"issue": item["name"]})

    return "\n".join(lines) + "\n"


def _escape_label(value: Any) -> str:
    return str(value).replace("\\", "\\\\").replace("\n", "\\n").replace('"', '\\"')


def _format_float(value: Any) -> str:
    if value is None:
        return "0"
    return f"{float(value):.6f}"

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .monitor import load_config, render_discord, render_text, run_monitor
from .prometheus import render_prometheus


def main() -> int:
    parser = _build_parser()
    args = parser.parse_args()

    overrides = {
        "node_name": args.node_name,
        "network": args.network,
        "rpc_url": args.rpc_url,
        "expected_chain_id": args.expected_chain_id,
        "execution_metrics_url": args.execution_metrics_url,
        "consensus_metrics_url": args.consensus_metrics_url,
        "timeout_seconds": args.timeout_seconds,
        "stall_threshold_seconds": args.stall_threshold_seconds,
        "high_latency_ms": args.high_latency_ms,
        "state_file": args.state_file,
        "metrics_output": args.metrics_output,
    }
    config = load_config(args.config, overrides)
    snapshot = run_monitor(config)

    print(_render_stdout(snapshot, args.format))

    if args.write_json:
        _write_file(Path(args.write_json), json.dumps(snapshot, indent=2, sort_keys=True) + "\n")
    if args.write_discord:
        _write_file(Path(args.write_discord), render_discord(snapshot) + "\n")

    metrics_output = args.metrics_output or (str(config.metrics_output) if config.metrics_output else None)
    if metrics_output:
        _write_file(Path(metrics_output), render_prometheus(snapshot))

    status = snapshot["overall"]["status"]
    if args.fail_on_warning and status in {"warning", "critical", "unknown"}:
        return 1
    if args.fail_on_critical and status in {"critical", "unknown"}:
        return 1
    return 0


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Arc node health monitor")
    parser.add_argument("--config", help="Path to a JSON config file.")
    parser.add_argument("--node-name", help="Logical node name for reports and Prometheus labels.")
    parser.add_argument("--network", help="Network name for reports and Prometheus labels.")
    parser.add_argument("--rpc-url", help="Arc JSON-RPC endpoint to probe.")
    parser.add_argument("--expected-chain-id", type=int, help="Expected chain ID for RPC verification.")
    parser.add_argument("--execution-metrics-url", help="Execution Layer metrics endpoint.")
    parser.add_argument("--consensus-metrics-url", help="Consensus Layer metrics endpoint.")
    parser.add_argument("--timeout-seconds", type=float, help="HTTP timeout for probes.")
    parser.add_argument(
        "--stall-threshold-seconds",
        type=float,
        help="How long block height may stay unchanged before the monitor marks it stalled.",
    )
    parser.add_argument(
        "--high-latency-ms",
        type=float,
        help="RPC latency threshold after which the monitor reports a warning.",
    )
    parser.add_argument("--state-file", help="Path to the persistent state file.")
    parser.add_argument(
        "--metrics-output",
        help="Write Prometheus textfile metrics to this path.",
    )
    parser.add_argument(
        "--format",
        choices=["text", "json", "discord"],
        default="text",
        help="Stdout output format.",
    )
    parser.add_argument("--write-json", help="Write the structured JSON report to this path.")
    parser.add_argument("--write-discord", help="Write the Discord-friendly report to this path.")
    parser.add_argument(
        "--fail-on-warning",
        action="store_true",
        help="Exit non-zero on warning, critical, or unknown status.",
    )
    parser.add_argument(
        "--fail-on-critical",
        action="store_true",
        help="Exit non-zero on critical or unknown status.",
    )
    return parser


def _render_stdout(snapshot: dict, output_format: str) -> str:
    if output_format == "json":
        return json.dumps(snapshot, indent=2, sort_keys=True)
    if output_format == "discord":
        return render_discord(snapshot)
    return render_text(snapshot)


def _write_file(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.replace(path)

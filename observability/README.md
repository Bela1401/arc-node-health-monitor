# Arc Node Observability Starter Pack

This folder adds a practical Prometheus and Grafana starter layer on top of the Arc node health monitor.

Design goals:

- import quickly
- alert conservatively
- rely on metrics the CLI guarantees
- avoid undocumented Arc-native metric assumptions
- stay easy to adapt if client versions or local wiring differ

## What Comes From Where

### Derived metrics from this tool

These are the metrics the bundled dashboard and alerts depend on:

- `arc_health_overall_status`
- `arc_health_check_configured`
- `arc_health_check_success`
- `arc_health_check_runs_total`
- `arc_health_check_failures_total`
- `arc_health_last_success_timestamp`
- `arc_health_run_timestamp`
- `arc_rpc_latency_ms`
- `arc_block_number`
- `arc_block_progressing`
- `arc_block_last_progress_timestamp`
- `arc_execution_service_up`
- `arc_consensus_service_up`
- `arc_metrics_endpoint_up`
- `arc_log_issue_count` if optional log checks are configured

### Native client metrics

This starter pack does **not** assume specific Arc-native EL or CL Prometheus metric names. Arc's documented architecture confirms the node structure and local RPC behavior, but exact exposed client metric names can vary by version, client flags, and deployment topology.

If your deployment exposes stable client-native metrics, add them as extra panels after import.

## Dashboard Panels

The dashboard JSON lives at [grafana/arc-node-health-dashboard.json](./grafana/arc-node-health-dashboard.json).

### Required panels

- `Overall node health`
  - Shows the derived monitor status as `Healthy`, `Warning`, `Critical`, or `Unknown`.
  - Source: `arc_health_overall_status`

- `RPC reachability`
  - Shows whether the latest RPC check succeeded.
  - Source: `arc_health_check_success{check="rpc"}`

- `RPC latency`
  - Shows the last observed RPC latency in milliseconds.
  - Source: `arc_rpc_latency_ms`

- `Latest observed block`
  - Shows the latest block number returned by the RPC check.
  - Source: `arc_block_number`
  - The shipped panel is intentionally informational-only and uses neutral coloring to avoid turning a healthy large block number into a red warning.

- `Execution metrics endpoint`
  - Shows direct HTTP reachability for the configured EL metrics endpoint.
  - Source: `arc_metrics_endpoint_up{endpoint="execution"}`

- `Consensus metrics endpoint`
  - Shows direct HTTP reachability for the configured CL metrics endpoint.
  - Source: `arc_metrics_endpoint_up{endpoint="consensus"}`

- `Execution service state`
  - Best-effort liveness view derived from RPC and EL metrics.
  - Source: `arc_execution_service_up`

- `Consensus service state`
  - Best-effort liveness view derived from CL metrics and observed block progression.
  - Source: `arc_consensus_service_up`

- `Block progression`
  - Time series of the latest observed block number.
  - Source: `arc_block_number`

- `Chain progression warning`
  - Shows whether block height is still moving within the configured stall threshold.
  - Source: `arc_block_progressing`

- `Recent failed checks (15m)`
  - Counts failed health checks during the last 15 minutes.
  - Source: `increase(arc_health_check_failures_total[15m])`

- `CPU busy (5m)`
  - Uses Node Exporter CPU metrics to show recent host CPU utilisation.
  - Source: `node_cpu_seconds_total`

- `Memory used`
  - Uses Node Exporter memory metrics.
  - Source: `node_memory_MemAvailable_bytes`, `node_memory_MemTotal_bytes`

- `Root disk used`
  - Uses Node Exporter filesystem metrics for mountpoint `/`.
  - Source: `node_filesystem_avail_bytes`, `node_filesystem_size_bytes`

### Optional panel

- `Optional log-derived issue counters`
  - Displays counts from configured log tail pattern matches.
  - Source: `arc_log_issue_count`
  - If no log checks are configured, this panel will simply show no data.

### Optional template row

- `Optional native EL / CL metrics templates`
  - This row is deliberately template-only.
  - It does **not** assume Arc-native or client-native metric names.
  - Use it as a reminder row for verified Reth or consensus-client metrics after checking your own `/metrics` output.

## Alerts

The starter alert file lives at [prometheus/arc-health-alerts.yml](./prometheus/arc-health-alerts.yml).

### Included alerts

- `ArcExecutionServiceDown`
  - Meaning: the monitor cannot confirm execution service liveness.
  - Severity: `critical`

- `ArcConsensusServiceDown`
  - Meaning: the monitor cannot confirm consensus service liveness.
  - Severity: `critical`

- `ArcRpcEndpointUnreachable`
  - Meaning: the RPC probe is failing.
  - Severity: `critical`

- `ArcMetricsEndpointUnavailable`
  - Meaning: a configured metrics endpoint is down, even if the service may still be alive.
  - Severity: `warning`

- `ArcBlockHeightStalled`
  - Meaning: block height has not increased for the configured time window in the rule.
  - Severity: `warning`

- `ArcRepeatedHealthCheckFailures`
  - Meaning: the same probe has failed multiple times in a short window.
  - Severity: `warning`

- `ArcRpcLatencyHigh`
  - Meaning: RPC is reachable but consistently slow.
  - Severity: `warning`

- `ArcNodeStateUnknownTooLong`
  - Meaning: no primary probe has succeeded for too long, so the monitor view is stale.
  - Severity: `critical`

## Required Metrics

For the included alerts and dashboard to work as shipped, the monitor should export:

- `arc_health_overall_status`
- `arc_health_check_configured`
- `arc_health_check_success`
- `arc_health_check_failures_total`
- `arc_health_last_success_timestamp`
- `arc_rpc_latency_ms`
- `arc_block_number`
- `arc_block_progressing`
- `arc_block_last_progress_timestamp`
- `arc_execution_service_up`
- `arc_consensus_service_up`
- `arc_metrics_endpoint_up`

## Import the Dashboard

1. Open Grafana.
2. Go to `Dashboards` -> `Import`.
3. Upload [grafana/arc-node-health-dashboard.json](./grafana/arc-node-health-dashboard.json).
4. Select your Prometheus data source when prompted.
5. Save the dashboard.

## Load the Alert Rules

1. Copy [prometheus/arc-health-alerts.yml](./prometheus/arc-health-alerts.yml) into your Prometheus rule directory.
2. Reference that file from your Prometheus configuration.
3. Reload or restart Prometheus.
4. Confirm the rule group appears in the Prometheus `Rules` UI.

Example `prometheus.yml` snippet:

```yaml
rule_files:
  - /etc/prometheus/rules/arc-health-alerts.yml
```

## Example Prometheus Integration

If you use `node_exporter` textfile collection, point the CLI at a `.prom` file inside the textfile collector directory:

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --metrics-output /var/lib/node_exporter/textfile_collector/arc-node-health.prom
```

## Adapting the Setup

### If Arc metrics differ by version or configuration

The shipped dashboard and alerts are safe because they use derived metrics from this tool. If your EL or CL metrics endpoint exposes useful native series, add new panels instead of replacing the derived ones first.

Recommended approach:

1. Keep the derived health panels as the operator safety baseline.
2. Add client-native panels only after verifying metric names in your own deployment.
3. Label any client-native dashboards or rows with the specific client and version they assume.

### If your monitor interval changes

Adjust these places together:

- CLI `stall_threshold_seconds`
- Prometheus alert window for `ArcBlockHeightStalled`
- scrape interval and scheduler interval

### If metrics endpoints are not enabled

The dashboard will degrade gracefully:

- EL or CL endpoint panels will show no data if those endpoints are not configured.
- Service-level status can still be derived from RPC and observed block progression.

### If you want Telegram notifications

The repository now includes a starter Alertmanager Telegram receiver config:

- [alertmanager/alertmanager.telegram.example.yml](./alertmanager/alertmanager.telegram.example.yml)

And the deployment guide:

- [../docs/telegram-alerting.uk.md](../docs/telegram-alerting.uk.md)

## Confirmed vs Template Pieces

### Confirmed and shipped

- Arc node architecture is EL plus CL.
- Arc nodes expose a local JSON-RPC endpoint.
- All bundled alerts and primary dashboard panels are based on this tool's own derived metrics.

### Templates and optional extensions

- Any future client-native panels you add for Reth or Malachite metrics.
- Log-derived counters beyond the example `arc_log_issue_count` support.
- Different alert thresholds tuned for your environment.

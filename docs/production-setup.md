# Production Setup For Arc Node Health Monitor

This guide explains how to run the Arc Node Health Monitor as a recurring local monitor for an Arc node.

It covers:

- local Arc RPC checks
- optional EL / CL metrics endpoint checks
- Prometheus integration through Node Exporter textfile collector
- Grafana dashboard import
- starter alert rules

## Who This Is For

Arc node operators who want:

- a simple health monitor without running a custom long-lived exporter
- JSON and Discord-friendly status output
- Prometheus/Grafana visibility
- conservative alerts for RPC, metrics, and block progression

## Recommended Architecture

```text
arc-health CLI
  -> writes .prom textfile
node_exporter
  -> reads textfile collector directory
Prometheus
  -> scrapes node_exporter
Grafana / Alertmanager
  -> dashboards and notifications
```

Run the monitor every 30 to 60 seconds.

## Install

```bash
mkdir -p /opt/arc-node-health
cd /opt/arc-node-health
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
```

If the repository is already checked out elsewhere, run the same install command from the repository root.

## Create Directories

```bash
mkdir -p /etc/arc
mkdir -p /var/lib/arc-health
mkdir -p /var/lib/node_exporter/textfile_collector
```

If running as a non-root user, ensure that user can write to `/var/lib/arc-health` and the textfile collector directory.

## Configure The Monitor

Create:

```text
/etc/arc/arc-node-health.json
```

Example:

```json
{
  "node_name": "arc-node-1",
  "network": "arc-testnet",
  "rpc_url": "http://127.0.0.1:8545",
  "expected_chain_id": 5042002,
  "execution_metrics_url": "http://127.0.0.1:9001/metrics",
  "consensus_metrics_url": "http://127.0.0.1:29000/metrics",
  "timeout_seconds": 5,
  "stall_threshold_seconds": 180,
  "high_latency_ms": 1500,
  "state_file": "/var/lib/arc-health/state.json",
  "metrics_output": "/var/lib/node_exporter/textfile_collector/arc-node-health.prom",
  "log_checks": []
}
```

Adapt these fields:

- `rpc_url`: local RPC endpoint for your node
- `execution_metrics_url`: EL metrics endpoint, or `null` if unavailable
- `consensus_metrics_url`: CL metrics endpoint, or `null` if unavailable
- `state_file`: writable state path for block progression tracking
- `metrics_output`: Node Exporter textfile collector output path

## Manual Test

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format text
```

Full output test:

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format json \
  --write-json /var/lib/arc-health/latest.json \
  --write-discord /var/lib/arc-health/latest-discord.md \
  --metrics-output /var/lib/node_exporter/textfile_collector/arc-node-health.prom
```

Expected:

- stdout shows `healthy`, `warning`, `critical`, or `unknown`
- `.prom` file is written
- `arc_block_number` appears when RPC is working

## systemd Timer

Starter files:

- [deploy/systemd/arc-health.service](../deploy/systemd/arc-health.service)
- [deploy/systemd/arc-health.timer](../deploy/systemd/arc-health.timer)

Install:

```bash
cp deploy/systemd/arc-health.service /etc/systemd/system/
cp deploy/systemd/arc-health.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now arc-health.timer
```

Check:

```bash
systemctl status arc-health.timer --no-pager
systemctl list-timers | grep arc-health
```

## Node Exporter Textfile Collector

Node Exporter must run with:

```text
--collector.textfile.directory=/var/lib/node_exporter/textfile_collector
```

Prometheus should scrape Node Exporter, not the CLI directly.

## Prometheus

Example scrape config:

```yaml
scrape_configs:
  - job_name: node
    static_configs:
      - targets:
          - 127.0.0.1:9100
```

Add alert rules:

```yaml
rule_files:
  - /etc/prometheus/rules/arc-health-alerts.yml
```

Install rules:

```bash
mkdir -p /etc/prometheus/rules
cp observability/prometheus/arc-health-alerts.yml /etc/prometheus/rules/
promtool check config /etc/prometheus/prometheus.yml
systemctl reload prometheus
```

## Grafana

Import:

- [observability/grafana/arc-node-health-dashboard.json](../observability/grafana/arc-node-health-dashboard.json)

Grafana path:

1. `Dashboards`
2. `Import`
3. Upload the JSON
4. Select Prometheus datasource
5. Save

## Included Alerts

The starter rules include:

- `ArcExecutionServiceDown`
- `ArcConsensusServiceDown`
- `ArcRpcEndpointUnreachable`
- `ArcMetricsEndpointUnavailable`
- `ArcBlockHeightStalled`
- `ArcRepeatedHealthCheckFailures`
- `ArcRpcLatencyHigh`
- `ArcNodeStateUnknownTooLong`

## Adaptation Notes

If metrics endpoints are not enabled, set them to `null`. The monitor will still provide RPC and block progression checks.

If your environment has different latency or stall expectations, tune:

- `stall_threshold_seconds`
- `high_latency_ms`
- Prometheus alert windows

## Production Checklist

- Config exists and was tested manually
- `expected_chain_id` is `5042002` for Arc Testnet
- `.prom` file is written to the textfile collector directory
- Node Exporter is scraped by Prometheus
- Alert rules are loaded
- Grafana dashboard is imported
- At least one manual run returned a valid block number

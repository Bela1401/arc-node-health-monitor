# Arc Node Health Monitor

A lightweight Arc node health monitor focused on the checks operators usually need first:

- local RPC reachability and latency
- latest observed block number
- block progression and stall detection
- execution metrics endpoint reachability
- consensus metrics endpoint reachability
- derived Prometheus metrics that work even when native client metrics differ
- machine-readable JSON output
- Discord-friendly status output

The monitor is built around facts that are currently documented for Arc full nodes:

- Arc nodes expose a local JSON-RPC endpoint.
- Arc nodes run an Execution Layer (Reth-based) and a Consensus Layer (Malachite-based).

This project deliberately avoids assuming undocumented Arc-native Prometheus metric names. The bundled observability assets depend on derived metrics emitted by this CLI, then leave room for operators to add client-native panels if their deployment exposes them.

## Quick Start

### 1. Create a config file

Start from [examples/arc-node-health.example.json](./examples/arc-node-health.example.json).

For a Linux-oriented production example and a step-by-step Ukrainian setup guide, see:

- [examples/arc-node-health.production.example.json](./examples/arc-node-health.production.example.json)
- [docs/production-setup.uk.md](./docs/production-setup.uk.md)
- [docs/telegram-alerting.uk.md](./docs/telegram-alerting.uk.md)
- [docs/telegram-bot-checker.uk.md](./docs/telegram-bot-checker.uk.md)
- [docs/public-node-checker.uk.md](./docs/public-node-checker.uk.md)
- [docs/public-node-exposure.uk.md](./docs/public-node-exposure.uk.md)
- [docs/domain-deploy.uk.md](./docs/domain-deploy.uk.md)
- [docs/arc-contribution-pr-draft.md](./docs/arc-contribution-pr-draft.md)

### 2. Run the monitor

```bash
python -m arc_health --config examples/arc-node-health.example.json --format text
```

### 3. Write JSON, Discord, and Prometheus outputs

```bash
python -m arc_health \
  --config examples/arc-node-health.example.json \
  --format json \
  --write-json runtime/latest-health.json \
  --write-discord runtime/latest-health-discord.md \
  --metrics-output runtime/arc-node-health.prom
```

## Example Config

This example uses placeholder local bind addresses for the node's RPC and metrics endpoints. Replace them with the actual addresses and ports from your Arc node deployment.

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
  "state_file": ".state/arc-node-health-state.json",
  "log_checks": [
    {
      "name": "engine_auth_errors",
      "path": "/var/log/arc/execution.log",
      "pattern": "JWT|Unauthorized",
      "tail_lines": 3000,
      "ignore_case": true
    }
  ]
}
```

## Verified Arc Testnet Network Details

These values are currently documented by the official Arc docs:

- Network: `Arc Testnet`
- Public RPC endpoint: `https://rpc.testnet.arc.network`
- Chain ID: `5042002`
- Currency: `USDC`
- Explorer: `https://testnet.arcscan.app`

The monitor is usually pointed at your **local node endpoints** for operator health checks. Use the public Arc RPC above only as a reference point or fallback comparison, not as a replacement for local liveness monitoring.

## Output Modes

### Text output

Good for terminal or cron logs.

### JSON output

Structured output for automation, log shipping, or downstream tooling.

### Discord output

Concise Markdown summary that can be pasted into Discord or community support threads.

## Public Web Checker

The project also ships a public-facing checker UI that probes a public Arc node from the server side by:

- a safe HTTPS RPC URL
- a public IP
- or a public hostname

Run it locally:

```bash
arc-health-web --host 127.0.0.1 --port 8080
```

The web checker:

- reuses the same monitor logic as the CLI
- supports a recommended shared mode where an operator gives only a safe `https://.../arc-rpc` URL
- keeps the legacy host + ports mode for operators who intentionally expose public endpoints
- defaults to Arc Testnet ports and chain ID in legacy mode
- rejects private and loopback targets by default for SSRF safety
- allows operators to leave metrics ports blank if those endpoints are not public
- can optionally map a specific public IP or hostname to local node endpoints on the same server, so a self-hosted checker can display the status of its own node without exposing RPC or metrics publicly

Recommended shared-mode input:

```text
https://node.example.com/arc-rpc
```

This lets another operator use the shared checker **without installing this project on their own server** and **without exposing `8551`**. Metrics remain optional.

See [docs/public-node-checker.uk.md](./docs/public-node-checker.uk.md) for deployment notes.
See [docs/public-node-exposure.uk.md](./docs/public-node-exposure.uk.md) for what other node operators must expose if they want to be checkable from a shared public site.
See [docs/domain-deploy.uk.md](./docs/domain-deploy.uk.md) for moving the checker from an IP to a TLS-enabled domain.

## Telegram Checker Bot

The repository also ships a self-hostable Telegram bot that lets users send a safe HTTPS RPC URL, IP, or hostname and get back a compact Arc node health summary.

Examples:

```text
/check https://node.example.com/arc-rpc
/check 203.0.113.24
/check node.example.com 8545 9001 29000
/check 203.0.113.24 8545 - -
```

Or simply send:

```text
https://node.example.com/arc-rpc
```

or:

```text
203.0.113.24
```

Run it locally:

```bash
arc-health-telegram-bot --bot-token-file /etc/arc-health-bot/telegram-bot-token --clear-webhook-on-start
```

See [docs/telegram-bot-checker.uk.md](./docs/telegram-bot-checker.uk.md) for the self-host setup guide.

## Telegram Alerting

For Telegram delivery, the repository now includes:

- [observability/alertmanager/alertmanager.telegram.example.yml](./observability/alertmanager/alertmanager.telegram.example.yml)
- [docs/telegram-alerting.uk.md](./docs/telegram-alerting.uk.md)

Note: older packaged Alertmanager builds such as `0.26` may require `chat_id` directly in YAML even though newer docs also show `chat_id_file`.

## Prometheus Export Strategy

The monitor uses a textfile collector export strategy.

Why this approach:

- simple to run from cron or a systemd timer
- no long-running exporter process required
- easy to integrate with `node_exporter` textfile collection
- stable and maintainable for an MVP

The monitor writes a snapshot of derived metrics such as:

- `arc_health_overall_status`
- `arc_health_check_success`
- `arc_rpc_latency_ms`
- `arc_block_number`
- `arc_block_progressing`
- `arc_execution_service_up`
- `arc_consensus_service_up`
- `arc_metrics_endpoint_up`
- `arc_health_last_success_timestamp`

Additional counters are exported for alerting reliability:

- `arc_health_check_runs_total`
- `arc_health_check_failures_total`
- `arc_block_last_progress_timestamp`
- `arc_health_run_timestamp`

See [observability/README.md](./observability/README.md) for dashboard and alert details.

## Optional Log Counters

If you define `log_checks`, the CLI will inspect the tail of those files and emit:

- `arc_log_issue_count{issue="..."}`

This is optional and does not affect the base health result. It exists so operators can surface recurring local issues without needing a separate parser on day one.

## Install as a CLI

```bash
python -m pip install -e .
arc-health --config examples/arc-node-health.example.json --format text
```

## Common Flags

```bash
python -m arc_health --help
```

Useful flags:

- `--config`: load JSON config
- `--format text|json|discord`: choose stdout format
- `--write-json`: write a structured report to disk
- `--write-discord`: write a Discord-friendly report to disk
- `--metrics-output`: write Prometheus textfile metrics
- `--fail-on-warning`: exit non-zero on warning, critical, or unknown
- `--fail-on-critical`: exit non-zero on critical or unknown

## Suggested Scheduling

Run the monitor every 30 to 60 seconds with your scheduler of choice. Keep the Prometheus scrape interval shorter than or equal to the run interval if you want the freshest dashboard values.

## Project Layout

- [arc_health/cli.py](./arc_health/cli.py): command-line interface
- [arc_health/monitor.py](./arc_health/monitor.py): health checks, state, report generation
- [arc_health/prometheus.py](./arc_health/prometheus.py): Prometheus rendering
- [arc_health/web.py](./arc_health/web.py): public web checker server
- [arc_health/telegram_bot.py](./arc_health/telegram_bot.py): self-hostable Telegram checker bot
- [docs/production-setup.uk.md](./docs/production-setup.uk.md): Ukrainian production setup guide
- [docs/public-node-checker.uk.md](./docs/public-node-checker.uk.md): Ukrainian public checker deployment guide
- [docs/public-node-exposure.uk.md](./docs/public-node-exposure.uk.md): Ukrainian guide for making a node reachable from a shared public checker
- [docs/telegram-alerting.uk.md](./docs/telegram-alerting.uk.md): Ukrainian Telegram alerting guide
- [docs/telegram-bot-checker.uk.md](./docs/telegram-bot-checker.uk.md): Ukrainian Telegram checker bot guide
- [docs/domain-deploy.uk.md](./docs/domain-deploy.uk.md): Ukrainian domain and TLS deployment guide for the public checker
- [docs/arc-contribution-pr-draft.md](./docs/arc-contribution-pr-draft.md): English PR draft for proposing this contribution upstream
- [deploy/systemd/arc-health.service](./deploy/systemd/arc-health.service): example systemd service
- [deploy/systemd/arc-health.timer](./deploy/systemd/arc-health.timer): example systemd timer
- [deploy/systemd/arc-health-web.service](./deploy/systemd/arc-health-web.service): example systemd service for the public checker UI
- [deploy/systemd/arc-health-telegram-bot.service](./deploy/systemd/arc-health-telegram-bot.service): example systemd service for the Telegram checker bot
- [deploy/nginx/arc-health-web.nginx.conf](./deploy/nginx/arc-health-web.nginx.conf): example Nginx reverse proxy for the public checker UI
- [deploy/nginx/arc-operator-shared-rpc-proxy.nginx.conf](./deploy/nginx/arc-operator-shared-rpc-proxy.nginx.conf): example Nginx HTTPS RPC proxy for operators who want to be checkable from a shared site without exposing `8551`
- [observability/grafana/arc-node-health-dashboard.json](./observability/grafana/arc-node-health-dashboard.json): ready-to-import Grafana dashboard
- [observability/prometheus/arc-health-alerts.yml](./observability/prometheus/arc-health-alerts.yml): starter alert rules
- [observability/alertmanager/alertmanager.telegram.example.yml](./observability/alertmanager/alertmanager.telegram.example.yml): starter Alertmanager Telegram receiver config

## References

- Arc docs home: https://docs.arc.network/
- Arc chain overview: https://docs.arc.network/arc-chain
- Arc node overview: https://docs.arc.network/arc/concepts/running-a-node
- Arc architecture: https://docs.arc.network/arc/concepts/system-overview
- Arc connectivity reference: https://docs.arc.network/arc/references/connect-to-arc

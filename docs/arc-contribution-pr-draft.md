# PR Draft: Arc Public Node Checker + Operator Observability Pack

## Suggested PR title

Add a public Arc node checker, Grafana/Prometheus starter pack, and Telegram operator alerting guides

## Suggested PR summary

This contribution adds an operator-focused Arc node monitoring toolkit that can be used in two ways:

1. As a local health monitor for self-hosted Arc nodes
2. As a public-facing checker that can probe a public Arc node by IP, hostname, or a safe HTTPS RPC URL

The project includes:

- a CLI Arc node health monitor
- JSON and Discord-friendly status output
- Prometheus textfile collector export
- starter Prometheus alert rules
- a ready-to-import Grafana dashboard
- a public checker web UI
- a self-hostable Telegram checker bot
- deployment and operator documentation

## Why this is useful for the Arc ecosystem

- Gives node operators a practical observability baseline immediately
- Helps builders and community members verify whether a public Arc node is reachable and healthy
- Turns common support/debugging steps into reusable tooling
- Provides a visible, operator-grade contribution that can be extended over time

## Security model

- The public checker blocks private, loopback, link-local, and reserved targets by default
- The checker supports a self-host mode so operators can check the local node on the same machine without exposing RPC or metrics publicly
- The checker now supports a shared RPC-only mode where an operator can expose only a safe HTTPS reverse proxy such as `https://node.example.com/arc-rpc`
- The docs explicitly warn against exposing the Engine API (`8551`) to the public internet
- The docs recommend shrinking public RPC namespaces to `eth,net,web3` instead of exposing `txpool`, `trace`, and `debug`
- The docs also recommend IP-allowlisting the checker server on the operator-side RPC proxy whenever possible

## What is based on documented Arc behavior

This contribution is built around current official Arc documentation:

- Arc nodes expose a local JSON-RPC endpoint
- Arc nodes run separate Execution Layer and Consensus Layer processes
- Arc node metrics are exposed via Prometheus-compatible endpoints when metrics are enabled
- Default documented Arc ports include:
  - `8545` for EL JSON-RPC
  - `9001` for EL metrics
  - `29000` for CL metrics

References:

- https://docs.arc.network/arc/tutorials/run-an-arc-node
- https://docs.arc.network/arc/tutorials/monitor-a-node
- https://docs.arc.network/arc/references/node-requirements

## Included files

- `arc_health/cli.py`
- `arc_health/monitor.py`
- `arc_health/prometheus.py`
- `arc_health/web.py`
- `arc_health/telegram_bot.py`
- `observability/grafana/arc-node-health-dashboard.json`
- `observability/prometheus/arc-health-alerts.yml`
- `observability/alertmanager/alertmanager.telegram.example.yml`
- `deploy/systemd/arc-health.service`
- `deploy/systemd/arc-health.timer`
- `deploy/systemd/arc-health-web.service`
- `deploy/systemd/arc-health-telegram-bot.service`
- `deploy/nginx/arc-health-web.nginx.conf`
- `deploy/nginx/arc-operator-shared-rpc-proxy.nginx.conf`
- `docs/public-node-checker.uk.md`
- `docs/public-node-exposure.uk.md`
- `docs/telegram-alerting.uk.md`
- `docs/telegram-bot-checker.uk.md`
- `docs/domain-deploy.uk.md`

## Testing notes

Tested locally and on a live Linux host with:

- a running Arc node
- Prometheus scraping
- Grafana dashboard import
- Alertmanager Telegram delivery
- the public checker web UI

Validated behaviors:

- local Arc node health checks
- stateful block progression tracking
- Prometheus metric export
- public checker SSRF protections
- self-host mode for checking the same machine without exposing RPC publicly
- Telegram alert delivery

## Suggested review framing

This is best reviewed as:

- operator tooling
- node observability starter pack
- community support infrastructure

It does not change Arc protocol behavior. It packages operator workflows and diagnostics into a reusable contribution.

## Suggested upstream path

Based on currently visible official sources, the safest contribution path is:

1. Open an issue or discussion around operator observability and public-node verification
2. Ask maintainers whether they prefer:
   - a PR to the public `arc-node` repository
   - a docs-only contribution in the Arc documentation source repository
   - or a separate examples / tooling repository

If the docs source repo is not publicly discoverable, start by sharing this as:

- a GitHub issue
- a Discord technical contribution post
- or a standalone repo the Arc team can review and link

## If maintainers prefer a smaller first PR

The contribution can be split into:

1. Core CLI + Prometheus + Grafana assets
2. Public checker web UI
3. Telegram checker bot and Telegram alerting docs

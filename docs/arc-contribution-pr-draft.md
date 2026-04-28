# Contribution Draft: Arc Public Node Checker + Operator Observability Pack

## Recommended Publishing Path

Based on the current official `circlefin/arc-node` repository structure, this should start as a standalone community tooling repository plus a compact upstream issue or discussion.

Why:

- the official repository already has a focused docs PR open for single-host monitoring;
- this project includes a full external tool, public website, Telegram bot, and observability assets, which is larger than a normal docs-only PR;
- the official `CONTRIBUTING.md` is currently focused mostly on repository development and protobuf checks, not third-party tool import;
- security-sensitive public probing deserves maintainer review before any official link is added.

If maintainers want it upstream later, split the contribution into smaller PRs.

## Suggested Standalone Repo Title

Arc Node Public Checker and Health Monitor

## Suggested Upstream Issue Title

Community tool: public Arc node checker and operator health monitor

## Suggested Smaller Upstream PR Title

docs: reference public Arc node checker and operator health monitor

## Suggested Upstream Issue Summary

This contribution adds an operator-focused Arc node monitoring toolkit that can be used in two ways:

1. As a local health monitor for self-hosted Arc nodes
2. As a public-facing checker that can probe a public Arc node by IP or hostname

The project includes:

- a CLI Arc node health monitor
- JSON and Discord-friendly status output
- Prometheus textfile collector export
- starter Prometheus alert rules
- a ready-to-import Grafana dashboard
- a public checker web UI
- a self-hostable Telegram checker bot
- deployment and operator documentation

The public checker is already deployable as a standalone community resource. It should not be treated as part of Arc protocol behavior.

## Why this is useful for the Arc ecosystem

- Gives node operators a practical observability baseline immediately
- Helps builders and community members verify whether a public Arc node is reachable and healthy from the public internet
- Turns common support/debugging steps into reusable tooling
- Provides a visible, operator-grade contribution that can be extended over time

## Security model

- The public checker blocks private, loopback, link-local, and reserved targets by default
- The checker probes only public IPs or hostnames by default and does not auto-map them back to localhost
- The checker runs with request timeouts, no redirect-following, and bounded metrics reads
- Large Prometheus `/metrics` responses are handled by sampling a bounded prefix and marking the response as truncated, not by downloading unbounded data
- The docs explicitly warn against exposing the Engine API (`8551`) to the public internet
- The docs explain that operators must intentionally expose public RPC if they want to be visible from the shared checker
- Public metrics exposure is documented as optional, not required

## What is based on documented Arc behavior

This contribution is built around current official Arc documentation:

- Arc nodes expose a local JSON-RPC endpoint
- Arc nodes run separate Execution Layer and Consensus Layer processes
- Arc node metrics are exposed via Prometheus-compatible endpoints when metrics are enabled
- Official examples bind RPC and metrics to `127.0.0.1` by default
- Arc Testnet current documented version is `v0.6.0`
- Default documented Arc ports include:
  - `8545` for EL JSON-RPC
  - `8551` for Engine API in RPC mode
  - `9001` for EL metrics
  - `29000` for CL metrics
  - `31000` for CL RPC

References:

- https://docs.arc.network/arc/tutorials/run-an-arc-node
- https://docs.arc.network/arc/tutorials/monitor-a-node
- https://docs.arc.network/arc/references/node-requirements
- https://docs.arc.network/arc/references/connect-to-arc
- https://github.com/circlefin/arc-node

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
- `docs/arc-node-install.md`
- `docs/production-setup.md`
- `docs/deploy-monitor-to-server.md`
- `docs/public-node-checker.md`
- `docs/public-node-exposure.md`
- `docs/telegram-alerting.md`
- `docs/telegram-bot-checker.md`
- `docs/domain-deploy.md`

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
- public remote checks against `http://NODE:8545`, `http://NODE:9001/metrics`, and `http://NODE:29000/metrics`
- large execution metrics responses where the first sampled prefix is valid Prometheus text
- Telegram alert delivery

## Suggested review framing

This is best reviewed as:

- operator tooling
- node observability starter pack
- community support infrastructure
- public remote checker for intentionally exposed public endpoints

It does not change Arc protocol behavior. It packages operator workflows and diagnostics into a reusable contribution.

## Suggested upstream path

Based on currently visible official sources, the safest contribution path is:

1. Publish this repository as a standalone community tool.
2. Open an issue or discussion around operator observability and public-node verification.
3. Ask maintainers whether they want a small docs reference after reviewing the public checker security model.
4. Avoid duplicating the existing single-host monitoring PR. Position this project as complementary:
   - local CLI derived metrics;
   - remote public checker;
   - Telegram checker bot;
   - public exposure guide;
   - reusable Grafana/Prometheus starter assets.

Ask maintainers whether they prefer:

- a standalone community repo only;
- a short reference from official docs;
- a docs-only PR in `circlefin/arc-node`;
- or a separate examples / tooling repository.

If a docs PR is requested, keep it small. Suggested scope:

- one Markdown file describing the external community tool;
- one link from a relevant monitoring/operator docs page;
- no protocol code changes.

## If maintainers prefer a smaller first PR

The contribution can be split into:

1. Core CLI + Prometheus + Grafana assets
2. Public checker web UI
3. Telegram checker bot and Telegram alerting docs

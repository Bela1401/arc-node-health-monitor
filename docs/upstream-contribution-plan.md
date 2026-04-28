# Upstream Contribution Plan

This document explains how to publish the Arc Node Health Monitor / Public Checker in a way that matches the current official Arc repository and documentation context.

Checked on: 2026-04-28.

## Official Sources Reviewed

- Official Arc docs: https://docs.arc.network/
- Official Arc node repository: https://github.com/circlefin/arc-node
- Arc node requirements: https://docs.arc.network/arc/references/node-requirements
- Run an Arc node: https://docs.arc.network/arc/tutorials/run-an-arc-node
- Monitoring a node: https://docs.arc.network/arc/tutorials/monitor-a-node
- Deploying a node as a service: https://docs.arc.network/arc/tutorials/deploy-node-as-service
- Connect to Arc: https://docs.arc.network/arc/references/connect-to-arc
- Arc security policy: https://github.com/circlefin/arc-node/blob/main/SECURITY.md

## Current Official Context

The official Arc node repository currently has:

- source code for the Arc Execution Layer, Consensus Layer, contracts, scripts, tests, and deployments;
- `docs/installation.md`;
- `docs/running-an-arc-node.md`;
- `docs/running-an-arc-node-docker.md`;
- `docs/ARCHITECTURE.md`;
- `docs/PROFILING.md`;
- `CONTRIBUTING.md`;
- `SECURITY.md`.

The repository does not currently expose a pull request template. Its `CONTRIBUTING.md` is mostly focused on protobuf workflow and repository development. The README asks contributors to run linting, build, unit tests, and coverage when contributing to the official codebase.

Security reports should not be filed as public GitHub issues. The official security policy points vulnerability reports to Circle's HackerOne bug bounty program.

## Important Fit Assessment

This project is larger than a normal docs patch. It includes:

- a standalone Python CLI;
- a public checker web UI;
- a Telegram checker bot;
- Grafana and Prometheus assets;
- Alertmanager configuration;
- deployment guides.

Because of that, a direct PR that imports the whole project into `circlefin/arc-node` may be too large for a first contribution.

There is also an open upstream PR for a single-host monitoring guide: https://github.com/circlefin/arc-node/pull/47. This project should not duplicate that scope. It should be positioned as complementary community tooling:

- local derived health checks;
- remote public checker;
- public endpoint diagnostics;
- Telegram checker and alerting support;
- reusable operator observability starter pack.

## Recommended Publishing Path

### Step 1: Publish as a standalone community repository

Create a public GitHub repository for this project first.

Recommended repo name:

```text
arc-node-health-monitor
```

Recommended description:

```text
Community Arc node health monitor, public checker, and observability starter pack.
```

Recommended topics:

```text
arc
arc-network
arc-node
blockchain
evm
monitoring
prometheus
grafana
telegram-bot
node-operator
```

Recommended README positioning:

```text
This is an independent community tool for Arc node operators. It is not an official Arc Network component unless accepted or linked by the Arc maintainers.
```

### Step 2: Share the live public checker

Use the deployed public checker as proof of work:

```text
https://arc-health.everstead.site
```

The public checker should clearly state:

- it checks only publicly reachable endpoints;
- RPC on `8545` is enough for a basic check;
- metrics on `9001` and `29000` are optional;
- `8551` must never be exposed publicly;
- private/local endpoints may appear unreachable even if the node is healthy locally.

### Step 3: Open a compact upstream issue or discussion

Suggested issue title:

```text
Community tool: public Arc node checker and operator health monitor
```

Suggested issue body:

```markdown
## Summary

I built a standalone community tool for Arc node operators:

- local CLI health monitor
- public remote node checker by IP/hostname
- JSON and Discord-friendly output
- Prometheus textfile export
- Grafana dashboard starter
- conservative Prometheus alert rules
- Telegram alerting examples
- self-hostable Telegram checker bot
- operator docs for local monitoring and optional public endpoint checks

Live checker:
https://arc-health.everstead.site

Repository:
<REPO_URL>

## Why this may help

It turns common Arc node support checks into repeatable tooling:

- RPC reachability and latency
- Arc Testnet chain ID check
- latest block height
- block progression tracking
- EL and CL metrics endpoint reachability
- public port checks for intentionally exposed endpoints
- suggested fixes for common operator issues

## Security model

- blocks private, loopback, link-local, and reserved targets by default;
- disables redirect following;
- enforces request timeouts;
- reads bounded metrics response prefixes;
- does not require or probe Engine API port `8551`;
- documents public metrics as optional.

## Request for maintainer feedback

Would the Arc team prefer this to remain a standalone community tool, or would a small docs reference PR be useful after review?
```

### Step 4: Only open an upstream PR if maintainers want it

If maintainers ask for a PR, keep the first PR small.

Recommended first PR shape:

- add one short Markdown file under `docs/`;
- link to the standalone repository and live checker;
- explain that it is a community tool;
- do not import the full Python project into `circlefin/arc-node`;
- do not duplicate an existing monitoring guide.

Suggested PR title:

```text
docs: reference community Arc node public checker
```

Suggested PR scope:

```text
Adds a short community tooling reference for an external Arc node public checker and health monitor. No protocol code changes.
```

## What Not To Do

- Do not claim the tool is official before maintainers approve or link it.
- Do not imply that running this tool affects validator eligibility.
- Do not file security-sensitive findings as public GitHub issues.
- Do not recommend exposing `8551`.
- Do not imply that metrics ports must be public; they are optional.
- Do not duplicate the current upstream single-host monitoring PR.

## Local Repository Checklist Before Publishing

- README explains local monitor vs public checker clearly.
- All public docs are in English.
- Official Arc facts are sourced and current.
- Public checker security model is documented.
- `8551` warning appears anywhere public exposure is discussed.
- The live domain works over HTTPS.
- The repo has a license before public release.
- Generated archives and runtime files are ignored.
- Demo screenshots or GIFs are optional but useful.

## Best Public Positioning

Use this positioning:

```text
Independent community tooling for Arc node operators.
```

Avoid this positioning:

```text
Official Arc monitoring stack.
```

The strongest contribution path is public proof of work: a working checker, clear docs, reproducible diagnostics, and respectful maintainer feedback requests.

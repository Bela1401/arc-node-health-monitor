# Community Post Draft: Arc Node Public Checker

## Short version

I built a small public Arc node checker for operators who want a quick external view of their node health.

Website flow:

1. Open the checker
2. Enter a public Arc node IP or hostname
3. Run the check
4. See RPC status, latest block, metrics status, open ports, and suggested fixes

The checker is designed as a community support tool, not as a validator-role promise or ranking mechanism.

## What it checks

For a submitted node target, the checker probes:

- `http://NODE:8545`
- `http://NODE:9001/metrics`
- `http://NODE:29000/metrics`

It runs JSON-RPC checks for:

- `eth_blockNumber`
- `eth_chainId` with fallback support
- `web3_clientVersion`

It also checks:

- RPC latency
- latest observed block height
- execution metrics reachability
- consensus metrics reachability
- public TCP port status for `8545`, `9001`, and `29000`

## Why it may be useful

This can help operators quickly answer:

- Is my RPC reachable from the public internet?
- Is my node reporting the expected Arc Testnet chain ID?
- Are my metrics endpoints reachable?
- Are the intended public ports open?
- If something is wrong, what should I check first?

It is also useful for Discord support because the UI can copy a clean summary that includes the target, overall status, RPC status, block number, metrics status, issue, and suggested fix.

## Important security note

The checker only tests public endpoints. If a node keeps RPC or metrics bound to `127.0.0.1`, the public checker will show them as unreachable even if the node is healthy locally.

Operators who want their node to be visible to a shared public checker can expose:

```bash
ufw allow 8545/tcp
```

For metrics visibility, they can optionally expose:

```bash
ufw allow 9001/tcp
ufw allow 29000/tcp
```

Never expose:

```text
8551
```

`8551` is the Engine API and should stay private.

## Current scope

This is a starter contribution that includes:

- CLI health monitor
- public checker web UI
- JSON and Discord-friendly output
- Prometheus textfile export
- Grafana dashboard starter
- Prometheus alert rules
- Telegram alerting docs
- Telegram checker bot docs
- public node exposure guide

## Review request

I would appreciate feedback from Arc operators and maintainers on:

- whether the checks match real operator needs;
- whether the public exposure guidance is safe and clear;
- which additional diagnostics would help during testnet support;
- whether this should live as a standalone community tool, docs contribution, or example under an Arc repository.

The goal is to make Arc node troubleshooting easier and more reproducible for the community.

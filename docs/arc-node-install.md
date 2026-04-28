# Arc Node Installation Notes

This guide summarizes a practical Arc Testnet full-node setup flow and shows where the Arc Node Health Monitor fits after the node is running.

Always verify the latest official Arc documentation before installing or upgrading node software. Arc is currently in testnet, node software is alpha, and commands can change.

## Confirmed Context

Current official baseline checked on 2026-04-28:

- Network: `Arc Testnet`
- Chain ID: `5042002`
- Current Arc Testnet node version in the official repository docs: `v0.6.0`
- Public developer RPC: `https://rpc.testnet.arc.network`
- Local node RPC in official examples: `http://localhost:8545`
- EL metrics port: `9001`
- CL metrics port: `29000`
- CL RPC port: `31000`
- Engine API port in RPC mode: `8551`

An Arc full node verifies blocks and exposes local RPC. It is not the same as a validator role. Official Arc docs state that validator participation is permissioned, while running a full node is open.

## 1. Prepare The Server

Use a Linux server that meets the current official Arc node requirements:

- Ubuntu 22.04+ or Debian 12+
- CPU with higher clock speed prioritized over core count
- 64 GB+ memory
- 1 TB+ NVMe SSD, TLC recommended
- stable 24 Mbps+ network bandwidth

Keep extra disk space available for compressed snapshots, extracted snapshots, and database growth.

## 2. Install Arc Node Binaries

The official Arc repository documents two install paths:

1. Pre-built binaries through `arcup`
2. Build from source

Use `arcup` unless you specifically need to build from source:

```bash
curl -L https://raw.githubusercontent.com/circlefin/arc-node/main/arcup/install | bash
source $HOME/.arc/env
```

Verify:

```bash
arc-snapshots --version
arc-node-execution --version
arc-node-consensus --version
arcup --help
```

If building from source, clone the official repository and use the release tag documented for the current network:

```bash
git clone https://github.com/circlefin/arc-node.git
cd arc-node
git checkout v0.6.0
git submodule update --init --recursive
cargo install --path crates/node
cargo install --path crates/malachite-app
cargo install --path crates/snapshots
```

## 3. Configure Paths

The official node guide uses these paths:

```bash
cat << "EOF" > ~/.arc_env
ARC_HOME="${ARC_HOME:-$HOME/.arc}"
ARC_RUN="/run/arc"
ARC_EXECUTION=$ARC_HOME/execution
ARC_CONSENSUS=$ARC_HOME/consensus
EOF

source ~/.arc_env
mkdir -p "$ARC_EXECUTION" "$ARC_CONSENSUS"
sudo install -d -o "$USER" "$ARC_RUN"
```

When running under systemd, `RuntimeDirectory=arc` can create `/run/arc` automatically.

## 4. Download Snapshots

Official docs state that syncing a new Arc node from genesis is currently not supported, so a snapshot is needed to bootstrap.

```bash
arc-snapshots download \
  --chain=arc-testnet \
  --execution-path "$ARC_EXECUTION" \
  --consensus-path "$ARC_CONSENSUS"
```

Snapshot download and extraction can take time. The terminal may be quiet during extraction.

## 5. Initialize Consensus Layer

This is a one-time setup step:

```bash
arc-node-consensus init --home "$ARC_CONSENSUS"
```

## 6. Start Execution Layer

Local IPC mode is the simplest colocated setup:

```bash
arc-node-execution node \
  --chain arc-testnet \
  --datadir "$ARC_EXECUTION" \
  --full \
  --ipcpath "$ARC_RUN/reth.ipc" \
  --auth-ipc \
  --auth-ipc.path "$ARC_RUN/auth.ipc" \
  --http \
  --http.addr 127.0.0.1 \
  --http.port 8545 \
  --http.api eth,net,web3,txpool,trace,debug \
  --metrics 127.0.0.1:9001 \
  --disable-discovery \
  --enable-arc-rpc \
  --rpc.forwarder https://rpc.quicknode.testnet.arc.network/
```

Notes:

- `8545` is the Execution Layer JSON-RPC endpoint.
- `9001` is the Execution Layer Prometheus metrics endpoint.
- Official examples bind RPC and metrics to `127.0.0.1` by default.
- The official guide uses `--full` on the first start when bootstrapping from a pruned snapshot. After the initial startup succeeds, review the latest official guidance before deciding whether to keep or remove it.
- Official node requirements also caution that EL pruning is currently considered unstable. If you observe memory pressure, review the official backpressure guidance and current release notes before changing pruning flags.

## 7. Start Consensus Layer

Start the Consensus Layer after the Execution Layer is running:

```bash
arc-node-consensus start \
  --home "$ARC_CONSENSUS" \
  --full \
  --eth-socket "$ARC_RUN/reth.ipc" \
  --execution-socket "$ARC_RUN/auth.ipc" \
  --rpc.addr 127.0.0.1:31000 \
  --follow \
  --follow.endpoint https://rpc.drpc.testnet.arc.network,wss=rpc.drpc.testnet.arc.network \
  --follow.endpoint https://rpc.quicknode.testnet.arc.network,wss=rpc.quicknode.testnet.arc.network \
  --follow.endpoint https://rpc.blockdaemon.testnet.arc.network,wss=rpc.blockdaemon.testnet.arc.network/websocket \
  --execution-persistence-backpressure \
  --execution-persistence-backpressure-threshold=50 \
  --metrics 127.0.0.1:29000
```

Notes:

- `31000` is the Consensus Layer RPC endpoint.
- `29000` is the Consensus Layer Prometheus metrics endpoint.
- The node follows documented relay endpoints for redundancy.

## 8. Verify Sync

Use `cast` if Foundry is installed:

```bash
cast block-number --rpc-url http://localhost:8545
```

Or use JSON-RPC directly:

```bash
curl -s -X POST http://localhost:8545 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'
```

Run the check several times. The block height should increase over time. If it remains `0x0`, check Consensus Layer logs.

Metrics checks:

```bash
curl -s http://localhost:9001/metrics | head -5
curl -s http://localhost:29000/metrics | head -5
```

Expected: Prometheus text format.

## 9. Deploy As systemd Services

For production-like operation, use systemd services for:

- restart on failure
- startup after reboot
- journal logs through `journalctl`

Official Arc docs provide systemd unit examples for:

- `arc-execution.service`
- `arc-consensus.service`

After starting services:

```bash
sudo systemctl status arc-execution
sudo systemctl status arc-consensus
sudo journalctl -u arc-execution -n 100 --no-pager
sudo journalctl -u arc-consensus -n 100 --no-pager
```

## 10. Connect This Monitor

Once the node is running, point this monitor to local endpoints:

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
  "metrics_output": "/var/lib/node_exporter/textfile_collector/arc-node-health.prom"
}
```

Run:

```bash
python -m arc_health --config /etc/arc/arc-node-health.json --format text
```

## Public Checker Note

The local monitor should normally use `127.0.0.1` endpoints.

The public checker is different: it tests whether another server can reach a node over the public internet. If you want your node to be visible from a shared public checker, expose only the intended public endpoints and read [public-node-exposure.md](./public-node-exposure.md).

Never expose:

```text
8551
```

`8551` is the Engine API in RPC mode and must stay private or tightly restricted to the Consensus Layer host.

## References

- Official Arc docs: https://docs.arc.network/
- Official Arc node repository: https://github.com/circlefin/arc-node
- Node requirements: https://docs.arc.network/arc/references/node-requirements
- Run an Arc node: https://docs.arc.network/arc/tutorials/run-an-arc-node
- Deploying a node as a service: https://docs.arc.network/arc/tutorials/deploy-node-as-service
- Monitoring a node: https://docs.arc.network/arc/tutorials/monitor-a-node
- Connect to Arc: https://docs.arc.network/arc/references/connect-to-arc

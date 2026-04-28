# Arc Node Installation Notes

This guide summarizes a practical Arc Testnet full-node setup flow and prepares the node for local monitoring.

Always verify the latest official Arc documentation before installing or upgrading node software. Testnet commands, versions, and requirements can change.

## Confirmed Context

The project currently targets Arc Testnet:

- network: `Arc Testnet`
- chain ID: `5042002`
- public RPC: `https://rpc.testnet.arc.network`
- local node RPC: commonly `http://localhost:8545`
- EL metrics port: `9001`
- CL metrics port: `29000`
- CL local RPC port: `31000`

An Arc full node verifies blocks and exposes local RPC; it is not the same as a validator role.

## 1. Prepare The Server

Use a Linux server that meets the current official Arc node requirements. Practical baseline:

- Ubuntu 22.04+ or Debian 12+
- sufficient RAM for testnet operation
- NVMe SSD storage
- stable network

Keep extra disk space available for snapshots and database growth.

## 2. Install Tooling

Rust:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source ~/.cargo/env
```

Foundry is useful for `cast` checks:

- https://book.getfoundry.sh/getting-started/installation

## 3. Clone Official Arc Node Repository

```bash
git clone https://github.com/circlefin/arc-node.git
cd arc-node
git submodule update --init --recursive
```

If the official docs specify a release tag, check it out before building:

```bash
git checkout <OFFICIAL_VERSION_TAG>
```

## 4. Build And Install Binaries

The node stack commonly includes:

- `arc-node-execution`
- `arc-node-consensus`
- `arc-snapshots`

Example:

```bash
cargo install --path crates/node
cargo install --path crates/malachite-app
cargo install --path crates/snapshots
```

Verify:

```bash
arc-snapshots --version
arc-node-execution --version
arc-node-consensus --version
```

## 5. Create Data Directories

```bash
mkdir -p ~/.arc/execution ~/.arc/consensus
sudo install -d -o $USER /run/arc
```

## 6. Download Snapshot

```bash
arc-snapshots download --chain=arc-testnet
```

Snapshot download and extraction can take time and disk space. Ensure the server has enough free storage before starting.

## 7. Start Execution Layer

Example local IPC mode:

```bash
arc-node-execution node \
  --chain arc-testnet \
  --datadir ~/.arc/execution \
  --disable-discovery \
  --ipcpath /run/arc/reth.ipc \
  --auth-ipc \
  --auth-ipc.path /run/arc/auth.ipc \
  --http \
  --http.addr 127.0.0.1 \
  --http.port 8545 \
  --http.api eth,net,web3,txpool,trace,debug \
  --metrics 127.0.0.1:9001 \
  --enable-arc-rpc \
  --rpc.forwarder https://rpc.quicknode.testnet.arc.network/
```

Important:

- `8545` is the JSON-RPC endpoint.
- `9001` is the EL Prometheus metrics endpoint.
- Keep local endpoints on `127.0.0.1` unless you intentionally need public access.

## 8. Initialize Consensus Layer

```bash
arc-node-consensus init --home ~/.arc/consensus
```

## 9. Start Consensus Layer

```bash
arc-node-consensus start \
  --home ~/.arc/consensus \
  --eth-socket /run/arc/reth.ipc \
  --execution-socket /run/arc/auth.ipc \
  --rpc.addr 127.0.0.1:31000 \
  --follow \
  --follow.endpoint https://rpc.drpc.testnet.arc.network,wss=rpc.drpc.testnet.arc.network \
  --follow.endpoint https://rpc.quicknode.testnet.arc.network,wss=rpc.quicknode.testnet.arc.network \
  --follow.endpoint https://rpc.blockdaemon.testnet.arc.network,wss=rpc.blockdaemon.testnet.arc.network/websocket \
  --metrics 127.0.0.1:29000
```

Important:

- `31000` is a local CL RPC endpoint.
- `29000` is the CL Prometheus metrics endpoint.
- Start CL after EL is running.

## 10. Verify Sync

```bash
cast block-number --rpc-url http://localhost:8545
```

Run it several times. A healthy synced or syncing node should return a block height that moves over time.

Metrics checks:

```bash
curl -s http://localhost:9001/metrics | head -5
curl -s http://localhost:29000/metrics | head -5
```

Expected: Prometheus text format.

## 11. Move To systemd

For production-like operation, use systemd services for:

- restart on failure
- startup after reboot
- clear logs through `journalctl`

See official Arc docs for the current recommended service templates.

## 12. Connect This Monitor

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

## Security Reminder

Do not expose the Engine API:

```text
8551
```

If you want your node to be visible from a shared public checker, expose only the intended public endpoints and read [public-node-exposure.md](./public-node-exposure.md).

## References

- https://docs.arc.network/
- https://docs.arc.network/arc/references/connect-to-arc
- https://docs.arc.network/arc/concepts/running-a-node
- https://docs.arc.network/arc/concepts/system-overview

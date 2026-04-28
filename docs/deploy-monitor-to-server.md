# Deploy The Monitor To A Node Server

Use this guide when:

- the repository is on your local machine
- the Arc node already runs on a Linux server
- you want to copy the monitor to the server and run it next to the node

## Option 1: Copy With `scp`

From Windows PowerShell:

```powershell
cd C:\Users\ADMIN\Desktop\arc
ssh root@YOUR_SERVER_IP "mkdir -p /opt/arc-node-health"
scp -r C:\Users\ADMIN\Desktop\arc\* root@YOUR_SERVER_IP:/opt/arc-node-health/
```

If wildcard copying is inconvenient:

```powershell
scp -r C:\Users\ADMIN\Desktop\arc root@YOUR_SERVER_IP:/opt/
```

On the server:

```bash
cd /opt/arc-node-health
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
python -m arc_health --help
```

## Option 2: Git

On the server:

```bash
cd /opt
git clone YOUR_REPO_URL arc-node-health
cd arc-node-health
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
python -m arc_health --help
```

For updates:

```bash
cd /opt/arc-node-health
git pull
. .venv/bin/activate
python -m pip install -e .
```

## Option 3: Archive Upload

From local PowerShell:

```powershell
cd C:\Users\ADMIN\Desktop\arc
tar -czf arc-node-health.tar.gz arc_health deploy docs examples observability README.md pyproject.toml
scp .\arc-node-health.tar.gz root@YOUR_SERVER_IP:/opt/
```

On the server:

```bash
mkdir -p /opt/arc-node-health
tar -xzf /opt/arc-node-health.tar.gz -C /opt/arc-node-health
cd /opt/arc-node-health
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
```

## Configure

Create directories:

```bash
mkdir -p /etc/arc
mkdir -p /var/lib/arc-health
mkdir -p /var/lib/node_exporter/textfile_collector
```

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
  "metrics_output": "/var/lib/node_exporter/textfile_collector/arc-node-health.prom"
}
```

## Test

```bash
cd /opt/arc-node-health
. .venv/bin/activate

python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format text
```

Full test:

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format json \
  --write-json /var/lib/arc-health/latest.json \
  --write-discord /var/lib/arc-health/latest-discord.md \
  --metrics-output /var/lib/node_exporter/textfile_collector/arc-node-health.prom
```

Success indicators:

- `python -m arc_health --help` works
- no `No module named arc_health` error
- RPC check returns `ok`
- `block_number` appears
- `arc-node-health.prom` is written

# Make An Arc Node Visible To A Shared Public Checker

This guide is for Arc operators who want their node to be checkable from a shared public checker website or Telegram checker bot.

The goal is to let an operator enter a public IP or hostname and get a clear status for RPC, block height, metrics, and ports without installing the checker on every node.

## Short Answer

Expose these ports if you want a full public check:

```text
8545/tcp   RPC
9001/tcp   execution metrics
29000/tcp  consensus metrics
```

Expose only `8545/tcp` if you want RPC-only checks.

Never expose:

```text
8551/tcp   Engine API
```

## What The Checker Tries

For:

```text
NODE_IP
```

the checker probes:

```text
http://NODE_IP:8545
http://NODE_IP:9001/metrics
http://NODE_IP:29000/metrics
```

RPC checks:

- `eth_blockNumber`
- `eth_chainId`
- fallback `net_version`
- `web3_clientVersion`

Metrics checks:

- HTTP status
- latency
- Prometheus text format
- public internet reachability

TCP port checks:

- `8545`
- `9001`
- `29000`

## Check Current Bind Addresses

On the Arc node server:

```bash
ss -lntp | grep -E ':8545|:9001|:29000|:8551|:31000'
```

If you see:

```text
127.0.0.1:8545
127.0.0.1:9001
127.0.0.1:29000
```

then a shared public checker cannot reach those endpoints.

For a full public check, the public endpoints need to listen on:

```text
0.0.0.0:8545
0.0.0.0:9001
0.0.0.0:29000
```

Keep sensitive/internal endpoints local:

```text
127.0.0.1:8551
127.0.0.1:31000
```

## Open Firewall Ports

### UFW

```bash
ufw allow 8545/tcp
ufw allow 9001/tcp
ufw allow 29000/tcp
ufw status
```

RPC only:

```bash
ufw allow 8545/tcp
ufw status
```

If `ufw status` shows `inactive`, also check your VPS or cloud provider firewall.

## Docker Port Mapping

For Docker:

```bash
-p 8545:8545
-p 9001:9001
-p 29000:29000
```

For Docker Compose:

```yaml
ports:
  - "8545:8545"
  - "9001:9001"
  - "29000:29000"
```

Do not publish:

```yaml
ports:
  - "8551:8551"
```

## systemd Example

Inspect service files:

```bash
systemctl cat arc-execution.service
systemctl cat arc-consensus.service
```

Create backups:

```bash
cp /etc/systemd/system/arc-execution.service /etc/systemd/system/arc-execution.service.backup.$(date +%Y%m%d-%H%M%S)
cp /etc/systemd/system/arc-consensus.service /etc/systemd/system/arc-consensus.service.backup.$(date +%Y%m%d-%H%M%S)
```

Typical public-check changes:

```bash
sed -i 's/--http.addr 127.0.0.1/--http.addr 0.0.0.0/' /etc/systemd/system/arc-execution.service
sed -i 's/127.0.0.1:9001/0.0.0.0:9001/' /etc/systemd/system/arc-execution.service
sed -i 's/127.0.0.1:29000/0.0.0.0:29000/' /etc/systemd/system/arc-consensus.service
```

Reload and restart:

```bash
systemctl daemon-reload
systemctl restart arc-execution.service
systemctl restart arc-consensus.service
```

Verify:

```bash
systemctl status arc-execution.service --no-pager
systemctl status arc-consensus.service --no-pager
ss -lntp | grep -E ':8545|:9001|:29000|:8551|:31000'
```

Expected safe state:

```text
0.0.0.0:8545
0.0.0.0:9001
0.0.0.0:29000
127.0.0.1:8551
127.0.0.1:31000
```

## Manual Checks

Replace `PUBLIC_NODE_IP` with the node IP:

```bash
curl -s http://PUBLIC_NODE_IP:8545 \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'
```

```bash
curl -s http://PUBLIC_NODE_IP:9001/metrics | head
curl -s http://PUBLIC_NODE_IP:29000/metrics | head
```

Large metrics responses are normal. The public checker samples a bounded prefix and reports `large response sampled` when the sampled prefix is valid Prometheus text.

## Reading Checker Results

### Healthy

- RPC is reachable
- latest block was returned
- chain ID matches Arc Testnet
- execution metrics are reachable
- consensus metrics are reachable
- ports `8545`, `9001`, and `29000` are open

### Warning

The node is partially visible. Examples:

- RPC works but metrics are private
- one metrics endpoint is unavailable
- metrics format is unexpected
- block progression needs more samples

### Critical

The checker cannot confirm basic liveness. Examples:

- RPC is unreachable
- RPC returns an error
- chain ID does not match Arc Testnet
- block height appears stalled or regressed

## Security Recommendations

Only expose public RPC and metrics if you understand the operational risk.

Recommended:

- expose only read-only RPC namespaces
- use rate limits
- use provider firewall rules or allowlists
- monitor logs after opening ports
- never expose `8551`
- avoid exposing internal ports unless required

If an operator does not want to expose public endpoints, use local CLI monitoring, Prometheus/Grafana over a private network, or private access through VPN.

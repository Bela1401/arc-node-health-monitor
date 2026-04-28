# Public Arc Node Checker

The public checker lets any Arc operator open a shared website, enter a public node IP or hostname, and verify whether the node is reachable from the public internet.

This is a **remote public check**. It does not map the submitted IP back to `localhost`, and the operator does not need to install this repository on their own server.

## What The Checker Tests

For a submitted `TARGET`, the backend builds:

```text
http://TARGET:8545
http://TARGET:9001/metrics
http://TARGET:29000/metrics
```

It then checks:

- JSON-RPC methods: `eth_blockNumber`, `eth_chainId` or `net_version`, and `web3_clientVersion`
- RPC latency
- latest observed block height
- expected Arc Testnet chain ID: `5042002`
- Prometheus text compatibility for metrics endpoints
- TCP reachability for ports `8545`, `9001`, and `29000`
- simple diagnostics with suggested operator actions

Large Prometheus `/metrics` responses are handled safely: the checker reads a bounded prefix, verifies that the sampled data looks like Prometheus text, and marks the response as `truncated` instead of downloading unbounded data.

## What The UI Shows

After a check, the UI shows:

- `Healthy`, `Warning`, `Critical`, or `Unknown`
- RPC status
- block height
- metrics status
- port status
- a short diagnosis
- suggested fixes
- collapsed advanced details with endpoint table, raw JSON, debug data, and local browser history

Raw JSON and debug output are intentionally hidden under `Advanced details` by default.

## Run Locally

```bash
python -m pip install -e .
arc-health-web --host 127.0.0.1 --port 8080 --state-dir .state/web-targets
```

Open:

```text
http://127.0.0.1:8080
```

For production, keep `arc-health-web` bound to `127.0.0.1:8080` and expose it through Nginx with TLS.

## Production Shape

Recommended deployment:

```text
Internet
  -> Nginx / TLS / domain
  -> 127.0.0.1:8080 arc-health-web
```

Starter files:

- [deploy/systemd/arc-health-web.service](../deploy/systemd/arc-health-web.service)
- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)
- [domain-deploy.md](./domain-deploy.md)

## Make A Node Visible To The Checker

The shared checker can only see endpoints that are publicly reachable from the checker server.

Official Arc node examples bind RPC and metrics to `127.0.0.1` by default. That is the safer local-monitoring posture. Public exposure is optional and should be an explicit operator decision.

Basic public check:

```text
8545/tcp  Arc execution JSON-RPC
```

Full public check, if the operator intentionally wants public metrics visibility:

```text
8545/tcp   Arc execution JSON-RPC
9001/tcp   Execution metrics, optional
29000/tcp  Consensus metrics, optional
```

### UFW

RPC-only:

```bash
ufw allow 8545/tcp
ufw status
```

RPC plus public metrics:

```bash
ufw allow 8545/tcp
ufw allow 9001/tcp
ufw allow 29000/tcp
ufw status
```

If `ufw status` is `inactive`, also check the VPS or cloud provider firewall.

### Docker Ports

RPC-only:

```bash
-p 8545:8545
```

RPC plus public metrics:

```bash
-p 8545:8545
-p 9001:9001
-p 29000:29000
```

### systemd / Native Node Example

Check bind addresses:

```bash
ss -lntp | grep -E ':8545|:9001|:29000|:8551|:31000'
```

Public-checkable state:

```text
0.0.0.0:8545
0.0.0.0:9001    optional metrics exposure
0.0.0.0:29000   optional metrics exposure
127.0.0.1:8551
127.0.0.1:31000
```

Example changes if an operator intentionally wants public RPC and metrics.

Review the service files first. Do not run these commands blindly if your service names, paths, or flags differ from the official examples:

```bash
cp /etc/systemd/system/arc-execution.service /etc/systemd/system/arc-execution.service.backup.$(date +%Y%m%d-%H%M%S)
cp /etc/systemd/system/arc-consensus.service /etc/systemd/system/arc-consensus.service.backup.$(date +%Y%m%d-%H%M%S)

sed -i 's/--http.addr 127.0.0.1/--http.addr 0.0.0.0/' /etc/systemd/system/arc-execution.service
sed -i 's/127.0.0.1:9001/0.0.0.0:9001/' /etc/systemd/system/arc-execution.service
sed -i 's/127.0.0.1:29000/0.0.0.0:29000/' /etc/systemd/system/arc-consensus.service

systemctl daemon-reload
systemctl restart arc-execution.service
systemctl restart arc-consensus.service
```

Verify:

```bash
ss -lntp | grep -E ':8545|:9001|:29000|:8551|:31000'
curl -s http://PUBLIC_NODE_IP:8545 \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'
curl -s http://PUBLIC_NODE_IP:9001/metrics | head
curl -s http://PUBLIC_NODE_IP:29000/metrics | head
```

## Security Notes

Never expose:

```text
8551/tcp
```

`8551` is the Engine API and should remain private, usually bound to `127.0.0.1:8551`.

Also avoid exposing internal consensus RPC unless you explicitly need it:

```text
31000/tcp
```

For public RPC, consider:

- read-only namespaces
- rate limits
- provider firewall rules or allowlists
- reverse proxy protection
- log monitoring after opening endpoints
- closing public metrics ports again after testing if they are not meant to stay public

## Result Meanings

### Healthy

RPC, execution metrics, consensus metrics, and public ports are reachable.

### Warning

RPC is reachable, but one or more metrics endpoints are private, unavailable, or returning an unexpected format. This can be acceptable if the operator intentionally keeps metrics private. In that case, use the local CLI monitor or private Prometheus for full observability.

### Critical

The checker cannot confirm basic node liveness because RPC is unreachable, returns an error, reports an unexpected chain ID, or block progression looks unhealthy.

## If Operators Do Not Want Public Endpoints

That is a valid security choice. In that case, the shared public checker cannot verify the node directly.

Alternatives:

- run the CLI monitor locally on the node host
- use Prometheus/Grafana over a private network
- self-host the checker next to the node
- use VPN or private monitoring access

# Як зробити ноду доступною для спільного public checker

Цей гайд пояснює, що саме має бути відкрито в інших Arc node операторів, якщо ти хочеш, щоб спільний public checker сайт міг показувати їхній стан по IP або hostname.

## Коротко

Public checker працює **сервер-сайд**. Це означає:

- сайт сам звертається до чужої ноди
- браузер користувача не ходить прямо в RPC або metrics endpoints
- якщо чужа нода не експонує потрібні порти назовні, сайт просто не зможе її перевірити

## Що підтверджено офіційною документацією Arc

Офіційні Arc docs зараз документують такі стандартні порти:

- `8545/tcp` — Execution Layer JSON-RPC
- `9001/tcp` — Execution Layer metrics
- `29000/tcp` — Consensus Layer metrics
- `8551/tcp` — Engine API

Джерела:

- [Run an Arc Node](https://docs.arc.network/arc/tutorials/run-an-arc-node)
- [Monitoring a Node](https://docs.arc.network/arc/tutorials/monitor-a-node)
- [Node Requirements](https://docs.arc.network/arc/references/node-requirements)

## Найкраща модель

Є 3 реальні режими використання.

### 1. Self-host mode для власної ноди

Найбезпечніший варіант.

- оператор піднімає власний checker сайт або Telegram bot
- RPC і metrics лишаються локальними
- сайт дивиться на `127.0.0.1`

Це рекомендований варіант для більшості операторів.

### 2. Shared public checker з публічним RPC

Мінімум, який потрібен, щоб спільний сайт показував хоча б базовий стан:

- публічно доступний RPC endpoint

Тоді сайт зможе показати:

- RPC reachability
- RPC latency
- latest block
- chain progression
- частину service state

Metrics endpoint-и можна лишити закритими, а в UI просто очищати їхні поля.

### 3. Shared public checker з публічним RPC + metrics

Повний режим:

- публічний RPC
- публічний EL metrics
- публічний CL metrics

Тоді сайт покаже ще й:

- execution metrics reachability
- consensus metrics reachability
- повніший service state

## Дуже важливі безпекові правила

### Не відкривати Engine API

Порт `8551` не можна відкривати у публічний інтернет.

Офіційні Arc docs прямо попереджають, що Engine API контролює block production і має бути захищений firewall rules або private network.

### Не відкривати “широкий” public RPC з debug/trace/txpool без потреби

Офіційний tutorial для локальної ноди використовує:

```text
--http.api eth,net,web3,txpool,trace,debug
```

Але це локальний operator-oriented набір, не рекомендований як public internet endpoint.

Для public checker краще мінімізувати RPC namespaces до:

```text
eth,net,web3
```

Для нашого checker цього достатньо, бо він використовує лише:

- `eth_blockNumber`
- `eth_chainId`

## Рекомендована конфігурація для shared checker

### Варіант A: відкритий тільки public RPC

Найпрактичніший компроміс:

- `8545/tcp` відкритий
- `9001/tcp` і `29000/tcp` лишаються закритими
- у UI metrics поля можна лишити порожніми

### Варіант B: відкритий public RPC + public metrics

Підходить, якщо оператор свідомо хоче повний observability exposure.

## systemd override для Arc execution service

Офіційний service guide використовує `arc-execution.service`.

Щоб не переписувати весь unit file, краще зробити override:

```bash
sudo systemctl edit arc-execution
```

І додати:

```ini
[Service]
ExecStart=
ExecStart=/usr/local/bin/arc-node-execution node \
  --chain arc-testnet \
  --datadir %h/.arc/execution \
  --disable-discovery \
  --ipcpath /run/arc/reth.ipc \
  --auth-ipc \
  --auth-ipc.path /run/arc/auth.ipc \
  --http \
  --http.addr 0.0.0.0 \
  --http.port 8545 \
  --http.api eth,net,web3 \
  --metrics 127.0.0.1:9001 \
  --enable-arc-rpc \
  --rpc.forwarder https://rpc.quicknode.testnet.arc.network/
```

Це відкриє лише public RPC і лишить metrics локальними.

### Якщо хочеш ще й публічні metrics

Тоді заміни:

```text
--metrics 127.0.0.1:9001
```

на:

```text
--metrics 0.0.0.0:9001
```

## systemd override для Arc consensus service

Офіційний service guide використовує `arc-consensus.service`.

```bash
sudo systemctl edit arc-consensus
```

І додай:

```ini
[Service]
ExecStart=
ExecStart=/usr/local/bin/arc-node-consensus start \
  --home %h/.arc/consensus \
  --eth-socket /run/arc/reth.ipc \
  --execution-socket /run/arc/auth.ipc \
  --rpc.addr 127.0.0.1:31000 \
  --follow \
  --follow.endpoint https://rpc.drpc.testnet.arc.network,wss=rpc.drpc.testnet.arc.network \
  --follow.endpoint https://rpc.quicknode.testnet.arc.network,wss=rpc.quicknode.testnet.arc.network \
  --follow.endpoint https://rpc.blockdaemon.testnet.arc.network,wss=rpc.blockdaemon.testnet.arc.network \
  --metrics 127.0.0.1:29000
```

Якщо потрібні публічні CL metrics, заміни:

```text
--metrics 127.0.0.1:29000
```

на:

```text
--metrics 0.0.0.0:29000
```

## Перезапуск після override

```bash
sudo systemctl daemon-reload
sudo systemctl restart arc-execution
sudo systemctl restart arc-consensus
sudo systemctl status arc-execution --no-pager
sudo systemctl status arc-consensus --no-pager
```

## Відкриття firewall портів

### Якщо потрібен тільки public RPC

```bash
sudo ufw allow 8545/tcp comment 'Arc public RPC'
sudo ufw status
```

### Якщо потрібні ще й публічні metrics

```bash
sudo ufw allow 9001/tcp comment 'Arc EL metrics'
sudo ufw allow 29000/tcp comment 'Arc CL metrics'
sudo ufw status
```

## Перевірка ззовні

RPC:

```bash
curl -s http://<PUBLIC_IP>:8545 \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
```

EL metrics:

```bash
curl -s http://<PUBLIC_IP>:9001/metrics | head -5
```

CL metrics:

```bash
curl -s http://<PUBLIC_IP>:29000/metrics | head -5
```

## Що я рекомендую для спільного сайту

### Рекомендований мінімум

- expose тільки `8545`
- metrics лишати закритими
- у сайті metrics ports просто очищати

### Коли має сенс expose metrics

- якщо оператор свідомо хоче повний публічний health view
- якщо це окремий testnet-only node
- якщо він розуміє наслідки observability exposure

## Що краще не рекомендувати як community default

- `8551` публічно
- `debug/trace/txpool` на публічному RPC
- відкриття всіх портів “щоб просто запрацювало”

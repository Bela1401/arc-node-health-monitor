# Arc Node: покроковий мануал встановлення

Цей гайд зібраний під **Arc Testnet** і поєднує:

- офіційний порядок встановлення Arc node
- уточнені параметри, які ми вже перевірили
- підготовку під наш health monitor після запуску ноди

## Що підтверджено офіційно

На момент перевірки в офіційних Arc docs підтверджено:

- мережа: `Arc Testnet`
- chain ID: `5042002`
- public RPC: `https://rpc.testnet.arc.network`
- node version у docs: `v0.6.0`
- локальний RPC ноди: `http://localhost:8545`
- EL metrics port: `9001`
- CL metrics port: `29000`
- CL local RPC port: `31000`

Arc node — це **full node, а не validator**. Нода не бере участі в консенсусі, а лише самостійно верифікує блоки і віддає локальний RPC.

## Що я рекомендую для старту

Починай з **IPC mode на одному Linux-хості**. Це дефолтний і найпростіший режим в офіційних docs.

Не починай одразу з RPC mode між двома серверами, якщо тобі не потрібна рознесена архітектура.

## 1. Підготуй сервер

Офіційні minimum requirements:

- OS: `Ubuntu 22.04+` або `Debian 12+`
- RAM: `64 GB+`
- storage: `1 TB+ NVMe SSD`
- network: стабільний канал `24 Mbps+`

Практично:

- краще окремий Linux VPS або dedicated server
- не став ноду на ту ж слабку машину, де в тебе все інше
- залиш запас по диску, бо snapshot і sync займають багато місця

## 2. Встанови залежності

### Rust

Arc docs ведуть через Rust toolchain, бо node binaries збираються з source.

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source ~/.cargo/env
```

### Foundry

Офіційний Arc tutorial використовує `cast` для перевірки sync status. Якщо Foundry ще не встановлений, постав його за офіційною інструкцією Foundry:

- https://book.getfoundry.sh/getting-started/installation

## 3. Склонуй офіційний `arc-node` repo

```bash
git clone https://github.com/circlefin/arc-node.git
cd arc-node
git checkout v0.6.0
git submodule update --init --recursive
```

Чому саме так:

- `circlefin/arc-node` — офіційний repo
- у docs зараз вказана версія `v0.6.0` для Arc Testnet

## 4. Збери і встанови node binaries

Офіційний tutorial збирає 3 бінарники:

- `arc-node-execution`
- `arc-node-consensus`
- `arc-snapshots`

Команди:

```bash
cargo install --path crates/node
cargo install --path crates/malachite-app
cargo install --path crates/snapshots
```

Якщо хочеш ставити в `/usr/local/bin`, а не в `~/.cargo/bin`, використовуй `--root /usr/local`.

## 5. Перевір, що бінарники встановились

```bash
arc-snapshots --version
arc-node-execution --version
arc-node-consensus --version
```

Очікування:

- всі 3 команди мають повернути version string
- якщо ти на `v0.6.0`, логічно очікувати `0.6.0`

## 6. Створи директорії для даних

```bash
mkdir -p ~/.arc/execution ~/.arc/consensus
sudo install -d -o $USER /run/arc
```

Для чого це:

- `~/.arc/execution` — дані execution layer
- `~/.arc/consensus` — дані consensus layer
- `/run/arc` — IPC sockets між EL і CL

## 7. Завантаж snapshot-и

Офіційний шлях швидкого старту:

```bash
arc-snapshots download --chain=arc-testnet
```

Що важливо знати:

- snapshot download зараз великий
- docs попереджають про приблизно `60 GB` download і `120+ GB` після extraction
- процес може йти `1–2 години`
- під час extraction термінал може довго “мовчати” — це нормально

Перед запуском переконайся, що є:

- мінімум `150 GB` вільного місця
- нормальний інтернет
- запас CPU / disk I/O

## 8. Запусти Execution Layer

Офіційний tutorial для IPC mode використовує локальний RPC і локальні metrics:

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

Що тут важливо:

- `8545` — локальний JSON-RPC
- `9001` — EL Prometheus metrics
- `--enable-arc-rpc` — Arc-specific RPC methods
- `--rpc.forwarder` — рекомендований у docs

## 9. Ініціалізуй Consensus Layer

Це one-time setup для P2P identity ключа:

```bash
arc-node-consensus init --home ~/.arc/consensus
```

## 10. Запусти Consensus Layer

Запускай в окремому терміналі після EL:

```bash
arc-node-consensus start \
  --home ~/.arc/consensus \
  --eth-socket /run/arc/reth.ipc \
  --execution-socket /run/arc/auth.ipc \
  --rpc.addr 127.0.0.1:31000 \
  --follow \
  --follow.endpoint https://rpc.drpc.testnet.arc.network,wss=rpc.drpc.testnet.arc.network \
  --follow.endpoint https://rpc.quicknode.testnet.arc.network,wss=rpc.quicknode.testnet.arc.network \
  --follow.endpoint https://rpc.blockdaemon.testnet.arc.network,wss=rpc.blockdaemon.testnet.arc.network \
  --metrics 127.0.0.1:29000
```

Що тут важливо:

- `31000` — локальний CL RPC
- `29000` — CL Prometheus metrics
- вказано кілька relay endpoint-ів для redundancy
- CL треба запускати тільки після EL

## 11. Перевір, що нода реально синкається

Офіційний шлях:

```bash
cast block-number --rpc-url http://localhost:8545
```

Запусти команду кілька разів з інтервалом у кілька секунд.

Ознака здорової ноди:

- block number поступово зростає

Ще одна корисна перевірка:

```bash
cast block --rpc-url http://localhost:8545
```

## 12. Перевір metrics endpoints

Якщо ти запустив EL і CL з `--metrics`, перевір:

```bash
curl -s http://localhost:9001/metrics | head -5
curl -s http://localhost:29000/metrics | head -5
```

Нормальна поведінка:

- повертається Prometheus text format
- якщо connection refused або пусто, значить або process не піднявся, або `--metrics` не увімкнено

## 13. Якщо все працює, переведи ноду в systemd

Офіційний наступний крок:

- https://docs.arc.network/arc/tutorials/deploy-node-as-service

Чому це треба:

- автозапуск після reboot
- restart on failure
- нормальна робота для production-ish режиму

## 14. Після цього підключай наш моніторинг

Коли нода вже реально синкається, наш monitor треба направити на **локальні** endpoints, а не на public RPC.

Стартовий конфіг для нашого health monitor:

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

Це вже стикується з тим, що ми раніше зробили в репозиторії:

- health monitor CLI
- Prometheus alert rules
- Grafana dashboard

## 15. Коли потрібен RPC mode

RPC mode потрібен тільки якщо EL і CL живуть на різних хостах.

Тоді за docs:

- треба JWT secret
- EL використовує `8551` для Engine API
- цей порт не можна відкривати в публічний інтернет

Я б не рекомендував починати з цього режиму, якщо твоя задача зараз просто підняти першу робочу Arc-ноду.

## 16. Коли вмикати backpressure

У docs є окреме застереження:

- при startup або довгому sync можуть бути memory spikes
- якщо бачиш ріст пам’яті, можна вмикати backpressure

Для цього:

- в EL HTTP API додається namespace `reth`
- в CL додаються execution persistence backpressure flags

Я б вмикав це не “завчасно”, а якщо реально побачиш проблему з пам’яттю.

## 17. Швидкий checklist

- сервер відповідає minimum requirements
- Rust встановлено
- Foundry або хоча б `cast` доступний
- `arc-node` склонувався і зафіксований на `v0.6.0`
- всі 3 бінарники зібрались
- snapshot download завершився
- EL стартує
- CL стартує
- `cast block-number` показує ріст block height
- `9001/metrics` і `29000/metrics` відкриваються локально
- після цього можна підключати наш monitor

## Джерела

- [Running a node](https://docs.arc.network/arc/concepts/running-a-node)
- [Node requirements](https://docs.arc.network/arc/references/node-requirements)
- [Run an Arc node](https://docs.arc.network/arc/tutorials/run-an-arc-node)
- [Deploying a node as a service](https://docs.arc.network/arc/tutorials/deploy-node-as-service)
- [Monitoring a node](https://docs.arc.network/arc/tutorials/monitor-a-node)
- [Connect to Arc](https://docs.arc.network/arc/references/connect-to-arc)

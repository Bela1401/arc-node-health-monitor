# Public Arc node checker: remote public mode

Цей web UI дозволяє будь-якому Arc-оператору зайти на публічний сайт, ввести **public IP** або **hostname** своєї ноди й отримати віддалену перевірку стану ноди.

## Що саме перевіряє public checker

За замовчуванням checker будує такі endpoint-и:

- `http://TARGET:8545`
- `http://TARGET:9001/metrics`
- `http://TARGET:29000/metrics`

Далі він:

- виконує JSON-RPC запити `eth_blockNumber`, `eth_chainId` і `web3_clientVersion`
- міряє latency
- перевіряє, чи росте block height
- перевіряє, чи metrics endpoint-и доступні з інтернету
- перевіряє TCP-доступність портів `8545`, `9001` і `29000`

## Що checker показує в UI

- overall health
- RPC reachability
- block height
- chain ID
- client version
- execution metrics reachability
- consensus metrics reachability
- public port status
- diagnostics з probable cause і suggested fix

## Важливе обмеження

Public checker бачить **лише публічно доступні endpoint-и**.

Якщо оператор тримає:

- RPC на `127.0.0.1:8545`
- execution metrics на `127.0.0.1:9001`
- consensus metrics на `127.0.0.1:29000`

то public checker покаже їх як `unreachable`, навіть якщо локально нода працює нормально.

## Що не робить checker

Public checker **не**:

- мапить введений public IP назад у `localhost`
- не вимагає встановлення checker-а на машину оператора
- не вимагає відкривати `8551`

`8551` — Engine API. Його не можна відкривати у публічний інтернет.

## Як запустити checker локально

```bash
python -m pip install -e .
arc-health-web --host 127.0.0.1 --port 8080
```

Потім відкрити:

- `http://127.0.0.1:8080`

## Що треба іншим операторам, щоб їхня нода перевірялась

Щоб shared public site міг побачити чужу Arc-ноду, оператор повинен експонувати:

- RPC: `8545`
- execution metrics: `9001`
- consensus metrics: `29000`

Якщо metrics не потрібні публічно, можна відкрити лише `8545`, але тоді checker покаже тільки RPC-based health, а metrics-блоки будуть `unreachable`.

## Security note

Відкривати public RPC і metrics варто тільки якщо оператор розуміє наслідки:

- бажано ставити rate limits
- бажано ставити firewall allowlists
- бажано тримати лише read-only namespaces
- `8551` не відкривати ніколи

## Деплой у production

Рекомендована схема:

- `arc-health-web` слухає `127.0.0.1:8080`
- зверху стоїть `nginx`
- домен і TLS живуть на proxy layer

Готові файли:

- [deploy/systemd/arc-health-web.service](../deploy/systemd/arc-health-web.service)
- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)

## Домен і TLS

Окремий гайд:

- [domain-deploy.uk.md](./domain-deploy.uk.md)

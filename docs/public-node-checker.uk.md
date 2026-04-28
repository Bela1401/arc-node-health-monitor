# Public Arc node checker: shared site і self-host mode

Цей web UI дозволяє перевіряти Arc node через браузер. Тепер у нього є два основні режими.

## 1. Recommended shared mode: HTTPS RPC URL

Найкращий режим для інших операторів:

- оператор **не встановлює** наш checker у себе
- оператор **не відкриває `8551`**
- оператор може **не відкривати metrics взагалі**
- оператор дає лише безпечний endpoint на кшталт:

```text
https://node.example.com/arc-rpc
```

У формі checker-а це тепер рекомендоване поле:

- `Public HTTPS RPC URL (recommended)`

У цьому режимі сайт покаже:

- RPC reachability
- RPC latency
- latest block
- chain progression
- chain ID check
- client version
- peer count
- sync distance / syncing state

## 2. Legacy / advanced mode: host + ports

Старий режим теж лишається:

- вводиш public IP або hostname
- checker сам підставляє порти

Типовий набір:

- RPC `8545`
- EL metrics `9001`
- CL metrics `29000`

Це зручно лише тоді, коли оператор свідомо експонує сирі порти або public metrics.

## 3. Self-host mode

Якщо checker і Arc node крутяться на одній машині, можна не відкривати порти назовні взагалі.

Тоді `arc-health-web` працює через:

- `--self-target-alias`
- `--self-rpc-url`
- `--self-execution-metrics-url`
- `--self-consensus-metrics-url`

І відображає локальну ноду через `127.0.0.1`.

## Що бачить shared site

Shared site працює server-side. Це означає:

- браузер користувача не ходить прямо в RPC
- checker сервер сам робить probe
- якщо endpoint не доступний із сервера checker-а, сайт його не побачить

## Що checker не вимагає

Для рекомендованого shared mode checker **не вимагає**:

- `8551`
- public `9001`
- public `29000`
- self-host інсталяції checker-а на машині оператора

## Що site очікує як input

### Recommended

```text
https://node.example.com/arc-rpc
```

### Legacy

```text
203.0.113.24
```

або

```text
node.example.com
```

## Security model

Public checker за замовчуванням:

- блокує private IP ranges
- блокує loopback
- блокує reserved ranges

Це зроблено, щоб зменшити SSRF-ризики на shared public deployment.

## Локальний запуск

```bash
python -m pip install -e .
arc-health-web --host 127.0.0.1 --port 8080
```

Потім відкриваєш:

- `http://127.0.0.1:8080`

## Production-ish запуск

Рекомендована схема:

- `arc-health-web` слухає `127.0.0.1:8080`
- зовні стоїть `nginx`
- домен і TLS живуть на proxy layer

Готові файли:

- [deploy/systemd/arc-health-web.service](../deploy/systemd/arc-health-web.service)
- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)

## Документація для інших операторів

Якщо ти хочеш, щоб shared site міг перевіряти **чужу** Arc-ноду без встановлення checker-а на ній, дивись окремий гайд:

- [public-node-exposure.uk.md](./public-node-exposure.uk.md)

Там описана рекомендована схема через безпечний HTTPS RPC proxy.

## Домен і TLS для самого checker-а

Окремий гайд:

- [domain-deploy.uk.md](./domain-deploy.uk.md)

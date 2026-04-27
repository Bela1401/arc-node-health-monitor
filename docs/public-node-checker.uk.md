# Публічний Arc node checker за IP або hostname

Цей web UI дозволяє перевіряти стан Arc node через браузер, вводячи:

- public IP
- або public hostname

Серверна частина checker-а використовує той самий monitor logic, що і CLI.

За замовчуванням UI підставляє стандартні Arc-порти:

- RPC: `8545`
- EL metrics: `9001`
- CL metrics: `29000`

Якщо metrics endpoint не експонується назовні, поле відповідного порту можна просто очистити: тоді checker позначить цю перевірку як `Not configured`, а не буде примусово пробувати дефолтний порт.

## Що він реально перевіряє

- RPC reachability
- RPC latency
- latest observed block
- execution metrics reachability
- consensus metrics reachability
- best-effort execution service state
- best-effort consensus service state

## Для чужих нод

Якщо checker використовується як shared public site для інших операторів, то їхня нода повинна реально експонувати хоча б public RPC endpoint. Інакше сайт просто не зможе отримати block number, latency і progression.

Окремий гайд для цього:

- [public-node-exposure.uk.md](./public-node-exposure.uk.md)

## Важливе security rule

Публічна версія checker-а **за замовчуванням блокує**:

- private IP ranges
- loopback
- link-local
- reserved ranges

Це зроблено, щоб зменшити SSRF-ризик. Якщо ти піднімаєш checker тільки для себе у private environment, можна явно увімкнути `--allow-private-targets`.

## Обмеження

- checker працює тільки для node endpoints, які справді reachable з сервера, де крутиться web app
- якщо користувач не експонує metrics ports, він може залишити ці поля пустими
- перша перевірка може не мати meaningful `block_delta`, бо немає попереднього стану для цього target

## Локальний запуск

У repo:

```bash
python -m pip install -e .
arc-health-web --host 127.0.0.1 --port 8080
```

Потім відкриваєш:

- `http://127.0.0.1:8080`

## Production-ish запуск

Рекомендований спосіб:

- web app слухає тільки `127.0.0.1:8080`
- зверху стоїть reverse proxy
- публічний домен дивиться тільки в proxy

## systemd шаблон

У repo вже є шаблон:

- [deploy/systemd/arc-health-web.service](../deploy/systemd/arc-health-web.service)

Приклад встановлення:

```bash
cp deploy/systemd/arc-health-web.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now arc-health-web
systemctl status arc-health-web --no-pager
```

## Reverse proxy

Найбезпечніша схема:

- `arc-health-web` на `127.0.0.1:8080`
- Nginx або Caddy назовні
- rate limiting і TLS на proxy layer

## Self-host mode для цієї ж машини

Якщо сайт і Arc node крутяться на одному сервері, не обов'язково відкривати `8545`, `9001` і `29000` у публічний інтернет лише для того, щоб сайт показував стан цієї ж ноди.

У `arc-health-web` є safe option: ти можеш сказати, що конкретний public IP або hostname треба перевіряти через локальні endpoints на цій самій машині.

Приклад:

```bash
python -m arc_health.web \
  --host 127.0.0.1 \
  --port 8080 \
  --state-dir /var/lib/arc-health/web-state \
  --self-target-alias 62.238.0.104 \
  --self-rpc-url http://127.0.0.1:8545 \
  --self-execution-metrics-url http://127.0.0.1:9001/metrics \
  --self-consensus-metrics-url http://127.0.0.1:29000/metrics
```

Тоді, якщо користувач вводить `62.238.0.104`, сайт покаже реальний стан локальної ноди без публічного відкриття RPC і metrics-портів.

Готовий Nginx starter-шаблон уже додано в repo:

- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)

Окремий гайд для перенесення сайту на домен і TLS:

- [domain-deploy.uk.md](./domain-deploy.uk.md)

## Що я рекомендую для публічного деплою

1. не вмикати `--allow-private-targets`
2. тримати basic rate limiting на app level
3. тримати stronger rate limiting на reverse proxy
4. логувати тільки high-level request metadata, не робити noisy raw dumps
5. не давати користувачам довільні URL або paths, тільки host/IP і ports

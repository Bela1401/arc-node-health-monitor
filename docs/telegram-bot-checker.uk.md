# Telegram bot checker для Arc node

Цей бот дозволяє перевіряти Arc node прямо в Telegram, без відкриття Grafana чи CLI.

Користувач може:

- надіслати IP або hostname одним повідомленням
- або використати команду `/check`
- отримати короткий health summary по RPC, EL metrics, CL metrics і block progression

## Що вміє бот

- працює через офіційний Telegram Bot API long polling (`getUpdates`)
- використовує той самий monitor logic, що і CLI та public web checker
- за замовчуванням блокує private, loopback і reserved IP ranges
- підтримує rate limiting на рівні чату
- може бути обмежений лише певними `chat_id`

## Як користувач ним користується

Найпростіші варіанти:

```text
/check 203.0.113.24
```

```text
/check node.example.com 8545 9001 29000
```

```text
/check 203.0.113.24 8545 - -
```

Також можна просто надіслати:

```text
203.0.113.24
```

У цьому випадку бот візьме дефолтні Arc-порти:

- RPC `8545`
- EL metrics `9001`
- CL metrics `29000`

Якщо metrics endpoint не публічний, використовуй `-` замість порту.

## Що потрібно для self-host запуску

- repo з цим проєктом на сервері
- Python virtualenv з `python -m pip install -e .`
- Telegram bot token

## 1. Створи окрему директорію для token file

```bash
mkdir -p /etc/arc-health-bot
chmod 700 /etc/arc-health-bot
printf '%s' '<YOUR_TELEGRAM_BOT_TOKEN>' > /etc/arc-health-bot/telegram-bot-token
chmod 600 /etc/arc-health-bot/telegram-bot-token
```

## 2. Переконайся, що webhook не блокує polling

Official Telegram docs для Bot API кажуть, що `getUpdates` і `webhook` взаємовиключні.

Джерело:

- [Telegram Bot API](https://core.telegram.org/bots/api)

У service-шаблоні вже закладено `--clear-webhook-on-start`, тому бот сам прибере існуючий webhook при старті.

## 3. Ручний запуск

З repo:

```bash
cd /opt/arc
. .venv/bin/activate

python -m arc_health.telegram_bot \
  --bot-token-file /etc/arc-health-bot/telegram-bot-token \
  --state-dir /var/lib/arc-health/telegram-bot \
  --clear-webhook-on-start
```

Після запуску напиши боту:

```text
/start
```

Потім:

```text
/check 203.0.113.24
```

## 4. systemd запуск

У repo вже є готовий unit:

- [deploy/systemd/arc-health-telegram-bot.service](../deploy/systemd/arc-health-telegram-bot.service)

Встановлення:

```bash
mkdir -p /var/lib/arc-health/telegram-bot
cp /opt/arc/deploy/systemd/arc-health-telegram-bot.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now arc-health-telegram-bot
systemctl status arc-health-telegram-bot --no-pager
```

## 5. Корисні флаги

- `--allow-private-targets`
  - вмикай тільки якщо бот працює для внутрішнього середовища
- `--allowed-chat-id`
  - обмежує бота конкретними чатами
- `--clear-webhook-on-start`
  - автоматично перемикає бота з webhook mode на polling mode
- `--rate-limit-requests`
  - ліміт перевірок на чат
- `--poll-timeout-seconds`
  - Telegram long-poll timeout

## 6. Приклад більш закритого запуску

Якщо хочеш, щоб бот відповідав тільки тобі:

```bash
python -m arc_health.telegram_bot \
  --bot-token-file /etc/arc-health-bot/telegram-bot-token \
  --state-dir /var/lib/arc-health/telegram-bot \
  --clear-webhook-on-start \
  --allowed-chat-id 834622206
```

## Практичні поради

- для публічного бота не вмикай `--allow-private-targets`
- якщо бот публічний, краще обмежити його хоча б по `allowed_chat_id` або поставити окремий token під окремий деплой
- якщо токен коли-небудь засвітився в чаті, логах або скріншоті, перевипусти його через `@BotFather`

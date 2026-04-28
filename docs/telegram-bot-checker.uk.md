# Telegram bot checker для Arc node

Цей бот дозволяє перевіряти Arc node прямо в Telegram.

Тепер він підтримує два формати запиту:

## 1. Recommended shared mode: HTTPS RPC URL

Найкращий варіант для інших операторів:

```text
/check https://node.example.com/arc-rpc
```

У цьому режимі оператор:

- не ставить наш checker у себе
- не відкриває `8551`
- не зобов'язаний відкривати metrics

Бот перевірить:

- RPC reachability
- latency
- latest block
- progression
- chain ID
- client version
- peer count
- syncing / sync distance

## 2. Legacy mode: host + ports

Старий формат теж підтримується:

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

## Optional direct metrics URLs

Якщо оператор ще й свідомо проксирує metrics по HTTPS, бот підтримує і такий формат:

```text
/check https://node.example.com/arc-rpc https://node.example.com/arc-el-metrics https://node.example.com/arc-cl-metrics
```

А якщо metrics не доступні:

```text
/check https://node.example.com/arc-rpc - -
```

## Що вміє бот

- працює через офіційний Telegram Bot API long polling (`getUpdates`)
- використовує той самий monitor logic, що й CLI та web checker
- за замовчуванням блокує private, loopback і reserved IP ranges
- підтримує rate limiting на рівні чату
- може бути обмежений лише певними `chat_id`

## Що потрібно для self-host запуску

- repo з цим проєктом на сервері
- Python virtualenv з `python -m pip install -e .`
- Telegram bot token

## 1. Створи директорію для token file

```bash
mkdir -p /etc/arc-health-bot
chmod 700 /etc/arc-health-bot
printf '%s' '<YOUR_TELEGRAM_BOT_TOKEN>' > /etc/arc-health-bot/telegram-bot-token
chmod 600 /etc/arc-health-bot/telegram-bot-token
```

## 2. Manual run

```bash
cd /opt/arc
. .venv/bin/activate

python -m arc_health.telegram_bot \
  --bot-token-file /etc/arc-health-bot/telegram-bot-token \
  --state-dir /var/lib/arc-health/telegram-bot \
  --clear-webhook-on-start
```

Після запуску:

```text
/start
```

Потім:

```text
/check https://node.example.com/arc-rpc
```

## 3. systemd запуск

Готовий unit:

- [deploy/systemd/arc-health-telegram-bot.service](../deploy/systemd/arc-health-telegram-bot.service)

Встановлення:

```bash
mkdir -p /var/lib/arc-health/telegram-bot
cp /opt/arc/deploy/systemd/arc-health-telegram-bot.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now arc-health-telegram-bot
systemctl status arc-health-telegram-bot --no-pager
```

## Корисні флаги

- `--allow-private-targets`
  - вмикай тільки для внутрішніх середовищ
- `--allowed-chat-id`
  - обмежує бота конкретними чатами
- `--clear-webhook-on-start`
  - автоматично переводить бота в polling mode
- `--rate-limit-requests`
  - ліміт перевірок на чат

## Практична порада для shared bot mode

Якщо бот публічний і має перевіряти чужі ноди, найкраща схема така:

1. оператор дає лише safe HTTPS RPC URL
2. `8551` лишається закритим
3. metrics не є обов'язковими
4. бот працює як швидкий RPC-only health checker

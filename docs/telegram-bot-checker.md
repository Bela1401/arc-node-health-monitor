# Telegram Checker Bot

The Telegram checker bot lets users send an Arc node target and receive a compact health summary in Telegram.

It uses the same monitor logic as the CLI and public web checker.

## Supported Input

Public IP:

```text
/check 203.0.113.24
```

Hostname:

```text
/check node.example.com
```

Plain message:

```text
203.0.113.24
```

The bot checks the default public Arc endpoints:

```text
http://TARGET:8545
http://TARGET:9001/metrics
http://TARGET:29000/metrics
```

## What The Bot Reports

- overall status
- RPC reachability
- RPC latency
- latest block
- chain ID
- client version
- metrics reachability
- public port status
- short diagnostic notes

## Safety Defaults

By default, the bot blocks:

- private IP ranges
- loopback targets
- link-local targets
- reserved ranges

This keeps a public bot safer from SSRF-style abuse.

## Requirements

- repository installed on a server
- Python virtualenv
- Telegram bot token
- writable state directory

## 1. Store Bot Token

```bash
mkdir -p /etc/arc-health-bot
chmod 700 /etc/arc-health-bot
printf '%s' '<YOUR_TELEGRAM_BOT_TOKEN>' > /etc/arc-health-bot/telegram-bot-token
chmod 600 /etc/arc-health-bot/telegram-bot-token
```

## 2. Manual Run

```bash
cd /opt/arc
. .venv/bin/activate

python -m arc_health.telegram_bot \
  --bot-token-file /etc/arc-health-bot/telegram-bot-token \
  --state-dir /var/lib/arc-health/telegram-bot \
  --clear-webhook-on-start
```

In Telegram:

```text
/start
/check 203.0.113.24
```

## 3. systemd

Starter unit:

- [deploy/systemd/arc-health-telegram-bot.service](../deploy/systemd/arc-health-telegram-bot.service)

Install:

```bash
mkdir -p /var/lib/arc-health/telegram-bot
cp /opt/arc/deploy/systemd/arc-health-telegram-bot.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now arc-health-telegram-bot
systemctl status arc-health-telegram-bot --no-pager
```

Logs:

```bash
journalctl -u arc-health-telegram-bot -n 100 --no-pager
```

## Useful Flags

- `--allow-private-targets`
  Allows private targets. Use only in trusted internal environments.

- `--allowed-chat-id`
  Restricts the bot to specific Telegram chats.

- `--clear-webhook-on-start`
  Switches the bot to polling mode by clearing any existing webhook.

- `--rate-limit-requests`
  Limits checks per chat.

## Public Bot Recommendation

For a public bot:

1. Keep private-target blocking enabled.
2. Add rate limits.
3. Consider `--allowed-chat-id` if the bot is intended for a private group.
4. Never require operators to expose `8551`.
5. Explain that public checks only see public endpoints.

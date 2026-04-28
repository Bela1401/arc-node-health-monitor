# Telegram Alerting For Arc Node Monitor

This guide adds Telegram notifications on top of the Prometheus alert rules shipped with this repository.

## Prerequisites

- `arc_health` exports derived metrics
- Node Exporter reads the textfile collector directory
- Prometheus scrapes Node Exporter
- alert rules from [observability/prometheus/arc-health-alerts.yml](../observability/prometheus/arc-health-alerts.yml) are loaded
- Alertmanager is installed or will be installed

## Alertmanager Telegram Fields

Alertmanager supports `telegram_configs` with fields such as:

- `bot_token` or `bot_token_file`
- `chat_id`
- `message_thread_id`
- `parse_mode`

Older distro-packaged Alertmanager builds, such as `0.26`, may not support every newer config field. If validation fails for `chat_id_file`, set `chat_id` directly in YAML and keep only the bot token in a file.

## 1. Create A Telegram Bot

Use `@BotFather`:

1. Create a new bot.
2. Save the bot token.
3. Add the bot to your private chat, group, or topic.

## 2. Get Chat ID

Send any message to the bot or group, then run:

```bash
curl -s "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates"
```

Find `chat.id` in the response.

## 3. Store Secrets

```bash
mkdir -p /etc/alertmanager/secrets
chmod 700 /etc/alertmanager/secrets

printf '%s' '<YOUR_BOT_TOKEN>' > /etc/alertmanager/secrets/telegram-bot-token
printf '%s' '<YOUR_CHAT_ID>' > /etc/alertmanager/secrets/telegram-chat-id

chmod 600 /etc/alertmanager/secrets/telegram-bot-token
chmod 600 /etc/alertmanager/secrets/telegram-chat-id
```

## 4. Configure Alertmanager

Starter file:

- [observability/alertmanager/alertmanager.telegram.example.yml](../observability/alertmanager/alertmanager.telegram.example.yml)

Copy:

```bash
mkdir -p /etc/alertmanager
cp /opt/arc/observability/alertmanager/alertmanager.telegram.example.yml /etc/alertmanager/alertmanager.yml
```

Replace the example chat ID:

```bash
CHAT_ID="$(cat /etc/alertmanager/secrets/telegram-chat-id)"
sed -i "s/chat_id: 123456789/chat_id: ${CHAT_ID}/g" /etc/alertmanager/alertmanager.yml
```

Validate:

```bash
amtool check-config /etc/alertmanager/alertmanager.yml
```

## 5. Install And Start Alertmanager

Ubuntu/Debian package example:

```bash
apt update
apt install -y prometheus-alertmanager
systemctl enable --now prometheus-alertmanager
systemctl status prometheus-alertmanager --no-pager
```

If the service name differs:

```bash
systemctl list-unit-files | grep alertmanager
```

If Alertmanager fails with a gossip mesh advertise address error on a single-node setup, set an empty cluster listen address in the distro defaults file if supported:

```bash
grep -n 'cluster.listen-address' /etc/default/prometheus-alertmanager
```

Example:

```bash
ARGS="--cluster.listen-address="
```

Then restart:

```bash
systemctl restart prometheus-alertmanager
```

## 6. Point Prometheus To Alertmanager

Add to `/etc/prometheus/prometheus.yml`:

```yaml
alerting:
  alertmanagers:
    - static_configs:
        - targets:
            - 127.0.0.1:9093
```

Validate and restart:

```bash
promtool check config /etc/prometheus/prometheus.yml
systemctl restart prometheus
```

Confirm:

```bash
curl -s http://127.0.0.1:9090/api/v1/alertmanagers
curl -s http://127.0.0.1:9093/-/healthy
```

## 7. Test Delivery

Safe test options:

- temporarily add a manual always-firing test rule
- temporarily stop `arc-health.timer`
- temporarily point a configured endpoint to an unreachable address

After testing, remove the test rule or restore the production config.

Useful checks:

```bash
curl -s http://127.0.0.1:9090/api/v1/alerts
curl -s http://127.0.0.1:9093/api/v2/alerts
journalctl -u prometheus-alertmanager -n 100 --no-pager
```

## Practical Tips

- Use `bot_token_file` instead of hardcoding the bot token in YAML.
- For Alertmanager `0.26`, prefer direct `chat_id` in YAML.
- Group alerts by `alertname`, `node_name`, and `network` to reduce spam.
- Use a separate Telegram topic or group for critical alerts if needed.
- If sending to a Telegram topic, configure `message_thread_id`.

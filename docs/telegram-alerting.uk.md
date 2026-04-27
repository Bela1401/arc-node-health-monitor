# Telegram alerting для Arc node monitor

Цей гайд додає над існуючими Prometheus alert rules доставку в Telegram через Alertmanager.

## Що вже має бути готово

- `arc_health` уже пише derived metrics
- `node_exporter` already читає textfile collector
- `Prometheus` already бачить `arc_*` метрики
- alert rules з [observability/prometheus/arc-health-alerts.yml](../observability/prometheus/arc-health-alerts.yml) already підключені

## Джерело конфіг-полів

Telegram receiver поля беруться з офіційної документації Alertmanager:

- [Alertmanager configuration](https://prometheus.io/docs/alerting/latest/configuration/)
- [Alertmanager 0.26 configuration](https://prometheus.io/docs/alerting/0.26/configuration/)

У latest docs зараз документовані:

- `telegram_configs`
- `bot_token` / `bot_token_file`
- `chat_id` / `chat_id_file`
- `message_thread_id`
- `parse_mode`

Але для пакетного `Alertmanager 0.26`, який часто приходить з Ubuntu/Debian, офіційна версійна документація показує `chat_id`, але не `chat_id_file`.

Практичний висновок:

- `bot_token_file` можна лишати
- `chat_id` для `0.26` краще задавати прямо в YAML
- `chat_id_file` варто використовувати лише якщо ти точно знаєш, що твоя версія Alertmanager його підтримує

## 1. Створи Telegram бота

Через `@BotFather`:

1. створи нового бота
2. збережи `bot token`

## 2. Отримай chat ID

Найпростіший шлях:

1. додай бота в приватний чат або групу
2. надішли туди будь-яке повідомлення
3. виклич `getUpdates` для бота

Приклад:

```bash
curl -s "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates"
```

У відповіді шукай `chat.id`.

## 3. Збережи secrets у файли

```bash
mkdir -p /etc/alertmanager/secrets
chmod 700 /etc/alertmanager/secrets

printf '%s' '<YOUR_BOT_TOKEN>' > /etc/alertmanager/secrets/telegram-bot-token
printf '%s' '<YOUR_CHAT_ID>' > /etc/alertmanager/secrets/telegram-chat-id

chmod 600 /etc/alertmanager/secrets/telegram-bot-token
chmod 600 /etc/alertmanager/secrets/telegram-chat-id
```

## 4. Підготуй Alertmanager config

В репозиторії вже є готовий starter file:

- [observability/alertmanager/alertmanager.telegram.example.yml](../observability/alertmanager/alertmanager.telegram.example.yml)

Скопіюй його як робочий конфіг:

```bash
mkdir -p /etc/alertmanager
cp /opt/arc/observability/alertmanager/alertmanager.telegram.example.yml /etc/alertmanager/alertmanager.yml
```

Після копіювання підстав свій реальний `chat_id` у YAML замість тестового `123456789`.

Наприклад:

```bash
CHAT_ID="$(cat /etc/alertmanager/secrets/telegram-chat-id)"
sed -i "s/chat_id: 123456789/chat_id: ${CHAT_ID}/g" /etc/alertmanager/alertmanager.yml
```

## 5. Встанови й запусти Alertmanager

Якщо використовуєш distro package:

```bash
apt update
apt install -y prometheus-alertmanager
systemctl enable --now prometheus-alertmanager
systemctl status prometheus-alertmanager --no-pager
```

Назва systemd unit може відрізнятися залежно від дистрибутива. Перевір:

```bash
systemctl list-unit-files | grep alertmanager
```

## 6. Направ Prometheus у Alertmanager

Додай у `/etc/prometheus/prometheus.yml`:

```yaml
alerting:
  alertmanagers:
    - static_configs:
        - targets:
            - 127.0.0.1:9093
```

Потім перевір конфіг і перезапусти Prometheus:

```bash
promtool check config /etc/prometheus/prometheus.yml
systemctl restart prometheus
```

## 7. Перевір робочий ланцюжок

Переконайся, що:

- Prometheus бачить rules
- Alertmanager працює
- Prometheus відправляє alerts у Alertmanager

Корисні перевірки:

```bash
curl -s http://127.0.0.1:9090/api/v1/alerts
curl -s http://127.0.0.1:9093/-/healthy
curl -s http://127.0.0.1:9093/api/v2/status
```

## 8. Як тестувати Telegram notifications

Найпростіші способи:

1. тимчасово зупинити `arc-health.timer` або `arc-health.service`
2. або тимчасово зробити unreachable один з monitored endpoints
3. або тимчасово зменшити threshold в одному alert rule для test run

Після тесту обов'язково поверни production thresholds назад.

## Практичні поради

- `bot_token_file` безпечніший за хардкод у YAML
- для `Alertmanager 0.26` поле `chat_id` краще задавати напряму в config
- grouping по `alertname`, `node_name`, `network` зменшує spam
- для critical alerts краще мати окремий Telegram topic або групу
- якщо ти шлеш у Telegram group topic, можна додати `message_thread_id`

## Що ще можна покращити потім

1. Додати окремий receiver для `critical` vs `warning`
2. Додати Alertmanager silences workflow
3. Винести Telegram message templates в окремий template file

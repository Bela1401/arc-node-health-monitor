# Arc Node Health Monitor: продове налаштування

Цей гайд показує, як запустити монітор як регулярну перевірку для Arc node operator stack:

- локальний Arc RPC
- опційні EL/CL metrics endpoints
- Prometheus через `node_exporter` textfile collector
- Grafana dashboard
- alert rules

## Для кого цей гайд

Для операторів Arc-вузлів, які хочуть:

- мати простий health monitor без важкого окремого exporter-сервісу
- швидко зібрати базову observability-схему
- отримувати зрозумілі алерти по доступності RPC, metrics та block progression

## Що вважається підтвердженим

На момент перевірки офіційна документація Arc підтверджує:

- Arc Testnet chain ID: `5042002`
- public RPC: `https://rpc.testnet.arc.network`
- Arc має окремі execution і consensus layer
- Arc використовує USDC як gas token

Посилання:

- [Connect to Arc](https://docs.arc.network/arc/references/connect-to-arc)
- [Arc Chain](https://docs.arc.network/arc-chain)
- [Running a Node](https://docs.arc.network/arc/concepts/running-a-node)
- [System Overview](https://docs.arc.network/arc/concepts/system-overview)

## Важливе застереження

У цьому репозиторії локальні URL на кшталт `http://127.0.0.1:8545` і будь-які локальні порти metrics endpoint-ів є **шаблонними прикладами**. Їх треба замінити на фактичні bind address / ports вашого вузла.

## Рекомендована схема

1. Монітор запускається раз на 30-60 секунд.
2. На кожному запуску він перевіряє RPC, metrics endpoints і block progression.
3. Він пише `.prom` файл у директорію `node_exporter` textfile collector.
4. Prometheus scrape-ить `node_exporter`.
5. Grafana читає Prometheus.
6. Alertmanager або Prometheus rules обробляють алерти.

## Крок 1. Встановлення проєкту

Приклад для Linux-хоста:

```bash
sudo mkdir -p /opt/arc-node-health
sudo cp -r . /opt/arc-node-health
cd /opt/arc-node-health
python3 -m pip install -e .
```

Якщо хочеш ставити в окреме віртуальне середовище:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
```

## Крок 2. Підготуй production config

Візьми за основу [examples/arc-node-health.production.example.json](../examples/arc-node-health.production.example.json).

Рекомендований стартовий варіант:

```json
{
  "node_name": "arc-node-prod-1",
  "network": "arc-testnet",
  "rpc_url": "http://127.0.0.1:8545",
  "expected_chain_id": 5042002,
  "execution_metrics_url": null,
  "consensus_metrics_url": null,
  "timeout_seconds": 5,
  "stall_threshold_seconds": 180,
  "high_latency_ms": 1500,
  "state_file": "/var/lib/arc-health/state.json",
  "metrics_output": "/var/lib/node_exporter/textfile_collector/arc-node-health.prom",
  "log_checks": [
    {
      "name": "execution_errors",
      "path": "/var/log/arc/execution.log",
      "pattern": "error|panic|failed",
      "tail_lines": 3000,
      "ignore_case": true
    },
    {
      "name": "consensus_errors",
      "path": "/var/log/arc/consensus.log",
      "pattern": "error|panic|failed",
      "tail_lines": 3000,
      "ignore_case": true
    }
  ]
}
```

Що тут треба перевірити і підставити під себе:

- `rpc_url`: ваш локальний RPC endpoint
- `execution_metrics_url`: увімкни, якщо EL реально віддає metrics
- `consensus_metrics_url`: увімкни, якщо CL реально віддає metrics
- `state_file`: директорія, куди сервіс має право писати
- `metrics_output`: директорія textfile collector вашого `node_exporter`
- `log_checks`: тільки якщо ці логи реально існують на вашому хості

## Крок 3. Створи потрібні директорії

```bash
sudo mkdir -p /etc/arc
sudo mkdir -p /var/lib/arc-health
sudo mkdir -p /var/lib/node_exporter/textfile_collector
sudo chown -R $USER:$USER /var/lib/arc-health
```

Поклади конфіг, наприклад, у `/etc/arc/arc-node-health.json`.

## Крок 4. Перевір ручний запуск

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format text
```

Корисний варіант для ручної перевірки всіх виходів:

```bash
python -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format json \
  --write-json /var/lib/arc-health/latest.json \
  --write-discord /var/lib/arc-health/latest-discord.md \
  --metrics-output /var/lib/node_exporter/textfile_collector/arc-node-health.prom
```

Очікуваний результат:

- у stdout є статус `healthy`, `warning`, `critical` або `unknown`
- з’явився `.prom` файл
- якщо RPC працює, видно `arc_block_number`

## Крок 5. Увімкни запуск через systemd

У репозиторії вже є шаблони:

- [deploy/systemd/arc-health.service](../deploy/systemd/arc-health.service)
- [deploy/systemd/arc-health.timer](../deploy/systemd/arc-health.timer)

Приклад встановлення:

```bash
sudo cp deploy/systemd/arc-health.service /etc/systemd/system/
sudo cp deploy/systemd/arc-health.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now arc-health.timer
```

Перевірка:

```bash
systemctl status arc-health.timer
systemctl list-timers | grep arc-health
```

## Крок 6. Підключи node_exporter textfile collector

На боці `node_exporter` має бути ввімкнено `--collector.textfile.directory=/var/lib/node_exporter/textfile_collector`.

Після цього Prometheus побачить метрики монітора через звичайний scrape `node_exporter`.

Важливий момент:

- Prometheus не scrape-ить CLI напряму
- він scrape-ить `node_exporter`
- `node_exporter` читає `.prom` файл, який записав CLI

## Крок 7. Підключи Prometheus

Переконайся, що Prometheus вже scrape-ить ваш `node_exporter`, наприклад:

```yaml
scrape_configs:
  - job_name: node
    static_configs:
      - targets:
          - 127.0.0.1:9100
```

Підключи alert rules:

```yaml
rule_files:
  - /etc/prometheus/rules/arc-health-alerts.yml
```

І скопіюй файл правил з репозиторію:

```bash
sudo mkdir -p /etc/prometheus/rules
sudo cp observability/prometheus/arc-health-alerts.yml /etc/prometheus/rules/
sudo systemctl reload prometheus
```

## Крок 8. Імпортуй Grafana dashboard

Використай файл [observability/grafana/arc-node-health-dashboard.json](../observability/grafana/arc-node-health-dashboard.json).

Шлях у Grafana:

1. `Dashboards`
2. `Import`
3. завантажити JSON
4. вибрати ваш Prometheus datasource
5. зберегти dashboard

## Що показує dashboard

Основні панелі:

- загальний статус вузла
- RPC reachability
- RPC latency
- latest observed block
- block progression
- execution metrics endpoint reachability
- consensus metrics endpoint reachability
- execution service state
- consensus service state
- recent failed checks count
- stalled chain indicator
- optional log-derived counters

## Які алерти вже готові

У [observability/prometheus/arc-health-alerts.yml](../observability/prometheus/arc-health-alerts.yml) вже є:

- `ArcExecutionServiceDown`
- `ArcConsensusServiceDown`
- `ArcRpcEndpointUnreachable`
- `ArcMetricsEndpointUnavailable`
- `ArcBlockHeightStalled`
- `ArcRepeatedHealthCheckFailures`
- `ArcRpcLatencyHigh`
- `ArcNodeStateUnknownTooLong`

## Як адаптувати під свою ноду

Якщо metrics endpoint-и відрізняються:

- просто підстав свої реальні URL
- якщо metrics не ввімкнені, залиш `null`
- dashboard і alerts все одно працюватимуть на derived metrics

Якщо хочеш більш чутливі або менш шумні алерти:

- підкрути `stall_threshold_seconds`
- підкрути `high_latency_ms`
- узгодь ці значення з Prometheus alert windows

## Швидкий production checklist

- конфіг створено і перевірено вручну
- `expected_chain_id` дорівнює `5042002` для Arc Testnet
- `.prom` файл пишеться в textfile collector directory
- `node_exporter` scrape-иться Prometheus
- alert rules підключені
- dashboard імпортований
- хоча б один ручний запуск показав валідний `arc_block_number`

## Що я б рекомендував далі

1. Додати окремий `latest.json` у `/var/lib/arc-health/` для локального дебагу.
2. Завести Alertmanager route для critical alert-ів окремо від warning.
3. Якщо EL/CL дають свої native metrics, додати другий рядок панелей у Grafana саме під ваш клієнт і версію.

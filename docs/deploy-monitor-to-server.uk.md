# Як перенести Arc health monitor на сервер з нодою

Цей гайд потрібен у ситуації, коли:

- код monitor-у лежить у тебе локально
- Arc node вже працює на Linux-сервері
- треба перенести repo на сервер і запустити monitor поруч із нодою

## Найкращий варіант для старту

Якщо repo ще не запушений у GitHub або інший Git remote, найпростіше використати `scp`.

Чому:

- швидко
- не треба налаштовувати remote repo
- достатньо для першого запуску

## Варіант 1. Через `scp` з локального комп'ютера на сервер

### На локальному комп'ютері

Якщо ти в Windows PowerShell, переходь у папку з проєктом:

```powershell
cd C:\Users\ADMIN\Desktop\arc
```

Створи папку на сервері:

```powershell
ssh root@YOUR_SERVER_IP "mkdir -p /opt/arc-node-health"
```

Скопіюй увесь проєкт:

```powershell
scp -r C:\Users\ADMIN\Desktop\arc\* root@YOUR_SERVER_IP:/opt/arc-node-health/
```

Якщо `scp` не любить шлях зі зірочкою у твоєму PowerShell, використай:

```powershell
scp -r C:\Users\ADMIN\Desktop\arc root@YOUR_SERVER_IP:/opt/
```

### На сервері

```bash
cd /opt/arc-node-health
python3 -m pip install -e .
python3 -m arc_health --help
```

Після цього monitor уже встановлений.

## Варіант 2. Через Git

Це кращий варіант на довшу дистанцію, якщо ти плануєш часто оновлювати monitor.

### На локальному комп'ютері

```powershell
cd C:\Users\ADMIN\Desktop\arc
git init
git add .
git commit -m "feat: add arc node health monitor"
```

Потім пушиш у свій remote repo.

### На сервері

```bash
cd /opt
git clone YOUR_REPO_URL arc-node-health
cd arc-node-health
python3 -m pip install -e .
python3 -m arc_health --help
```

Для оновлень потім достатньо:

```bash
cd /opt/arc-node-health
git pull
python3 -m pip install -e .
```

## Варіант 3. Через `rsync`

Це найзручніше для повторних синхронізацій, але не завжди є під рукою в Windows без додаткового оточення.

Приклад з Linux/macOS:

```bash
rsync -av --delete ./ root@YOUR_SERVER_IP:/opt/arc-node-health/
```

Потім на сервері:

```bash
cd /opt/arc-node-health
python3 -m pip install -e .
```

## Що робити після переносу

### 1. Створи директорії для monitor-у

```bash
mkdir -p /var/lib/arc-health
mkdir -p /var/lib/node_exporter/textfile_collector
mkdir -p /etc/arc
```

### 2. Створи конфіг

Файл:

```bash
/etc/arc/arc-node-health.json
```

Базовий вміст:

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

### 3. Прогани monitor вручну

```bash
cd /opt/arc-node-health
python3 -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format text
```

### 4. Якщо все добре, запускай повний варіант

```bash
python3 -m arc_health \
  --config /etc/arc/arc-node-health.json \
  --format json \
  --write-json /var/lib/arc-health/latest.json \
  --write-discord /var/lib/arc-health/latest-discord.md \
  --metrics-output /var/lib/node_exporter/textfile_collector/arc-node-health.prom
```

## Як зрозуміти, що все ок

- `python3 -m arc_health --help` працює
- monitor не падає з помилкою `No module named arc_health`
- у відповіді видно `RPC: ok`
- видно `block_number`
- з'явився файл `arc-node-health.prom`

## Що я рекомендую конкретно тобі зараз

1. Використати `scp`
2. Перенести repo в `/opt/arc-node-health`
3. На сервері виконати:

```bash
cd /opt/arc-node-health
python3 -m pip install -e .
python3 -m arc_health --help
```

4. Потім уже запускати monitor проти локальної Arc ноди

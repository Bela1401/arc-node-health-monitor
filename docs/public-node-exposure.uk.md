# Як зробити Arc-ноду видимою для shared public checker

Цей гайд для операторів, які хочуть, щоб їхню Arc-ноду можна було перевірити через спільний public checker сайт або через Telegram checker bot:

- **без встановлення checker-а у себе**
- **без відкриття `8551`**

## Мінімально потрібне

Щоб public checker бачив ноду, треба експонувати принаймні:

- `8545/tcp` — public RPC

Для повнішої перевірки можна також експонувати:

- `9001/tcp` — execution metrics
- `29000/tcp` — consensus metrics

## Що public checker перевіряє

По введеному IP або hostname checker спробує:

- `http://NODE:8545`
- `http://NODE:9001/metrics`
- `http://NODE:29000/metrics`

І покаже:

- чи reachable RPC
- latency
- latest block
- chain ID
- client version
- чи reachable metrics endpoint-и
- чи порти відкриті з публічного інтернету

## Що відкривати не можна

Не відкривати:

- `8551`

Це Engine API. Він не повинен бути доступний з інтернету.

## Приклад firewall

### UFW

```bash
ufw allow 8545/tcp
ufw allow 9001/tcp
ufw allow 29000/tcp
```

Якщо оператор хоче дати лише RPC:

```bash
ufw allow 8545/tcp
```

## Приклад Docker port mapping

```bash
-p 8545:8545
-p 9001:9001
-p 29000:29000
```

Або тільки RPC:

```bash
-p 8545:8545
```

## Що варто врахувати по безпеці

Public RPC краще робити обережно:

- по можливості лишати тільки read-only namespaces
- ставити rate limits
- ставити allowlists
- ставити reverse proxy protection

Якщо оператор не хоче відкривати metrics, це нормально: checker все одно зможе зробити RPC-based health check.

## Якщо оператор не хоче відкривати порти взагалі

Тоді shared public checker не зможе побачити ноду.

У такому випадку потрібен:

- або self-host deployment цього checker-а поруч із нодою
- або локальний CLI / Grafana / Prometheus setup

## Рекомендація для community use

Найздоровіша модель така:

1. Відкрити `8545`, якщо потрібна перевірка через shared public checker.
2. Відкрити `9001` і `29000` тільки якщо оператор свідомо хоче дати public metrics.
3. Ніколи не відкривати `8551`.

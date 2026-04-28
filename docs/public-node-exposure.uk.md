# Як дати shared Arc checker доступ до ноди без встановлення checker-а і без відкриття `8551`

Цей гайд описує рекомендовану схему для операторів, які хочуть, щоб **спільний public checker** або **спільний Telegram checker bot** могли перевіряти їхню Arc-ноду:

- без встановлення цього checker-а на своїй машині
- без відкриття `8551`
- без публічної експозиції сирого локального `8545`
- без обов'язкового відкриття metrics endpoint-ів

## Коротко

Найкраща модель така:

1. Arc node лишається локальною.
2. Локальний Arc RPC слухає `127.0.0.1:8545`.
3. Оператор піднімає **окремий HTTPS reverse proxy** на `443`.
4. Proxy віддає назовні лише безпечний endpoint, наприклад:

```text
https://node.example.com/arc-rpc
```

5. Shared checker перевіряє саме цей URL.

У такій схемі:

- `8551` лишається закритим
- `9001` і `29000` можна взагалі не відкривати
- оператор не ставить наш checker у себе
- shared site все одно може показувати базовий health стан ноди

## Що checker зможе показувати в RPC-only shared mode

Якщо оператор дає лише безпечний HTTPS RPC endpoint, checker усе одно зможе показати:

- RPC reachability
- RPC latency
- latest observed block
- chain progression
- chain ID verification
- client version
- peer count
- syncing state
- sync distance

## Чого checker не побачить без додаткової експозиції

Без окремих metrics URL checker не покаже:

- EL metrics reachability
- CL metrics reachability
- Prometheus-like endpoint state

Це нормально. Для shared public mode RPC-only перевірка вже дає корисний операторський мінімум.

## Що не треба відкривати

### Не відкривати `8551`

`8551` — це Engine API. Його не можна виводити в публічний інтернет.

### Не рекомендується відкривати сирий `8545` напряму

Навіть якщо локальна Arc-нода вже має HTTP RPC, краще:

- тримати її на `127.0.0.1`
- а назовні віддавати лише proxy path через `https://.../arc-rpc`

### Не рекомендується світити `debug`, `trace`, `txpool` публічно

Для shared checker достатньо read-only RPC namespace-ів:

```text
eth,net,web3
```

## Рекомендована схема

```text
Internet
   |
   v
https://node.example.com/arc-rpc
   |
   v
nginx / caddy reverse proxy
   |
   v
http://127.0.0.1:8545
```

Опціонально можна зробити ще:

```text
https://node.example.com/arc-el-metrics
https://node.example.com/arc-cl-metrics
```

але це не є обов'язковим для shared mode.

## Рекомендована конфігурація Arc execution RPC

Якщо оператор хоче саме shared checker compatibility, практична рекомендація така:

- тримати RPC на `127.0.0.1`
- зменшити namespaces до `eth,net,web3`

Приклад operator recommendation:

```text
--http
--http.addr 127.0.0.1
--http.port 8545
--http.api eth,net,web3
```

Це операторська рекомендація для безпечного shared checker mode, а не заява, що Arc docs вимагають саме цей набір.

## Готовий Nginx starter template

У repo є окремий starter:

- [deploy/nginx/arc-operator-shared-rpc-proxy.nginx.conf](../deploy/nginx/arc-operator-shared-rpc-proxy.nginx.conf)

Він показує, як:

- віддати лише `https://node.example.com/arc-rpc`
- проксувати це на `127.0.0.1:8545`
- дозволити доступ лише з IP shared checker-сервера

## Якщо оператор хоче дозволити доступ тільки нашому shared checker-у

Оскільки перевірка робиться **server-side**, запит до RPC proxy йтиме з IP нашого checker-сервера, а не з браузера кінцевого користувача.

Тому оператор може обмежити доступ у proxy так:

```text
allow 62.238.0.104;
deny all;
```

Це сильно безпечніше, ніж відкривати endpoint всьому інтернету.

## Як перевірити, що proxy готовий

Ззовні:

```bash
curl -s https://node.example.com/arc-rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
```

Якщо все добре, відповідь буде схожа на:

```json
{"jsonrpc":"2.0","id":1,"result":"0x..."}
```

## Що вводити в shared checker

На сайті або в боті оператор може передати:

```text
https://node.example.com/arc-rpc
```

Якщо окремі metrics proxy не відкриті, цього достатньо для RPC-only health mode.

## Якщо оператор хоче ще й public metrics

Тоді він може окремо проксувати:

- `https://node.example.com/arc-el-metrics`
- `https://node.example.com/arc-cl-metrics`

Але це вже optional extension, не вимога.

## Що я рекомендую як community default

Для shared Arc checker найкращий default такий:

1. не ставити checker на машину оператора
2. не відкривати `8551`
3. не відкривати сирий `8545` назовні
4. не відкривати metrics, якщо вони не потрібні
5. дати лише безпечний HTTPS RPC proxy path
6. по можливості обмежити доступ до цього proxy IP-адресою shared checker-сервера

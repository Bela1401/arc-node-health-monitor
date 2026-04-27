# Перенесення public checker сайту на домен

Цей гайд переводить public checker з прямого IP на окремий домен з TLS.

## Що вже має бути готово

- `arc-health-web` already працює на `127.0.0.1:8080`
- `nginx` already проксіює запити
- сервер already доступний по публічному IP

## 1. Обери домен або субдомен

Найкраще дати окремий субдомен, наприклад:

- `arc-health.example.com`
- `nodecheck.example.com`
- `arc-monitor.example.com`

Моя рекомендація:

- брати окремий субдомен, а не кореневий домен
- не міксувати його з іншими сервісами

## 2. Створи DNS A record

У DNS-панелі додай:

- `A`
- host: `arc-health` або інший обраний субдомен
- value: `62.238.0.104`

Після цього перевір:

```bash
dig +short arc-health.example.com
```

Або:

```bash
nslookup arc-health.example.com
```

## 3. Онови Nginx config

В repo вже є starter file:

- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)

На сервері:

```bash
cp /opt/arc/deploy/nginx/arc-health-web.nginx.conf /etc/nginx/sites-available/arc-health-web
sed -i 's/server_name arc-health.example.com;/server_name YOUR_DOMAIN_HERE;/' /etc/nginx/sites-available/arc-health-web
nginx -t
systemctl reload nginx
```

Заміні `YOUR_DOMAIN_HERE` на свій реальний домен, наприклад:

```bash
sed -i 's/server_name arc-health.example.com;/server_name arc-health.example.com;/' /etc/nginx/sites-available/arc-health-web
```

## 4. Випусти TLS сертифікат

Найпростіший варіант для Ubuntu:

```bash
apt update
apt install -y certbot python3-certbot-nginx
certbot --nginx -d arc-health.example.com
```

Після цього перевір:

```bash
systemctl status certbot.timer --no-pager
```

## 5. Перевір сайт

```bash
curl -I https://arc-health.example.com
```

У браузері відкрий:

```text
https://arc-health.example.com
```

## 6. Якщо хочеш лишити HTTP редірект на HTTPS

`certbot --nginx` зазвичай сам пропонує це під час налаштування. Це рекомендований варіант.

## Практичні поради

- окремий субдомен краще за кореневий домен
- не публікуй сайт як `http://` без TLS, якщо плануєш ним ділитися
- якщо checker стане публічним community tool, варто додати basic uptime monitor на сам домен

## Що я рекомендую для публікації

Найкращий публічний URL виглядатиме так:

- `https://arc-health.<твій-домен>`

або

- `https://check.arc-tools.<твій-домен>`

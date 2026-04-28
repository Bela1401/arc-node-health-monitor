# Deploy The Public Checker On A Domain

This guide moves the public checker from a raw IP address to a TLS-enabled domain.

## Prerequisites

- `arc-health-web` runs on `127.0.0.1:8080`
- Nginx is installed
- the server has a public IP
- you control a domain or subdomain

## 1. Choose A Subdomain

Recommended examples:

- `arc-health.example.com`
- `nodecheck.example.com`
- `arc-monitor.example.com`

Using a dedicated subdomain is cleaner than mixing this tool with unrelated services on the root domain.

## 2. Add DNS Record

Create an `A` record:

```text
Host:  arc-health
Value: YOUR_SERVER_PUBLIC_IP
TTL:   30 min or provider default
```

Verify:

```bash
dig +short arc-health.example.com
```

or:

```bash
nslookup arc-health.example.com
```

## 3. Install Nginx Config

Starter config:

- [deploy/nginx/arc-health-web.nginx.conf](../deploy/nginx/arc-health-web.nginx.conf)

On the server:

```bash
cp /opt/arc/deploy/nginx/arc-health-web.nginx.conf /etc/nginx/sites-available/arc-health-web
sed -i 's/server_name arc-health.example.com;/server_name YOUR_DOMAIN_HERE;/' /etc/nginx/sites-available/arc-health-web
ln -sf /etc/nginx/sites-available/arc-health-web /etc/nginx/sites-enabled/arc-health-web
nginx -t
systemctl reload nginx
```

Replace `YOUR_DOMAIN_HERE` with the real domain, for example:

```bash
sed -i 's/server_name arc-health.example.com;/server_name arc-health.everstead.site;/' /etc/nginx/sites-available/arc-health-web
```

## 4. Issue TLS Certificate

Ubuntu example:

```bash
apt update
apt install -y certbot python3-certbot-nginx
certbot --nginx -d arc-health.example.com
```

Check renewal timer:

```bash
systemctl status certbot.timer --no-pager
```

## 5. Verify

```bash
curl -I https://arc-health.example.com
curl -s http://127.0.0.1:8080/healthz
```

Expected:

```text
HTTP/1.1 200 OK
```

and:

```json
{"status":"ok"}
```

Open:

```text
https://arc-health.example.com
```

## Notes

- Keep `arc-health-web` bound to `127.0.0.1`.
- Let Nginx handle public HTTP/TLS traffic.
- Use HTTPS if this is shared publicly.
- Consider basic uptime monitoring for the public checker domain.

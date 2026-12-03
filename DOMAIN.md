# 25four.com setup

The site is built by GitHub Actions and hosted on GitHub Pages. The domain
`25four.com` is registered at Cloudflare and its DNS lives there.

- `25four.com` serves the site.
- `www.25four.com` redirects to `25four.com` (GitHub does this automatically
  once both records below exist).
- Email for the domain (Cloudflare Email Routing) uses MX and TXT records.
  Nothing here touches them.

## Cloudflare DNS records

Cloudflare dashboard > 25four.com > DNS > Records. Proxy status for every record
below: **DNS only** (grey cloud), so GitHub can issue the HTTPS certificate.

| Type  | Name  | Content                      |
|-------|-------|------------------------------|
| A     | `@`   | `185.199.108.153`            |
| A     | `@`   | `185.199.109.153`            |
| A     | `@`   | `185.199.110.153`            |
| A     | `@`   | `185.199.111.153`            |
| AAAA  | `@`   | `2606:50c0:8000::153`        |
| AAAA  | `@`   | `2606:50c0:8001::153`        |
| AAAA  | `@`   | `2606:50c0:8002::153`        |
| AAAA  | `@`   | `2606:50c0:8003::153`        |
| CNAME | `www` | `abhishekshirsagar.github.io`|

## GitHub Pages setting

Repository > Settings > Pages > Custom domain: `25four.com`, Save. When the
certificate is ready (minutes to a day), tick **Enforce HTTPS**. Only a
repository admin can change this setting.

The workflow builds with `VITE_BASE_PATH=/`, since the site sits at the domain
root rather than under `/25four/`.

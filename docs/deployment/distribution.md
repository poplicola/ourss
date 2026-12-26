# Run an independent ourss community

ourss runs as one Docker container serving the web reader and API, backed by SQLite and two persistent volumes (`/app/data` and `/app/backend/uploads`). You don't need PostgreSQL, Redis, AI accounts, email providers, or license keys to get started.

## Quick installation

Prerequisites: a Linux server (Intel/AMD x86_64 or ARM64, including Raspberry Pi) with Docker Engine and Compose v2 (`docker compose`), Git, and OpenSSL. Point a DNS A/AAAA record at your server before enabling HTTPS.

### Option 1: Guided setup (recommended)

```sh
git clone --depth 1 https://github.com/poplicola/ourss.git
cd ourss
./deploy/ourss setup
```

`setup` prompts for your community name, public URL, optional operator contact email (to enable the iOS App Store app), and automatic HTTPS via Caddy. It pulls the prebuilt `ghcr.io/poplicola/ourss:1.4.0` image, starts the service, waits for `/readyz`, and creates your first administrator account.

### Option 2: Non-interactive commands

```sh
git clone --depth 1 https://github.com/poplicola/ourss.git
cd ourss
./deploy/ourss init https://reading.example.org ghcr.io/poplicola/ourss:1.4.0 admin@reading.example.org
./deploy/ourss https
./deploy/ourss admin
```

`init` generates a private `.env` (`0600`) with a random `JWT_SECRET` and automatically sets `OURSS_DOMAIN=reading.example.org`. When you pass your contact email as the fourth argument, it also wires the built-in `/support`, `/privacy`, and `/rules` pages plus a starter content filter so the official iOS app can connect right away.

`admin` prompts for the first administrator's username, email, and hidden password. It refuses to run once any user exists. Sign in, open **Admin → Invitations**, and create invitation codes for your members. (`ALLOW_REGISTRATION=true` permits invitation redemption, and setting it to `false` closes all registration.)

### Option 3: Local evaluation (no domain or HTTPS)

```sh
./deploy/ourss init
./deploy/ourss start
./deploy/ourss admin
```

Open `http://localhost:3000`. The container binds to `127.0.0.1:3000` by default.

### Option 4: Build from source

If you're modifying code or prefer to build the image locally instead of pulling from GHCR:

```sh
./deploy/ourss init https://reading.example.org ourss:local
./deploy/ourss build
./deploy/ourss admin
./deploy/ourss https
```

### Option 5: Behind your own reverse proxy (nginx, Traefik, Coolify, Dokploy, Portainer)

Use [docker-compose.yml](../../docker-compose.yml) with `ghcr.io/poplicola/ourss:1.4.0` without running `./deploy/ourss https`. Proxy HTTPS traffic to `127.0.0.1:3000` (with WebSocket upgrade headers enabled for Socket.IO) and make sure `BASE_URL` matches your public `https://` origin.

## Configuration

`init` and `setup` write a private `.env`. Never commit `.env`, and don't rotate `JWT_SECRET` casually—changing it signs everyone out.

- `OURSS_IMAGE`: versioned image tag or immutable digest (for example `ghcr.io/poplicola/ourss:1.4.0`).
- `BASE_URL`: public origin without a trailing slash (used for share links, feeds, and discovery).
- `OURSS_DOMAIN`: hostname for built-in Caddy HTTPS (requires incoming ports 80 and 443).
- `INSTANCE_NAME` / `INSTANCE_DESCRIPTION`: shown on the sign-in screen and `/api/instance`.
- `ALLOW_REGISTRATION` — `true` allows joining with an invitation code, `false` closes sign-ups completely.
- `FEATURES`: comma-separated list (defaults to `social,export`). Add `digests` to show the Digest view, or `push` for iOS push notifications. Leave `collab`, `announcements`, and `mastodon` off if you want iOS App Store clients to connect.

### Enabling the official iOS App Store app

The App Store app verifies that your server runs over HTTPS and advertises moderation, account deletion, published policy pages, and a content filter (`mobileSafetyConfigured: true` on `/api/instance`).

ourss serves built-in `/support`, `/privacy`, and `/rules` pages automatically. To enable mobile access, set:

```env
INSTANCE_CONTACT_EMAIL=admin@reading.example.org
INSTANCE_SUPPORT_URL=https://reading.example.org/support
INSTANCE_PRIVACY_URL=https://reading.example.org/privacy
INSTANCE_RULES_URL=https://reading.example.org/rules
CONTENT_FILTER_TERMS=csam,child sexual abuse,non-consensual intimate
```

You can point the three URLs at your own external HTTPS pages instead of the built-in routes, and add any additional comma- or newline-separated blocked phrases to `CONTENT_FILTER_TERMS`.

### Optional integrations

- **AI weekly digests** — Set `DIGEST_ENABLED=true`, include `digests` in `FEATURES`, and supply `OPENAI_API_KEY` (or add the key inside Admin → Integrations). Let your members know before sending reading data to an external AI provider.
- **Email (password resets & thread/digest emails)** — Set `RESEND_API_KEY` (or `POSTMARK_SERVER_TOKEN`, or `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASSWORD`/`SMTP_FROM`) and `DEFAULT_FROM_EMAIL` with a verified sender domain.
- **Push notifications (iOS)** — Include `push` in `FEATURES` and supply `APNS_KEY_BASE64` (or `APNS_KEY_PATH`), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, and `APNS_PRODUCTION=true`.
- **Reverse proxy trust** — `TRUST_PROXY` defaults to `loopback,uniquelocal` in Compose so Caddy on the private Docker bridge works safely. The host port stays bound to loopback (`127.0.0.1`), or you can narrow `TRUST_PROXY` to your proxy CIDR.

### Container runtime details

The image runs as non-root UID `1000` (`node`) with `no-new-privileges` and all Linux capabilities dropped. Named Docker volumes initialize with the right ownership. If you switch to bind mounts, chown `/app/data` and `/app/backend/uploads` for UID `1000` before starting. On startup, `deploy/container-entrypoint.sh` applies pending Prisma SQLite migrations automatically.

`/readyz` checks SQLite connectivity and drives container health. `/health` checks poller and optional digest freshness (returning 503 if stale, with full diagnostics behind an admin bearer token).

## Back up, upgrade, and restore

```sh
./deploy/ourss status
./deploy/ourss logs
./deploy/ourss backup
./deploy/ourss update ghcr.io/poplicola/ourss:1.4.1
```

`backup` briefly stops writes so the SQLite database (including WAL files) and uploads stay in sync, runs `PRAGMA integrity_check`, archives data + uploads + `.env` + `docker-compose.yml` under `backups/TIMESTAMP-PID/` with `0700` permissions, and starts the container again.

Backups contain account records and secrets and are not encrypted by this script. Copy them off-server encrypted (for example with `restic` or `borg`) and test a restore periodically.

`update` pulls the explicit version tag or digest first, takes a full backup, updates `OURSS_IMAGE` in `.env`, starts the new image (applying any migrations), and waits for `/readyz`. It refuses mutable `:latest` tags.

### Rolling back or moving to a new host

To restore a snapshot:

```sh
./deploy/ourss restore /absolute/path/to/backups/TIMESTAMP-PID --replace-current-data
```

`restore` takes a safety snapshot of the current database first, stops the app, restores `.env`, SQLite data, and uploads, checks SQLite integrity, and starts the recorded image. To migrate servers, clone the same release on the new host, copy your backup directory over securely, run `./deploy/ourss init`, then run `./deploy/ourss restore`. Point DNS at the new host and Caddy will issue fresh certificates automatically.

Never run `docker compose down -v` on a live community—`-v` deletes both data volumes.

## Outbound feed security

Feed fetching, favicon lookups, and link clipping use a hardened outbound client (`backend/src/utils/safeFetch.ts`). It allows HTTP(S) on ports 80 and 443, rejects URL credentials and private/loopback/link-local IPv4 and IPv6 addresses, re-validates every redirect hop, pins the resolved DNS address to the socket, and enforces strict time and body-size limits. Private LAN feeds are intentionally blocked.

Run `node --test backend/tests/safeFetch.cjs` after building the backend to verify SSRF protections.

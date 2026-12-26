# ourss

A self-hosted RSS reader for small reading groups. Run a server on your own domain, invite your people, follow the sites you like, and talk about what you're reading right beside the sentence that caught your eye.

[Try the live demo](https://demo.ourss.io/) · [Download on the App Store (iPhone & iPad)](https://apps.apple.com/us/app/id6754829020) · [ourss.io](https://www.ourss.io/)

ourss is MIT-licensed and free to run yourself. Everything lives in one Docker container with SQLite—no external database, no Redis, no license keys, and no required AI, email, or analytics accounts.

![The ourss Read inbox showing shared articles from friends and today's feed items](docs/images/read.png)

## Quick install (2 minutes)

You need a Linux server (or Raspberry Pi) with Docker Engine + Compose v2, OpenSSL, and a domain name pointed at it. A small 1 GB VPS is plenty for a group of a few dozen readers.

```sh
git clone --depth 1 https://github.com/poplicola/ourss.git
cd ourss
./deploy/ourss setup
```

`setup` asks for your community name, public URL, an optional contact email (for the iOS app), and whether to turn on built-in HTTPS via Caddy. It pulls the prebuilt multi-arch image (`ghcr.io/poplicola/ourss:1.4.0`, Intel and ARM), starts the server, and walks you through creating the first admin account.

### Non-interactive install

If you'd rather skip the prompts:

```sh
git clone --depth 1 https://github.com/poplicola/ourss.git
cd ourss
./deploy/ourss init https://reading.example.org ghcr.io/poplicola/ourss:1.4.0 admin@reading.example.org
./deploy/ourss https
./deploy/ourss admin
```

Want to try it locally on your laptop first without HTTPS?

```sh
./deploy/ourss init
./deploy/ourss start
./deploy/ourss admin
```

Then open `http://localhost:3000`.

### Already using Portainer, Coolify, Dokploy, or your own reverse proxy?

ourss is a single container (`ghcr.io/poplicola/ourss:1.4.0`) on port `3000` with two persistent volumes (`/app/data` for SQLite and `/app/backend/uploads` for uploads). See [docker-compose.yml](docker-compose.yml) and the full [installation, backup, and upgrade guide](docs/deployment/distribution.md).

## Connect the iPhone and iPad app to your server

The [ourss app on the App Store](https://apps.apple.com/us/app/id6754829020) connects to any self-hosted ourss server over HTTPS.

To satisfy App Store community safety rules, the iOS app requires your server to advertise three HTTPS policy pages (`/support`, `/privacy`, `/rules`) and a non-empty content filter list. ourss includes built-in `/support`, `/privacy`, and `/rules` pages out of the box—if you enter your contact email during `./deploy/ourss setup` (or pass it to `./deploy/ourss init`), everything is wired automatically.

If you configure `.env` by hand, set these five variables and restart:

```env
INSTANCE_CONTACT_EMAIL=admin@reading.example.org
INSTANCE_SUPPORT_URL=https://reading.example.org/support
INSTANCE_PRIVACY_URL=https://reading.example.org/privacy
INSTANCE_RULES_URL=https://reading.example.org/rules
CONTENT_FILTER_TERMS=csam,child sexual abuse,non-consensual intimate
```

You can also point those three URLs to your own hosted pages if you prefer.

## What's included

![Passage highlight with margin comments and replies in ourss](docs/images/margin.png)

- **Calm reading inbox** — Today, Recent, and Fading buckets move older items to the archive automatically so you don't come back to 400 unread posts. Keyboard navigation (`j`/`k`) works throughout.
- **Passage comments and replies** — Highlight any sentence in an article and drop a note in the margin. Friends see the highlight when they read the piece and can reply one level deep.
- **The Table** — One place for every article or standalone web link your group has shared or commented on, newest conversation first.
- **Discover and Lenses** — Browse curated indie feeds with live previews, and build saved or community-shared Lenses (keyword and topic views across your feeds).
- **iPhone and iPad app** — Native tab bar on iPhone, sidebar on iPad, offline article downloads with queued read/like sync, and community switching.
- **Your data stays yours** — Full JSON account export, OPML feed import/export, EPUB article export, and self-service account deletion.
- **Optional extras (all off by default)** — Weekly AI digests (bring your own OpenAI key), email notifications and password resets (Resend, Postmark, or SMTP), iOS push notifications (APNs), and Umami analytics.

## Backups and upgrades

```sh
./deploy/ourss status
./deploy/ourss logs
./deploy/ourss backup
./deploy/ourss update ghcr.io/poplicola/ourss:1.4.0
```

`backup` briefly pauses writes so the SQLite database and uploads snapshot stay consistent, verifies `PRAGMA integrity_check`, and saves a restorable archive under `backups/`. See [docs/deployment/distribution.md](docs/deployment/distribution.md) for restore and host-migration steps.

## Or have Fourfold host it

If you'd rather not run a server, [Fourfold](https://www.ourss.io/) hosts communities on your own domain with backups and upgrades handled. Email `jay@fourfold.co`. Hosting is the only thing we charge for—the software is identical either way, and you can export a full backup and move to your own server whenever you like.

## Documentation

- [Server installation, backups, upgrades, and restore](docs/deployment/distribution.md)
- [User guide](docs/user-guide.md)
- [Distribution API (v1)](docs/distribution/API.md) and [endpoint reference](docs/api.md)
- [Mobile communities and accounts](docs/client/communities.md)
- [Offline reading and sync](docs/client/offline.md)
- [Moderation and reporting](docs/client/moderation.md)
- [Building the iOS and Android apps from source](docs/mobile-distribution.md)
- [Browser extension](browser-extension/README.md)
- [Design philosophy](docs/philosophy.md)
- [Data practices](docs/privacy.md)
- [Security policy](SECURITY.md)

## Local development

Requires Node.js 22.

```sh
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
cp .env.example .env
npm run prisma:generate --workspace=backend
npm run db:migrate
npm run dev
```

Frontend runs at `http://localhost:5173` and the backend API at `http://localhost:3000`.

### Running tests

```sh
npm run build
python3 deploy/test-operator.py
node backend/tests/distribution.mjs
node backend/tests/engagement.mjs
node backend/tests/epub-export.mjs
node --test backend/tests/safeFetch.cjs backend/tests/dependency-compatibility.cjs scripts/dependency-audit.test.mjs
npx tsx --test frontend/tests/community.test.ts frontend/tests/native-links.test.ts
```

API tests spin up their own disposable SQLite databases. See [CONTRIBUTING.md](CONTRIBUTING.md) for browser smoke tests and contribution guidelines.

## License

MIT — Copyright (c) 2026 Fourfold. See [LICENSE](LICENSE).

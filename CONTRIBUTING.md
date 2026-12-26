# Contributing to ourss

Thanks for helping improve ourss.

## Code of conduct

Be respectful, welcoming, and direct. Keep critique focused on the work and the reading experience.

## Reporting bugs and suggesting features

Check [existing issues](https://github.com/poplicola/ourss/issues) first. For bugs, include your ourss version or Docker image tag, where it happened (desktop web, mobile web, iOS app, or server), and exact steps to reproduce.

For security issues, don't open a public issue—see [SECURITY.md](SECURITY.md).

## Development setup

Requires Node.js 22 and Git.

```sh
git clone https://github.com/poplicola/ourss.git
cd ourss
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
cp .env.example .env
npm run prisma:generate --workspace=backend
npm run db:migrate
npm run dev
```

- Web reader: `http://localhost:5173`
- Backend API: `http://localhost:3000`

### Project layout

```text
ourss/
├── backend/            # Express, TypeScript, Prisma (SQLite) API + feed poller
├── frontend/           # React + Vite + Tailwind web reader (also bundled in mobile)
├── mobile/             # Capacitor iOS and Android projects
├── browser-extension/  # Chrome Manifest V3 feed-subscribe extension
├── deploy/             # ./deploy/ourss CLI, Caddy HTTPS config, smoke tests
├── docs/               # Deployment, user, API, and client documentation
└── scripts/            # Icon generation, audit gate, and scenario helpers
```

## Testing your changes

Run the build and test suites before opening a pull request:

```sh
npm run build
python3 deploy/test-operator.py
node backend/tests/distribution.mjs
node backend/tests/engagement.mjs
node backend/tests/epub-export.mjs
node backend/tests/onboarding-retention.mjs
node backend/tests/thread-notification-balance.mjs
node --test backend/tests/safeFetch.cjs backend/tests/dependency-compatibility.cjs scripts/dependency-audit.test.mjs
npx tsx --test frontend/tests/community.test.ts frontend/tests/native-links.test.ts
```

Browser smoke tests (requires Chrome/Chromium or Puppeteer's browser):

```sh
npm run dev --workspace=frontend -- --host 127.0.0.1 --port 5174
# In another terminal:
FRONTEND_URL=http://127.0.0.1:5174 node frontend/tests/browser-smoke.cjs
FRONTEND_URL=http://127.0.0.1:5174/login node frontend/tests/offline-smoke.cjs
FRONTEND_URL=http://127.0.0.1:5174 node frontend/tests/moderation-smoke.cjs
FRONTEND_URL=http://127.0.0.1:5174 node frontend/tests/navigation-smoke.cjs
```

Container smoke test (Docker required):

```sh
docker build -t ourss:smoke .
./deploy/smoke.sh
```

## Database changes

When modifying `backend/prisma/schema.prisma`:

1. Create a migration with `npm run db:migrate`.
2. Rehearse the migration on a copy of a populated SQLite database, not only a fresh one.
3. Note any breaking or irreversible schema changes in your pull request.

## Pull requests

1. Fork the repository and branch from `main`.
2. Keep changes focused and well-tested.
3. Include screenshots for UI changes (desktop and mobile widths if relevant).
4. Explain what changed and how you verified it.

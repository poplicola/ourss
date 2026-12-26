# Community-aware clients

The web reader stays on its hosting origin. The bundled Capacitor client requires an explicit community selection before login. `/community` discovers an HTTPS origin through unauthenticated `/api/instance`, presents the domain/name, and switches only after user confirmation. Discovery rejects redirects and incompatible declared API versions. Servers without version metadata remain usable for the existing installation.

Each native community has a separate persisted authentication key. Switching reloads the app to discard component state, sockets, and requests. Account changes clear article, feed, folder, like, and notification stores. Feed/like collections are no longer persisted. Explicit article downloads and state synchronization are described in [Offline reading](offline.md). One account per community is remembered; sign out before signing into a different account on the same community.

Native authentication uses `OurssCredentialVault` (Keychain/Keystore) with ordered writes and explicit flushes before reload/navigation. Missing or failed native storage blocks sign-in instead of storing credentials in localStorage. The browser retains its existing same-origin localStorage authentication. Native refresh tokens are stored with the access token in the vault. API calls deduplicate token refresh, retry once after a 401, and prevent a refresh response from restoring a logged-out account. Server session expiry remains authoritative.

Every API request uses the selected community origin and forbids redirects and cookies. Notification sockets use that origin and bearer authentication. Avatar uploads, profile URLs, downloads, and public profile sharing resolve against the community origin. Credentials are never attached to arbitrary outbound URLs. The old bearer-token bookmarklet/extension setup is removed from Settings.

All raw HTML rendering passes through DOMPurify. Markdown raw HTML is disabled. Remote community responses are untrusted even if the remote server claims to sanitize article HTML. No remote JavaScript is intentionally loaded into the bundled application. Analytics has no default script or Fourfold site identifier.

Settings provides structured account export, password-confirmed deletion, session inspection/revocation, server logout, and reauthentication after password changes. Native export currently uses the existing browser download flow; a native file/share bridge and physical-device verification remain required for public release.

## Verification

From the repository root:

```sh
node --experimental-strip-types --test frontend/tests/community.test.ts
npm run build --workspace=frontend
npm run dev --workspace=frontend -- --host 127.0.0.1 --port 5174
# In another terminal, with Chrome installed (or set CHROME_PATH):
node frontend/tests/browser-smoke.cjs
```

Transport tests cover origin validation, same-origin browser behavior, native namespace separation, invalid selection, credentialless discovery, and redirect refusal. Browser smoke covers ordinary login rendering, native chooser/discovery/reload, vault routing and failure, concurrent refresh rotation/retry, and malicious article HTML removal. Native APIs are mocked in these browser tests; actual Keychain/Keystore, device restore, app lifecycle, file export, and network reconnection require device testing.

## Remaining release gates

- Physical iOS/Android verification of login, vault persistence, switching, expiry, logout, reinstall, and restore behavior.
- Native share-in, file export/share-out, deep-link confirmation and routing, and accessibility testing.
- Physical-device offline process-lifecycle and reconnect verification; cross-device conflict behavior remains last accepted write.
- Per-feature capability gating for optional server modules and graceful server upgrade messaging.
- Cross-tab browser refresh coordination (native app refresh is coordinated within the WebView).
- Full moderation/report/block UX and federation UI after server support.

## Optional digest availability

The native app shows Digest only when `/api/instance` advertises `features.digests: true`. The server operator controls this with `FEATURES=digests,social,export`; omit `digests` to hide it without deleting saved digests. `DIGEST_ENABLED` controls scheduled generation separately. Existing digests can remain readable while generation is paused. The app refreshes feature metadata on launch; a previously verified community retains its last advertised settings offline. Native generation and provider settings are unavailable; server operators must publish their provider disclosures and obtain required permission for external processing.

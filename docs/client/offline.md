# Downloaded articles and state synchronization

Use **Download** in the article toolbar to keep its text on this device, then open **Downloads** from either account menu. Downloaded text is available without a network connection in the bundled mobile app and in an already loaded browser tab. A fresh browser load still requires the web app to load; there is no web service-worker shell cache yet.

Downloads are explicit, scoped by canonical community origin plus user ID, and stored in IndexedDB. Limits are 50 articles and 15 MB of serialized text/metadata per account. Expired downloads are removed when the offline store is next read after 30 days. Images remain remote references; comments, shares, author profiles and credentials are not copied into downloads. HTML is sanitized before storing and again before rendering. Storage is application-local, not an encrypted content vault; OS/device storage protections still matter.

Read, unread, like and unlike actions persist desired values to an outbox before transmission. Opening a downloaded article queues its read state. A toolbar control can mark it unread. The current account can accumulate at most 500 article entries; newer choices for the same article merge and supersede older choices. The interface reports pending/rejected changes and provides retry/discard controls.

The outbox sends `PUT /api/articles/:id/state` with `{read?, liked?}`. It never queues toggles. One sender per account runs in the WebView; entries are removed only after a successful server response. A revision check prevents a response for an earlier choice from erasing a newer choice made while it was in flight. Network/server failures remain queued; authorization, validation and unavailable-article errors are shown for explicit retry or discard. Automatic replay occurs on reconnect, app reader mount, and every 30 seconds while the reader is mounted.

This is server-acknowledged last-write behavior: the latest accepted request wins on the server, so reconnecting this device can overwrite a state chosen on another device. There is no cross-device timestamp merge or incremental server cursor protocol. Bulk page actions still use their existing online endpoints; individual article states use the outbox.

Switching communities preserves each community's separate data. Logging out, deleting the account, or replacing the signed-in identity deletes the departing account's downloaded text and outbox. A synchronous generation change prevents in-flight work from recreating that data or replaying it under another account. Auth cleanup waits for storage deletion before navigation. Unsynced changes are intentionally discarded on logout; the Downloads page explains this behavior.

## Tests

Start a **fresh** Vite server (tests import development modules; stale HMR module URLs can produce duplicate test instances):

```sh
npm run dev --workspace=frontend -- --host 127.0.0.1 --port 5175
FRONTEND_URL=http://127.0.0.1:5175/login node frontend/tests/offline-smoke.cjs
```

The real-browser IndexedDB test covers sanitized offline article reads, community/user isolation, state coalescing, ownership of replay credentials, successful acknowledgment, outage/rejection/retry behavior, updates during an in-flight request, count/byte/retention bounds, and logout cleanup during an in-flight request. Networking and identities are mocked; follow with physical-device tests of airplane mode, process termination, storage eviction, reconnect and account switching before public distribution.

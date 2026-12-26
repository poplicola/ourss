# Distribution API contract (v1)

The original `/api` paths remain compatible. `/api/v1` is an additive alias for those endpoints. Clients discover metadata at `/api/instance` before authentication. It returns `name`, `description`, `allowRegistration`, `registrationMode` (`invite` or `closed`), `version`, `apiVersion`, `apiVersions`, `apiBase`, and implemented `capabilities`. Unknown capabilities must be ignored. No federation capability is advertised yet.

## Authentication

`POST /api/v1/auth/login` accepts `{usernameOrEmail,password}`. Registration retains its invitation requirement. Both return the existing `user` and `token` fields, plus `refreshToken`, `sessionId`, and `sessionExpiresAt`. Access JWTs expire after 7 days; the session has a fixed 30-day lifetime. Native clients persist credentials in Keychain/Keystore, scoped to the selected origin. Browser persistence remains compatible with existing accounts.

`POST /auth/refresh` accepts `{refreshToken}` and rotates it atomically. A consumed, revoked, expired or suspended-account refresh token returns 401. Clients serialize renewal and persist its result before retrying. Lost refresh responses can require signing in again; automatic reuse is deliberately rejected. Never send tokens to another origin or follow authenticated redirects.

`GET /auth/sessions` returns `{sessions:[{id,label,createdAt,expiresAt,current}]}`. `DELETE /auth/sessions/:id` revokes only an owned session and returns 204. `POST /auth/logout` revokes the current session. Legacy tokens without a session ID are accepted only while the account's token version remains zero; legacy logout invalidates all legacy tokens. Password changes/reset increment the token version and remove all device sessions. Deleted/suspended accounts fail authentication immediately. A session label is an untrusted user-agent string, not verified device identity.

## Member data

`GET /account/export` returns a downloadable JSON document (`format:ourss-account`, `version:1`) with profile, feed URLs/subscriptions, folders, read/like state, authored shares/comments, following handles, digests/preferences, authored collaborative sections, blocks and reports. It deliberately omits password hashes, provider credentials and device tokens. OPML remains available through the existing export UI.

`DELETE /account` requires `{password}` and returns 204. The last administrator gets 409 until administration is transferred. Live account records, sessions, owned comments/shares, folders and local avatars are removed. Operator backups have a separate retention schedule; remote/public copies are outside this server's control. The supported deployment must document its retention and a contact route before public launch.

## Offline desired state

`PUT /articles/:id/state` accepts a nonempty subset of `{read:boolean,liked:boolean}` and returns 204. Stars were removed in November 2026; a `starred` field from an older client is accepted and ignored, and `POST`/`DELETE /articles/:id/star` return 204 without doing anything. Repeating the same desired state is safe. This is last-successfully-processed-write behavior, not a causal multi-device merge protocol. The client coalesces queued state by article and only removes the acknowledged revision; newer local changes survive an older response. Unknown articles return404, invalid bodies400, unauthenticated sessions401.

Downloads are explicit sanitized text copies: 50 articles, 15MB and 30 days per origin/account. Logout deletes that account's downloads and queue. Native bundled UI opens offline; browser offline reload still requires a future service worker. Incremental server cursors/tombstones remain planned and must not be inferred from this endpoint.

## Moderation

- `GET /moderation/blocks`: owned blocks and minimal member details.
- `PUT /moderation/blocks/:userId`, `DELETE /moderation/blocks/:userId`: block/unblock, 204. Blocks remove reciprocal follows and existing notifications; core community shares, comments, search, follows and new notification recipients respect exclusions. Public content remains public when signed out.
- `POST /moderation/reports`: `{targetType:'user'|'share'|'comment',targetId,reason}`; returns201 with report ID/status. Rate limited. Reports are private to moderators.
- `GET /moderation/reports?status=open|resolved`: admin/moderator queue, bounded100.
- `PATCH /moderation/reports/:id`: `{action:'dismiss'|'remove-content'|'suspend-user',note}`. Resolves once transactionally; moderator notes/action/timestamps are retained. Moderators cannot act against administrators or themselves; only admins can act against other moderators.
- `POST /moderation/users/:id/restore`: administrator-only suspension reversal. Old sessions remain revoked.

Legacy `collab`, Mastodon, licensing and direct push integrations are not part of the supported distribution contract and remain disabled by default pending independent audits. Moderation coverage and review procedures need an operator pilot; endpoints alone do not constitute an effective moderation service.

## Operations

`GET /readyz` returns200 only if the DB is reachable; use it for container readiness. `/health` remains a diagnostic endpoint that may return503 for stale poll/digest jobs. Optional AI/email/license configuration is not required for core startup. Browser CORS is restricted to BASE_URL, FRONTEND_URL, fixed native origins and explicit comma-separated CORS_ORIGIN values; no wildcard credentials. TRUST_PROXY must match the actual reverse-proxy network.

## Validation

Run `npm run build --workspace=backend && node backend/tests/distribution.mjs`. The test creates only a temporary DB/server and exercises fresh migrations, readiness, optional-service absence, API alias/CORS, session rotation/replay/revocation, export/deletion/invite reuse, state idempotency, blocks/reporting/suspension and authorization. No production account is used.

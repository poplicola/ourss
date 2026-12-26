# Community safety interface

Members can report a share from Friends, report a comment or share in the article discussion, and report or block a member from their profile. Report dialogs submit the exact target type and ID with a written reason to the selected community. Settings includes member reporting, the block list, and unblocking. Blocking updates the local notification view immediately; server filtering remains authoritative for subsequent reads.

Administrators and moderators see the moderation queue in Settings. The interface supports open and resolved reports, requires a note before dismissing/removing/suspending, and lets administrators restore a suspended account from a report about that account. Backend permission checks remain authoritative; hiding controls is not an authorization boundary.

`/account-deletion` is publicly accessible and explains the signed-in Settings deletion flow, last-administrator transfer requirement, live-data deletion, operator backup retention, and remote public copies. Its sign-in link returns to Settings. Settings uses the same retention language before password-confirmed deletion.

Browser verification uses mocked API responses and real rendered controls:

```sh
npm run dev --workspace=frontend -- --host 127.0.0.1 --port 5176
node frontend/tests/moderation-smoke.cjs
```

Coverage: member report, block/unblock, moderator content removal, exact share/comment report targets, profile blocking, and the public deletion page in an isolated signed-out browser context. Backend route tests separately verify server authorization, actual deletion, blocking, and suspension effects. Physical-device keyboard/screen-reader behavior and an operational moderator response process remain release checks.

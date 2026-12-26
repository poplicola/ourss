# ourss data practices

This describes what the distributed ourss software stores and sends. It is not a complete legal privacy policy for every independently hosted community—operators should publish their own contact info, hosting details, retention periods, and any third-party providers they enable.

## Data stored by a community server

Your selected community stores account information (username, email, password hash, optional profile fields), feed subscriptions, folders, saved lenses, reading state, liked articles, follows, shares, passage comments, reports, blocks, and active device sessions. Public shares and public profiles may be reachable on the web and over RSS; community shares and comments are visible to signed-in members of that community.

Database files and uploads live on the server chosen by the community operator.

## On your device

The native app stores sign-in credentials in Keychain on iOS and Android Keystore-backed encrypted storage on Android. The web reader uses browser storage and HttpOnly refresh cookies. Local preferences, selected community addresses, explicitly downloaded articles, and queued offline reading changes are stored locally on the device. Signing out clears that account's offline downloads and credentials. Offline downloads expire after 30 days; see [docs/client/offline.md](client/offline.md).

If you allow push notifications in the iOS app, the app sends an Apple Push Notification service (APNs) device token to your community server so it can deliver reply and mention alerts. Signing out removes that device token.

## External connections and optional providers

The bundled client includes no advertising SDK, cross-app tracker, or third-party analytics by default, and doesn't request location, advertising identifiers, contacts, or microphone access. Opening original publisher links or rendering remote article images contacts those publisher hosts directly.

Community operators may optionally enable an AI provider (OpenAI) for weekly digests, an email provider (Resend, Postmark, or SMTP), or self-hosted Umami analytics. Operators should disclose any enabled third-party providers to their members.

## Member controls

Members can export their data (JSON and OPML) or permanently delete their account with password confirmation under **Settings → Your data and devices**. Deletion removes the account and associated live database records; the last administrator must transfer admin rights first. Operator backups and copies already received by other people may remain under their retention policies.

## Operator policy pages

ourss ships built-in `/privacy`, `/rules`, and `/support` pages that display your community's name and configured `INSTANCE_CONTACT_EMAIL`. To allow the official iOS App Store app to connect, set `INSTANCE_PRIVACY_URL`, `INSTANCE_SUPPORT_URL`, and `INSTANCE_RULES_URL` to HTTPS pages (either the built-in routes or your own hosted pages) along with `CONTENT_FILTER_TERMS`.

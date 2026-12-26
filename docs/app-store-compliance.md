# App Store readiness evidence

Reviewed November 10, 2026 against Apple's [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) and [App privacy details](https://developer.apple.com/app-store/app-privacy-details/). This is an implementation audit, not an assertion of Apple approval or universal legal compliance.

## Implemented controls

- **1.2 UGC:** Existing member/content reports, per-member blocks, moderator removal and account suspension remain in place. New operator-configured literal phrase filtering applies before comment creation/edit, share notes and profile creation/edit. Matching normalizes Unicode, whitespace, case and zero-width characters. This is a limited text filter; it is not image classification or a guarantee that all harmful content is detected. An operator must maintain effective rules and respond promptly to reports.
- New `INSTANCE_SUPPORT_URL`, `INSTANCE_PRIVACY_URL` and `INSTANCE_RULES_URL` accept HTTPS links and are returned by `/api/instance`. App Rules and support links open the actual published operator pages. No contact or legal identity is invented.
- Registration explicitly requires a rules/privacy checkbox. A safety-configured server also rejects registrations missing `acceptedRules: true`. This is a product acknowledgement, not a legal determination of valid consent or a durable consent ledger.
- Safety-configured communities reject new custom avatar uploads and profile avatar URLs because the current server has no image moderation pipeline. Existing avatar files require operator review/removal before release.
- **5.1.1 privacy/deletion:** Bundled `/privacy` is available before sign-in and from Settings. The old inaccurate privacy document was replaced with actual software data practices. Operator policies must supply legal identity, providers, retention, applicable rights and contact.
- Password-confirmed in-app account deletion removes associated live database records and uploads. Public password-confirmed deletion also works for suspended users, without granting a login session, with explicit confirmation and an IP rate limit. Last administrators can grant another active member administration from Settings before deleting their own account; this requires password reauthentication.
- Native discovery and startup require API v1, moderation and account-deletion capabilities plus `mobileSafetyConfigured`. Legacy communities are directed to upgrade/use their website. Previously verified communities can still open cached data offline. The selection cannot silently use nonexistent deletion/moderation APIs.
- There are no purchase or license routes. This app release describes a free community reader, without a new digital purchase flow.

## Required community configuration

Compose passes through these settings:

- `INSTANCE_SUPPORT_URL`: real operator contact page.
- `INSTANCE_PRIVACY_URL`: actual operator privacy policy.
- `INSTANCE_RULES_URL`: prohibited content, reporting, enforcement and contact policy.
- `CONTENT_FILTER_TERMS`: newline-separated prohibited phrases. Maintain appropriate rules for the community/languages; a placeholder term is not adequate production moderation.
- `FEATURES=social,export`; keep optional collab, announcements and Mastodon off until their content paths are moderated.
- `FEATURES` may include `digests` to expose existing server-generated digests. `DIGEST_ENABLED` controls scheduled generation separately. The native app only reads these digests; it does not expose generation or provider configuration. Operators remain responsible for disclosing AI providers and obtaining required permission for server-side processing.

The server only advertises `mobileSafetyConfigured` when all required URLs/filter terms exist and unsupported collab, announcements and Mastodon paths are disabled. Digest availability is a separate advertised feature, not a safety requirement. URL presence does not prove that a page is truthful or reachable; check published pages and the actual service before submission.

## Native privacy audit

Checked app Swift and installed Capacitor iOS/App/Share/tab-bar native source for UserDefaults/CFPreferences, filesystem timestamps/free-space, system uptime and related required-reason API usage. No direct calls were found in those source paths; the app's custom vault uses Keychain. Capacitor and CapacitorCordova ship `PrivacyInfo.xcprivacy` files declaring no tracking and empty required-reason/data collections. Do not invent required-reason codes absent a matching use case. This source search is not a binary privacy report: inspect the final Xcode archive's aggregated privacy report and all packaged SDK manifests/signatures before submission. Store privacy answers still need to disclose account identifiers, contact data, user content and reading activity sent to the community; empty SDK collection arrays do not mean the service collects no data.

`ITSAppUsesNonExemptEncryption=false` is currently set for standard platform/network encryption. Confirm the final package has no non-exempt custom cryptography. No camera/microphone/location/contacts permission prompts were added.

## Remaining submission evidence / operational decisions

1. Publish and verify actual support/privacy/rules pages; select an updated HTTPS review server, configure effective moderation filters, review existing media and give Apple working review credentials. Operator response staffing and retention must be real.
2. RSS/publisher images and arbitrary feed content remain a moderation/mature-content consideration. Phrase filtering of member text does not classify imported images or all publisher articles. The operator must establish an appropriate feed/content policy and hide mature content by default. Assess whether additional client/server controls are required for the intended public service before submitting.
3. Complete App Store privacy answers, age/content questionnaire (including UGC and web content), support URL, review notes, ownership/content rights and screenshots from the actual release. Do not claim kid suitability, physical-device accessibility results or unimplemented features.
4. Test device login, deletion, administrator transfer, offline/reconnect, reports/blocks and VoiceOver on physical iPhone/iPad. Check external policy links on-device. Public server upgrade/backup/restore and dependency release gates remain independent requirements.
5. App Store review may assess minimum functionality (4.2) despite native navigation, outgoing share, offline reader and community selection. Explain these implemented features; do not portray the whole reader as native UIKit.

## Validation

Workspace production build and seven community unit tests passed with the dependency upgrades. Browser tests passed unsupported discovery/saved-selection rejection, privacy availability, sign-in/vault isolation and native navigation/large-text regression. Disposable API tests cover filter enforcement, rules acknowledgement, supported instance metadata, disabled-AI generation, wrong-password rejection, suspended-account deletion, administrator transfer and existing moderation/session/deletion regression. The static digest-status route now precedes the dynamic digest-ID route; the integration test catches accidental route shadowing.

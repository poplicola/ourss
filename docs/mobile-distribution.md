# Building the ourss mobile apps

The shared React reader is bundled into Capacitor 8 iOS and Android projects under `mobile/ios` and `mobile/android`. The app works with any HTTPS ourss community—you don't need a custom build per community.

If you just want to use the app on iPhone or iPad, install [ourss from the App Store](https://apps.apple.com/us/app/id6754829020). This guide is for developers building from source.

## Local development

Prerequisites:

- Node.js 22+
- **iOS:** macOS with Xcode 16+ (uses Swift Package Manager, no CocoaPods)
- **Android:** JDK 21 and Android Studio / SDK platform 36

From the repository root:

```sh
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
npm run mobile:sync
npm run mobile:ios
# Or for Android:
npm run mobile:android
```

`npm run mobile:sync` builds `frontend/` and copies the bundle into both native projects. From there, run directly in Xcode or Android Studio.

## CI verification

`.github/workflows/mobile-check.yml` builds an unsigned iOS simulator app and an Android debug APK on pull requests and pushes to `main` touching `frontend/` or `mobile/`.

To run the native link unit tests locally:

```sh
npx tsx --test frontend/tests/native-links.test.ts
```

## Security boundaries

- `server.url` and `allowNavigation` are intentionally absent from `mobile/capacitor.config.ts`. Community servers never load remote executable code into the privileged app WebView.
- Android disables cleartext HTTP traffic and mixed content. Production communities must use HTTPS.
- `OurssCredentialVault` stores tokens in iOS Keychain (`AfterFirstUnlockThisDeviceOnly`) and Android Keystore-backed AES-GCM storage, with no fallback to `localStorage`.
- Article HTML is sanitized with DOMPurify before rendering and before saving offline.

## Custom URL scheme

Both native apps register the `ourss://` scheme for explicit community invitations and article links:

```text
ourss://open?community=https%3A%2F%2Freading.example.org&path=%2Fregister%3Finvite%3DCODE
ourss://open?community=https%3A%2F%2Freading.example.org&path=%2Farticle%2FARTICLE_ID
```

The parser allows only `/read`, `/article/:id`, `/post/:id`, `/u/:username`, and `/register?invite=CODE` over HTTPS without credentials or path traversal. The app displays the target community domain and asks for confirmation before switching servers.

## Icons

The icon source is `assets/icon.svg`. With `rsvg-convert` and ImageMagick installed, run `python3 scripts/generate-icons.py` to regenerate iOS, Android, and web icons.

## Navigation and offline storage

- Compact iOS widths use the native UIKit tab bar via `@capawesome/capacitor-tab-bar` (`frontend/src/lib/navigation.ts`). iPad and wide windows use the sidebar.
- Offline downloads and queued read/like changes are documented in [docs/client/offline.md](client/offline.md).
- Community discovery and server safety requirements are documented in [docs/client/communities.md](client/communities.md) and [docs/app-store-compliance.md](app-store-compliance.md).

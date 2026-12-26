# ourss User Guide

ourss is an RSS reader shared with your group. Everyone follows the feeds they want, and when someone shares a link or comments on a passage, the rest of the group sees it.

## Getting started

### Joining a community

1. Open your community's web address (or enter it in the [iPhone and iPad app](https://apps.apple.com/us/app/id6754829020)).
2. Click **Sign up** and enter the invitation code from your community admin.
3. Choose a username, email address, display name, and password (at least 8 characters).
4. Review the community rules and privacy policy, then create your account.

### The first-run welcome

The first time you open the reader, three short screens introduce the community, let you follow a handful of feeds (feeds others here already read, curated starter packs, or an OPML import), and show who else is in the group. You can skip at any point, or replay the welcome later by adding `?welcome=1` to `/read`.

## Reading articles

### Your inbox: Today, Recent, and Fading

ourss keeps your reading list calm by grouping new posts by age:

- **Today** — Articles published in the last 24 hours, with recent group shares pinned near the top.
- **Recent** — Articles from the past couple of days.
- **Fading** — Articles approaching a week old. After seven days, items move to the Archive automatically so unread counts don't pile up forever.

Use **All**, **Liked**, or **Archive** whenever you want to dig back into older pieces.

### Keyboard navigation

In the desktop web reader, move through articles with `j` and `k` (or arrow keys), open a piece, like it, or mark the current page read.

### Offline downloads

Click **Download** in any article toolbar to save a clean offline copy on your device. Open **Downloads** from your account menu to read without a connection. Read and like changes sync automatically when you're back online.

## Feeds, Discover, and Lenses

### Subscribing to feeds

- **Add a feed directly** — Click **Add feed** in the sidebar and paste any website URL or RSS/Atom feed URL (ourss auto-detects feeds from site homepages).
- **Discover** — Open **Discover** to browse curated independent blogs by topic and preview a feed's recent posts before subscribing.
- **Import OPML** — Bring your existing subscriptions from another reader under **Settings** or during onboarding.
- **Browser extension** — Use the Chrome extension in `browser-extension/` for one-click feed detection on any page.

### Lenses

Lenses are saved searches and topic filters across your feeds (for example, `repair OR woodworking OR workshop`). You can keep a Lens private or share it with your community so everyone can browse the same slice of reading.

## Talking about what you read

### Passage comments and margin notes

Highlight any sentence in an article to attach a comment directly to that passage. On wide screens, notes appear right in the margin beside the text, and on phones, highlights link straight to the thread. Members can reply one level deep so discussions stay focused on the sentence they're about.

### The Table (shared conversations)

Open **Table** (or **Friends**) to see every article and standalone web link your group has shared or commented on, newest conversation first.

- **Share an article** from the reader toolbar with a short note.
- **Share a one-off web link** from Table—even from a site nobody follows yet—and start a group discussion around it.
- Choose whether a share is visible only inside your community or also on your public share permalink and RSS feed.

### Following members

Visit any member's profile to follow them, see their public shares, or browse feeds they read.

## Mobile app (iPhone and iPad)

Install [ourss from the App Store](https://apps.apple.com/us/app/id6754829020) and enter your community's HTTPS address.

- On iPhone, switch between **Read**, **Table**, **Discover**, and **Me** from the bottom tab bar, and open the top-left drawer for feeds and Lenses.
- On iPad, use the full left sidebar.
- Allow notifications if your community operator has enabled iOS push alerts for replies and mentions.

You can also use ourss in any phone or tablet browser—no app install required.

## Safety, privacy, and your data

### Reporting and blocking

- Use **Report** on any member, share, or comment to alert community moderators.
- Use **Block** on a member's profile to stop interactions and hide their posts and comments from your signed-in views.

### Exporting your data

Open **Settings → Your data and devices** to:

- Download a full JSON export of your account, subscriptions, likes, shares, and comments.
- Export your feed subscriptions as OPML.
- Export liked or selected articles as an EPUB for an e-reader.

### Deleting your account

Open **Settings → Your data and devices → Delete my account** and confirm your password. Live account records are removed immediately. If you're the last administrator, transfer admin rights to another member first.

## Troubleshooting

- **Can't connect from the iOS app?** The app requires HTTPS plus configured community safety pages (`/support`, `/privacy`, `/rules`) and content filter terms on the server. Ask your community admin to check the [server installation guide](deployment/distribution.md).
- **Lost password?** Use **Forgot password** on the sign-in screen (if your server has email configured) or ask your community admin for help.
- **Found a bug?** Open an issue at [github.com/poplicola/ourss/issues](https://github.com/poplicola/ourss/issues).

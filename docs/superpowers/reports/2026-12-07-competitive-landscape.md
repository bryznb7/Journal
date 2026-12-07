# Competitive landscape (2026-12-07)

Research for the orchestrator handoff: what a person choosing a private journal would pick instead of Dearo, and where Dearo must match or beat them.
Facts from dayoneapp.com, journey.cloud and the App Store came through search summaries, because those hosts could not be fetched; export formats were checked against open-source importer code.
"?" means not verified.

## Feature matrix

| | Day One | Journey | Diarium | Apple Journal | Daylio | Journiv (self-hosted) | DailyTxT (self-hosted) | Dearo |
|---|---|---|---|---|---|---|---|---|
| Editor | Rich text and Markdown, checklists | Rich text (HTML) | Rich text | Rich text, inline images | Mood, activities, short note | Markdown | Markdown, live preview | Markdown Write and Read, 20 versions a day, conflict handling |
| Prompts and templates | Daily prompts, 50+ templates | 60+ coach programs (paid) | ? | Journaling suggestions | none | Prompts | Custom templates | Daily question, no templates |
| Media | Photo, video, audio, PDF, drawing | Photos, audio | Photos | Photos, video, audio | Photos? | Image, video, audio | Any file, encrypted | None |
| Mood and metadata | Location, weather, activity | Location, weather | Rating, tracker tags | Location, state of mind | Mood and activities (core) | Moods, location, weather, people | Tags, map | Tags; no mood or location |
| On this day | Yes | Yes? | ? | ? | ? | ? | ? | Yes |
| Calendar, stats, streaks | Calendar, map, streaks | Calendar | Calendar | Insights, streaks, map | Charts, streaks | Analytics | Calendar, heatmap, map | Calendar, week and year review |
| Offline and sync | Native apps; free plan syncs one device | Own cloud, Google Drive, or self-hosted sync | Local; sync through the user's own cloud | iCloud | Local, Drive or iCloud backup | Server, PWA | Server, PWA | Server; offline drafts and offline page |
| Import | JSON zip, CSV, text, Journey, Diaro, Apple Journal (not on web) | Day One, Evernote, Diaro, Daylio, Apple Journal | Day One, Journey, Diaro, Daylio, Evernote, Apple Journal | None | Own backup | Day One (unreliable), Daylio | None | None |
| Export | JSON zip with media, PDF, Markdown, printed book (iOS) | PDF (themes), DOCX, ePub | DOCX, HTML, JSON, TXT | Zip, PDF, print | CSV, PDF (paid) | PDF | HTML | JSON backup, Markdown |
| Encryption and lock | End-to-end by default; passcode lock | Optional end-to-end (turns off search) | Password, optional encryption | End-to-end in iCloud; Face ID lock | PIN | None | Per-user encryption at rest | TLS, two-factor; operator can read text; no app lock |
| Journals and sharing | Many journals, shared journals | Shared journals | ? | Several journals | none | Public publishing (paid) | Multi-user | One page a day; private |
| Platforms | iOS, Android, Mac, Windows, web | Every platform and web | Windows, Android, iOS, Mac | Apple only | iOS, Android | Web | Web | Web app (Play listing planned) |
| Price | Free; $49.99 and $74.99 a year tiers | $49.99 a year | One-time purchase per platform | Free | About $36 a year | Paid tier | Free | Free, self-hosted |

Dearo already beats most of them on version history, cross-device conflict handling, two-factor sign-in with a devices list, full JSON restore, multi-user self-hosting without a subscription, and quick-capture thoughts.

## What people complain about

1. Paywalls and price rises: Day One moved its AI into a $74.99 tier and legacy prices cannot be restored; Diarium is bought again on each platform.
2. Sync failures and lost entries: Day One's own known-issues page (March 2026) lists a sync error on web and Windows; a Journey user lost three years of entries.
3. Lock-in: weak import and export, no date-range PDF; Day One's web app has no import, and Journey warns imports can duplicate entries.
4. Privacy and trust: unease about ownership changes, AI features and third-party servers; where end-to-end encryption exists, a lost key loses the data and search stops working.
5. Platform limits: one synced device on Day One's free plan, Apple-only Journal, no web app for Daylio, nagging or unreliable reminders.

## Import formats

Day One JSON zip: one `<Journal>.json` per journal at the root with optional `photos/`, `videos/`, `audios/` and `pdfs/` folders; the top level is `{"metadata":{"version":"1.0"},"entries":[...]}`.
Each entry has `uuid`, `creationDate` and `modifiedDate` (ISO-8601 UTC), `timeZone` (IANA), `text` (Markdown with backslash escapes), `richText` (a JSON string), `tags`, `starred`, `location` and `weather`; media are linked from `text` as `dayone-moment://<identifier>`.
The local day comes from `creationDate` in `timeZone`, and Day One allows several entries a day, which must be merged into one page.
Sources: [dayone2md schema.go](https://github.com/kwo/dayone2md/blob/main/schema.go), [dayone-to-obsidian](https://github.com/kulapard/dayone-to-obsidian), [obsidian-day-one-importer](https://github.com/marcdonald/obsidian-day-one-importer/blob/main/src/import-json.ts).
Journey zip: one `<id>.json` per entry with media beside it; `date_journal` and `date_modified` are Unix milliseconds, `timezone` (sometimes `timeZone`), `text` is HTML in current versions, plus `tags` and `photos`.
Sources: [journey2dayone](https://github.com/alxhslm/journey2dayone/blob/main/journey2dayonejson.py), [miloshimself/journey2dayone](https://github.com/miloshimself/journey2dayone).

## Gaps, in priority order

Must have for a public launch:
1. Import from Day One, Journey and a folder of Markdown or text files (lock-in is the third complaint; every competitor sells on import). Size M for text only.
2. Print and PDF export of a date range, rendered in the browser so text never passes through a server renderer. Size S.
3. Passkey sign-in and an idle app lock for the installed app (Day One, Apple Journal, Daylio and Grid Diary all lock). Size M; a lock is not encryption, and offline drafts stay readable on the device.
4. Honest privacy wording (already decided in the launch roadmap: the operator can technically read text). Size S.

High value soon after:
5. Photos (images first): storage, the 40 MiB cap, the 50 MiB restore limit and EXIF location stripping. Size L.
6. Opt-in per-user encryption at rest, as DailyTxT does, which reverses the roadmap's "no application-level database encryption" decision and loses data on a password reset without a recovery key. Size L.
7. Mood check-in (a spec exists from 2026-11-07), health-adjacent data. Size M.
8. User templates beyond the daily question. Size S.

Nice to have: opt-in location and weather, single sign-on for self-hosters, a writing heatmap instead of a streak, shared journals, audio notes, local-only AI.

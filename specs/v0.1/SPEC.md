# Raycast Messages: Specification

A Raycast extension for reading and replying to Messages.app conversations, ported from the Alfred workflow in `../alfred-messages`, plus a command that pastes recent OTP codes. The primary host is **Tinycast**, so every feature must work there; Raycast compatibility comes from staying within the shared API surface.

Evidence behind these decisions is in [RESEARCH.md](RESEARCH.md).

## Goals

- Browse recent chats with contact names, open a thread, read the last 100 messages with a detail panel, and reply by typing and pressing Return.
- Paste an OTP code from a message received in the last 5 minutes, with one keystroke when there is only one.

## Non-goals

- Marking messages as read. "Open in Messages" opens the chat in Messages.app, which is what marks it read.
- Group-chat-specific UI (participant lists, group names, sending to groups). Data is keyed by chat so group messages never leak into 1:1 threads, but nothing else is built or tested for groups.
- Live updates or polling. Data reloads on launch, after sending, and on the Refresh action.
- Paging beyond 100 messages per thread.
- Starting a conversation with someone who has no chat yet.
- Publishing to the Raycast Store.

## Platform rules

- Pure TypeScript + React with `@raycast/api` only; no `@raycast/utils`.
- Only APIs in Tinycast's supported list (`../alfred-to-tinycast/RESEARCH.md` §1).
- Every external tool is called by absolute path: `/usr/bin/sqlite3`, `/usr/bin/osascript`, `/usr/bin/sips`, `/usr/bin/open`.
- Every dependency must bundle with `esbuild --platform=neutral`.
- No state is expected to survive between runs except `LocalStorage` and files under `environment.supportPath`.

## Preferences

- **Default country code** (`textfield`, required, e.g. `+1`): used to normalise contact numbers written without one. Description explains this.

## Permissions

- **Full Disk Access** for Tinycast (or Raycast). Without it `sqlite3` fails with "authorization denied" / "unable to open database". Show a failure toast "Full Disk Access required" with an action opening `x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles`.
- **Automation → Messages**, prompted by macOS on the first send.

## Data access

All reads go through one helper: spawn `/usr/bin/sqlite3 -json -readonly <db> <query>`, read stdout on `close`, parse JSON (empty stdout = `[]`), watchdog timeout 5 s. Values that come from the user (chat id) are integers validated in TS before being placed in SQL; no free text is ever interpolated.

### Message text

`message.text` if non-empty, else the decoded `attributedBody` (typedstream, as in RESEARCH §5). Strip `U+FFFC` (attachment placeholder) and trim.

Rows that are not real messages are excluded: `associated_message_type != 0` (tapbacks), `date_retracted != 0` (unsent), and rows with no text and no attachment.

### Dates

`message.date` (Apple-epoch nanoseconds) is converted in TS: `new Date((date / 1e9 + 978307200) * 1000)`. Displayed as `yyyy-MM-dd HH:mm` in the list.

### Contacts

On each launch, read every `AddressBook-v22.abcddb` under `~/Library/Application Support/AddressBook/Sources/` (missing or unreadable sources are skipped). Build a map from normalised handle → display name:

- **Phone:** keep a leading `+` and digits only. A number starting with a single `0` (not `00`) becomes default country code + rest without the `0`. `00` becomes `+`. A number without `+` or `0` is kept as digits and also tried with the default country code prepended.
- **Email:** lowercased.
- **Name:** `First Last`; if either part contains CJK, `LastFirst` with no space. Organisation if both are empty.
- Handles are normalised the same way before lookup. An unmatched handle shows as itself.

### Avatars

- **My Card:** the record with `ZCONTAINERWHERECONTACTISME` set (sources lacking that column have none). Several sources (e.g. iCloud and On My Mac) can each have one; the first whose photo loads wins, else the first. It is kept even without a phone or email. Each source's columns are read with `pragma_table_info` first, since they vary.
- **Photo:** `ZTHUMBNAILIMAGEDATA` with its leading `0x01` byte dropped (JPEG). A thumbnail starting with `0x02` is a 38-byte reference, not an image; then `ZIMAGEDATA` (same `0x01` + JPEG layout) is used. Sources without that column: the file `Sources/<id>/Images/<UUID>` matching the contact's `ZUNIQUEID` (UUID part, before `:`), if present.
- Written once to `supportPath/avatars/<ZUNIQUEID UUID>.jpg`, rewritten when the contact's `ZMODIFICATIONDATE` is newer than the file. Avatars of contacts that no longer exist are not cleaned up (small, harmless).
- **List icon:** the photo as a `data:image/jpeg;base64,…` URL (read once per run) with `mask: Image.Mask.Circle`. Not a file path: Tinycast draws file-path icons at 76% of the slot, like app icons, but `data:` URLs at full size (RESEARCH §4).
- **No photo:** an initials avatar: up to two initials (CJK names: the first character of the family name), white on a circle whose colour comes from a fixed palette by a hash of the contact (`ZUNIQUEID`, else its first handle), so all of a contact's handles share one avatar. Unmatched handle or no name → `Icon.Person`.
  - **Rendered by a Swift helper** when available: `swift/render-initials.swift`, compiled into `assets/render-initials` by `npm run build` (not committed). Usage: `render-initials <px> <text> <#rrggbb> <out.png> [...]`, printing `ok <path>` / `error <path> <reason>` per avatar. It sets the text with Core Text in the semibold system font, with Simplified Chinese as the language for CJK text (so macOS picks PingFang SC itself), and centres the glyphs' ink bounds (`CTLineGetImageBounds`), not the em box.
  - Called once per run of the Messages command with every contact avatar not yet cached; 128 px PNGs cached as `supportPath/avatars/initials/<hash of version + text + colour>.png`, passed as `data:` URLs.
  - **Fallback:** an SVG `data:` URL generated in TS when the helper is missing, not executable (the executable bit is restored with `chmod` first, for Raycast), or fails. Its text is placed at `x = 32 − 0.05 × font size` and baseline `y = 32 + 0.36 × font size` (RESEARCH §4).
- **Detail panel:** the photo as a `data:` URL is not used (the detail is about the message, not the sender).

### Pinyin

For names containing CJK, `keywords` holds toneless full pinyin per character group and the initials (`pinyin-pro`, loaded only for CJK strings).

## Commands

### Messages

A `List` of chats with at least one message in the last 3 months, newest first. One row per `chat.ROWID`.

- **Title:** contact name, else the handle. **Subtitle:** last message text (first line). **Accessories:** an unread dot (`Icon.Dot`, blue) when the last incoming message has `is_read = 0`, then the date of the last message. **Icon:** the contact's avatar. **Keywords:** handle, pinyin.
- **Actions:**
  - Show Messages (Return): pushes the thread.
  - Open in Messages (⌘O): opens the chat in Messages.app (`imessage://<handle>` for iMessage chats, `sms:<handle>` otherwise).
  - Copy Last Message (⌘C).
  - Refresh (⌘R).

### Thread (pushed view, not a command)

A `List` of the last 100 messages of the chat, newest first, `filtering={false}`. The search bar is the reply draft (placeholder "Type a reply…").

- **Title:** first line of the text with prefixes as in Alfred: `↩︎` reply, `🖼` image, `📎` other attachment, `⚠︎` not delivered (own message with `is_delivered = 0`). **Accessories:** an unread dot for unread incoming messages, then the time. **Icon:** your "My Card" avatar for own messages (photo or initials, as for any contact; `Icon.PersonCircle` in blue if there is none), the contact's avatar for incoming ones.
- **Detail panel** (`isShowingDetail`), toggled by Toggle Details (⌘D, to be checked against Tinycast's reserved shortcuts). The state is saved in `LocalStorage` so it persists across runs.
- **Actions** (first section depends on the draft):
  - Draft non-empty: Send "<draft>" (Return). Sends via AppleScript, clears the search bar, reloads the thread, shows a success toast. On failure: failure toast with the AppleScript error, draft kept.
  - Draft empty: Open Link (Return) when the body is a single URL, else Copy Message (Return).
  - Copy Message (⌘C), Open Attachment (⌘⇧O) and Show Attachment in Finder (⌘⇧F) when there is an attachment, Open in Messages (⌘O), Toggle Details (⌘D), Refresh (⌘R).
- **Empty thread:** a single row "No messages", with the same draft-dependent Send action.

#### Detail Markdown

1. If the message is a reply (`thread_originator_guid`) and the original is among the loaded messages: a single-level blockquote `> **Sender:** original text` (first paragraph only), then a blank line.
2. The body, Markdown-escaped, each line its own paragraph (no hard line breaks in Tinycast).
3. For each image attachment, on its own line: `![](data:image/jpeg;base64,…?raycast-width=…)`. HEIC/HEIF/TIFF are converted with `/usr/bin/sips -s format jpeg -Z 1200` into `supportPath/previews/<attachment guid>.jpg` (cached; reused if present). PNG/JPEG/GIF under 2 MB are embedded as-is; larger ones go through `sips -Z 1200` too.

#### Detail metadata

Sender (name and handle), date and time (`yyyy-MM-dd HH:mm:ss`), service (iMessage/SMS/RCS), status (Delivered / Not delivered / Read / Unread), each attachment's file name, type and size, and each URL found in the body as a `Metadata.Link`.

### Sending

`/usr/bin/osascript` with the script on stdin and recipient + text as `on run argv` arguments (never interpolated). Target the chat by `chat.guid` (`first chat whose id is <guid>`); if that fails, fall back to `participant <handle>` of the iMessage service, then the SMS service.

### Paste OTP Code

A single `view` command (a `no-view` command cannot show a list, and a second launched-only command would clutter root search).

1. Load incoming messages (`is_from_me = 0`) from all services received in the last 5 minutes, newest first. The list shows `isLoading` meanwhile.
2. Extract the best code per message with a scorer modelled on `selectOTP` (RESEARCH §5). Drop messages without a code. Deduplicate identical codes, keeping the newest.
3. **None:** empty view "No OTP code in the last 5 minutes".
   **One:** `closeMainWindow()`, `Clipboard.paste(code)`, then `showHUD("Pasted <code>")`. The window may flash briefly.
   **Several:** a `List`: title = code, subtitle = message text, accessories = sender + relative time. Return pastes the code the same way; ⌘C copies it.

## Error handling

- Permission errors: the Full Disk Access toast above, everywhere.
- Other `sqlite3` failures: failure toast with stderr's first line; the list shows an empty view with the same message.
- Contacts unreadable: continue with raw handles, no error.
- `sips` failure: omit the image from the detail, keep the attachment metadata.

## Project layout

```
package.json
src/
  messages.tsx          # Messages command (chat list)
  thread.tsx            # pushed thread view
  paste-otp.tsx         # Paste OTP Code
  lib/sqlite.ts         # spawn sqlite3, JSON, errors
  lib/db.ts             # chat and message queries, text decoding, dates
  lib/contacts.ts       # AddressBook reading, normalisation, pinyin keywords
  lib/avatars.ts        # photo extraction to supportPath, initials PNG (via helper) and SVG
swift/
  render-initials.swift # initials avatar renderer (Core Text), compiled into assets/
  lib/send.ts           # AppleScript sending
  lib/otp.ts            # code scorer
  lib/markdown.ts       # escaping, detail Markdown, image previews
```

## Build and install

Scripts as in `../alfred-to-tinycast/RESEARCH.md` §4, plus the Swift helper: `build` = `swiftc -O swift/render-initials.swift -o assets/render-initials && ray build -e dist` (run it outside the sandbox: `swiftc` writes caches under `/var/folders`), `dev` = `ray develop`. Install in Tinycast via Settings → Extensions → Install from Raycast; reinstall after every build.

## Before building the commands

Verify in Tinycast with a probe: `sqlite3` spawned from the extension can read `chat.db` once Tinycast has Full Disk Access; `osascript` to Messages.app prompts for Automation and sends; ⌘D and ⌘O reach the extension; a list icon given as an absolute file path (with `Image.Mask.Circle`) and as an SVG `data:` URL both render.

## Tests

Unit tests (no real data; synthetic handles and messages only) for: phone normalisation, initials and avatar colour, typedstream decoding (a synthetic blob), OTP scoring, Markdown escaping and line splitting.

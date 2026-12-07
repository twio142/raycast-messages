# Research

Findings behind [SPEC.md](SPEC.md), gathered on 2026-12-06 and 2026-12-07. General Tinycast and Raycast findings live in `../alfred-to-tinycast/RESEARCH.md`. This file only adds what is specific to Messages.

## 1. The Alfred workflow (`../alfred-messages`)

### Features

- **Chats** (Script Filter, `mode=chats`): one row per handle with a message in the last 3 months, newest first. Title is the contact name or the raw handle, subtitle the last message, unread chats get an unread icon. ⇧ "Mark as Read" (implemented by opening the chat in Messages.app), ⌘ "Send a Message".
- **Messages** (Script Filter, default mode): the last 100 messages for one handle. Prefixes: 􀄽 reply, 􀏅 image, 􀉢 other attachment, 􀁞 not delivered. Own messages get a "me" icon. A body that parses as a URL gets the URL action and Quick Look; attachments get Quick Look on the file. Large Type shows the quoted message above the reply. The typed query is the `arg`, so Return sends it as a reply. Empty thread shows "No Messages Found :/" (still sendable). A "Go Back" row returns to the chat list.
- Contact names with pinyin match strings (K3Pinyin) for Chinese names.

Sending and opening a chat in Messages.app live in the workflow's `info.plist`, not in the Swift repo.

### How it works

- Swift executable using SQLite.swift on `~/Library/Messages/chat.db`, `CNContactStore` for contacts.
- Message text is taken only from `HEX(message.attributedBody)`, decoded with the deprecated `NSUnarchiver`.
- Dates are converted to local-time strings inside SQL and parsed back.

### Things not to carry over

- **Contact matching by exact string.** Contact numbers only have spaces stripped, then are compared to handles. Handles are E.164 (`+<cc><number>`), contacts are stored as typed (local `0…` numbers, dashes, mixed spacing). On this Mac only 10 contact numbers match a handle exactly. [verified]
- **Grouping by handle instead of chat.** `getMessages` joins handle → `chat_handle_join` → every chat that handle is in, so a person's group-chat messages would appear in their 1:1 thread, and a reply goes to the 1:1 chat. Keying on `chat.ROWID` avoids it.
- **Ignoring `message.text`.** It is filled for all but 9 of 958 messages here. Use it, fall back to `attributedBody`.
- **"Mark as Read" naming.** Marking as read cannot be done reliably (writing to `chat.db` is not an option); opening the chat in Messages.app is what actually happens, so name it that.

## 2. `chat.db` on this Mac [verified]

- Readable with `/usr/bin/sqlite3 -readonly` (SQLite 3.54.0) when the calling app has Full Disk Access.
- Services: SMS 667, iMessage 257, RCS 34 messages. RCS is a separate `service` value and must be handled like SMS.
- `chat.style`: 45 = one-to-one (749 chats), 43 = group (11 chats, all with zero messages). Group chats exist in the schema but there is no data to test with.
- `message.date` is nanoseconds since 2001-01-01 UTC (Apple epoch, Unix offset 978307200).
- Relevant columns present: `text`, `attributedBody`, `is_from_me`, `is_read`, `is_delivered`, `service`, `thread_originator_guid`, `associated_message_type` (tapbacks), `part_count`, `date_edited`, `date_retracted`.
- SMS `filter_action` / `is_time_sensitive` are all 0 here, so they cannot be used to find OTP messages.

## 3. Contacts on this Mac [verified]

- The AddressBook SQLite databases are at `~/Library/Application Support/AddressBook/Sources/*/AddressBook-v22.abcddb` (8 sources, contacts spread over 4). Tables: `ZABCDRECORD` (`ZFIRSTNAME`, `ZLASTNAME`, `ZORGANIZATION`), `ZABCDPHONENUMBER` (`ZFULLNUMBER`, `ZOWNER`), `ZABCDEMAILADDRESS` (`ZADDRESS`, `ZOWNER`).
- Phone formats seen (digits masked): `+99 999 99999999`, `99999999999`, `+99 999-9999-9999`, `99999 99999`, … Handle formats: `+9999999999999` plus long numeric short codes and emails.
- Reading these files needs Full Disk Access, the same permission as `chat.db`, and no Contacts permission.
- **Contact photos**, two layouts:
  - Current schema: `ZABCDRECORD.ZTHUMBNAILIMAGEDATA` (24–130 KB) and `ZIMAGEDATA` (larger). Both blobs start with one `0x01` byte followed by a JPEG (`FFD8FFE0…`). One source has 8 contacts with photos.
  - One source has an older schema without `ZTHUMBNAILIMAGEDATA`; its photos are files in `Sources/<id>/Images/<UUID>` (19 files, 148×148 progressive JPEG). Presumably named by the record's `ZUNIQUEID`; not yet confirmed.
- **Tinycast image sources** [source: `Tinycast/Features/Extensions/UI/ExtensionImage.swift`, `Service/ExtensionIconCache.swift`]: list icons accept `http(s)` URLs, `data:` URLs (base64, including SVG), and absolute paths starting with `/` or `~`; `mask: "circle"` is honoured. Not yet tested. `getAvatarIcon` is from `@raycast/utils` and not available.

## 4. Tinycast specifics [source, docs]

- **Full Disk Access:** Tinycast checks for it but never requests it; the user grants it manually in System Settings → Privacy & Security → Full Disk Access. Child processes (`sqlite3`) run with Tinycast as the responsible app, so they should inherit it. [expected, to verify on first build]
- **No Contacts framework route:** Tinycast's `Info.plist` has no `NSContactsUsageDescription`, so anything that asks for Contacts permission on its behalf would fail. Reading the AddressBook databases sidesteps this.
- **AppleScript:** Tinycast declares `NSAppleEventsUsageDescription`; `osascript` via `child_process` shows the standard Automation prompt for Messages.app the first time.
- **`@raycast/utils` `executeSQL`** tries `node:sqlite`, then `spawn("sqlite3")` from `PATH`. Neither is safe in Tinycast (no `node:sqlite`; apps launched from the Dock lack the shell `PATH`). Spawn `/usr/bin/sqlite3 -json -readonly` directly.
- **Local images** only render as a `data:` URL on its own line (`../alfred-to-tinycast/RESEARCH.md` §2). HEIC must be converted first (`/usr/bin/sips -s format jpeg`).
- **`Clipboard.paste`** works; its `closeMainWindow` option is ignored.
- **Pinyin:** `pinyin-pro` is proven in Tinycast and replaces K3Pinyin.
- **Icon size** [source: `ExtensionIconCache.swift`, verified 2026-12-07]: icons loaded from a file path are fitted to 76% of the slot (`extent = 0.76`, as for app icons); `data:` URLs are drawn at full size ("the extension has sized it"). Contact photos and initials PNGs therefore go in as `data:` URLs.
- **SVG text placement** [verified 2026-12-07 from screenshots]: the SVG renderer ignores `dy` (and `dominant-baseline`), so text sat on the vertical centre and rode high; and centred text (`text-anchor="middle"`) lands about 0.05em right of centre, for Latin and CJK alike. Even with both corrected, centring the em box leaves some glyphs looking off (周 right-heavy, VP top-heavy), since each glyph's ink sits differently in its em box.
- **Exact centring** [verified 2026-12-07]: ImageMagick worked (render, `-trim` to the ink, composite at the centre) but needed Homebrew, PingFang's file (a downloadable asset at `/System/Library/AssetsV2/com_apple_MobileAsset_Font<N>/<hash>.asset/AssetData/PingFang.ttc`, folder names change with macOS updates) and a generated `type.xml` to pick face 3 (PingFang SC Regular; ImageMagick ignores a face index in a path). JXA (`osascript -l JavaScript`) could not create an `NSAttributedString` on this macOS. Kept instead: a Swift helper using Core Text, where `CTLineGetImageBounds` gives the ink bounds and the system font's fallback picks PingFang SC. hyperfine (warm): 11.6 ms for one Latin avatar, 14.1 ms for one Chinese avatar, 37.6 ms for 40; ~0.4 s on a cold first run.

## 5. Prior art: Raycast's official Messages extension

`raycast/extensions/extensions/messages` (author thomaslombart): Open Chat, My Latest Messages, Send Message, Unread Messages (menu bar), Paste Latest OTP Code.

- **Not reusable as a base for Tinycast:** contacts come from a Swift bridge (`import … from "swift:../../swift/contacts"`), Raycast-only; the database goes through `@raycast/utils` `executeSQL` (§4).
- **Worth borrowing:**
  - `selectOTP` in `src/helpers.ts`: scores every 4+ digit number by surrounding labels ("code", "verification", "is your … code", expiry like "10 min") and penalises "ending in", "account", "ref", "call", phone numbers. Their OTP command looks at the last 15 minutes, 50 messages, all services, and pastes the first hit.
  - `decodeHexString`: typedstream decoding of `attributedBody` in pure TS (find `0x01 0x2B`, read length-prefixed string, stop at `0x86 0x84`).
  - `sendMessage`: AppleScript `on run {recipientId, messageText}` (arguments, not string interpolation), trying `service type = iMessage` then `SMS`, or `first chat whose id is <guid>` for a known chat.

## Sources

- `../alfred-messages/Sources/Chat/*.swift`
- `../alfred-to-tinycast/RESEARCH.md`
- [raycast/extensions: messages](https://github.com/raycast/extensions/tree/main/extensions/messages), [imessage-2fa](https://github.com/raycast/extensions/tree/main/extensions/imessage-2fa)
- [raycast/utils `sql-utils.ts`](https://github.com/raycast/utils/blob/main/src/sql-utils.ts)
- [Tinycast: Permissions](https://tinycast.dev/docs/permissions), `Tinycast/Info.plist` in [abue-ammar/tinycast](https://github.com/abue-ammar/tinycast)

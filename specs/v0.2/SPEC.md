# Raycast Messages v0.2: Specification

Changes on top of [v0.1](../v0.1/SPEC.md). Everything not mentioned here stays as specified there.

## Goals

- Show reactions (tapbacks) on the message they react to, instead of hiding them.

## Non-goals

- Sending or removing reactions.
- Parsing reactions that arrive as plain SMS text from Android phones (`Liked "…"`, `Loved "…"`, localised variants). They stay ordinary messages: matching phrases in many languages is fragile.
- Sticker previews. A sticker reaction is shown as a sticker icon only.

## Data model

A reaction is its own row in `message` (RESEARCH v0.1 §2):

- `associated_message_type`:

  | Add  | Remove | Reaction                                       |
  | ---- | ------ | ---------------------------------------------- |
  | 2000 | 3000   | ❤️                                             |
  | 2001 | 3001   | 👍                                             |
  | 2002 | 3002   | 👎                                             |
  | 2003 | 3003   | 😂                                             |
  | 2004 | 3004   | ‼️                                             |
  | 2005 | 3005   | ❓                                             |
  | 2006 | 3006   | any emoji, taken from `associated_message_emoji` |
  | 2007 | 3007   | sticker (shown as `Icon.Sticker`-style icon or 🏷️) |

  Other values (e.g. 1000 for sticker placements, 4000 for polls) stay excluded as in v0.1.
- `associated_message_guid` names the target: `p:<part>/<guid>` or `bp:<guid>`. Strip the prefix up to and including the last `/` or `:` to get the target `message.guid`. The part index is ignored (one message row per target, as in v0.1).
- Sender: `is_from_me` → "Me"; otherwise the row's `handle_id` → handle → contact name, falling back to the handle.

On this Mac there are 4 reactions (2 × 2000, 2 × 2001), one over SMS, three with the `p:0/` prefix and one without a `/` [verified 2026-12-07].

### Resolving the current state

For each target message and each sender, take that sender's reaction rows ordered by `date` and replay them: an add (2000–2007) sets that reaction, the matching remove (3000–3007) clears it. Since iOS 17 a sender can hold only one reaction per message, so a new add replaces the previous one. The result is at most one reaction per sender per message.

## Loading

The thread query from v0.1 stays as is. After it, one more query loads every reaction row (`associated_message_type BETWEEN 2000 AND 3999`) of the same chat whose stripped target guid is among the 100 loaded message guids. Reaction rows outside the loaded messages are ignored. Resolution happens in TS (`lib/reactions.ts`).

## UI

### Thread list

- Reactions appear as one accessory before the date: the emojis of the current reactions, grouped and counted when more than one sender chose the same one (`❤️ 👍` or `❤️ 2 👍`). Tooltip: "Name: ❤️, Me: 👍".
- A message with no reactions has no extra accessory.

### Detail metadata

A **Reactions** label after Status, one entry per sender: `❤️ Jane`, `👍 Me`. Omitted when there are none.

## Tests

Synthetic data only:

- Target guid parsing for `p:0/<guid>`, `p:2/<guid>`, `bp:<guid>`, and a bare guid.
- Resolution: add; add then matching remove; add ❤️ then add 👍 by the same sender (replaces); two senders with the same emoji (count 2); a remove with no prior add (no-op); emoji reaction (2006) with `associated_message_emoji`.
- Accessory text grouping and ordering (first reacted first).

## Before building

Probe in Tinycast: a list accessory with emoji text and a `tooltip` renders, and colour emoji show in `List.Item.Detail.Metadata.Label` text.

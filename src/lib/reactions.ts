/** A reaction (tapback) row from `message`, as loaded by `loadReactions`. */
export interface ReactionRow {
  /** Raw `associated_message_guid`: `p:<part>/<guid>`, `bp:<guid>` or a bare guid. */
  target: string;
  /** `associated_message_type`: 2000–2007 add, 3000–3007 remove. */
  type: number;
  /** `associated_message_emoji`, used by 2006/3006. */
  emoji: string;
  date: Date;
  fromMe: boolean;
  /** Sender handle for incoming reactions; empty for own reactions. */
  handle: string;
}

/** The current reaction of one sender on one message. */
export interface Reaction {
  emoji: string;
  date: Date;
  fromMe: boolean;
  handle: string;
}

const EMOJI: Record<number, string> = {
  0: "❤️",
  1: "👍",
  2: "👎",
  3: "😂",
  4: "‼️",
  5: "❓",
  7: "🏷️",
};

/** Strips the `p:<part>/` or `bp:` prefix (up to and including the last `/` or `:`). */
export function targetGuid(raw: string): string {
  const cut = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf(":"));
  return raw.slice(cut + 1);
}

/** Emoji for an add or remove type, or `undefined` for other types (or a 2006 without an emoji). */
export function reactionEmoji(type: number, emoji = ""): string | undefined {
  const kind = type % 1000;
  if (type < 2000 || type >= 4000 || kind > 7) return undefined;
  if (kind === 6) return emoji || undefined;
  return EMOJI[kind];
}

/**
 * Replays reaction rows per target message and sender, ordered by date: an add sets that
 * sender's reaction (replacing any previous one), the matching remove clears it.
 * Returns the current reactions per target guid, first reacted first.
 */
export function resolveReactions(rows: ReactionRow[]): Map<string, Reaction[]> {
  const state = new Map<string, Map<string, Reaction & { type: number }>>();
  const sorted = [...rows].sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const row of sorted) {
    const emoji = reactionEmoji(row.type, row.emoji);
    if (!emoji) continue;
    const guid = targetGuid(row.target);
    const sender = row.fromMe ? "" : `h:${row.handle}`;
    let senders = state.get(guid);
    if (!senders) state.set(guid, (senders = new Map()));
    if (row.type < 3000) {
      senders.delete(sender);
      senders.set(sender, {
        type: row.type,
        emoji,
        date: row.date,
        fromMe: row.fromMe,
        handle: row.fromMe ? "" : row.handle,
      });
    } else {
      const current = senders.get(sender);
      if (
        current &&
        current.type === row.type - 1000 &&
        (current.type % 1000 !== 6 || !row.emoji || current.emoji === emoji)
      )
        senders.delete(sender);
    }
  }
  const result = new Map<string, Reaction[]>();
  for (const [guid, senders] of state) {
    const list = [...senders.values()]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map(({ emoji, date, fromMe, handle }) => ({
        emoji,
        date,
        fromMe,
        handle,
      }));
    if (list.length > 0) result.set(guid, list);
  }
  return result;
}

/** `❤️ 👍`, or `❤️ 2 👍` when several senders chose the same emoji; first reacted first. */
export function reactionsText(reactions: Reaction[]): string {
  const counts = new Map<string, number>();
  for (const r of reactions)
    counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1);
  return [...counts]
    .map(([emoji, count]) => (count > 1 ? `${emoji} ${count}` : emoji))
    .join(" ");
}

/** `Jane: ❤️, Me: 👍` */
export function reactionsTooltip(
  reactions: Reaction[],
  name: (reaction: Reaction) => string,
): string {
  return reactions.map((r) => `${name(r)}: ${r.emoji}`).join(", ");
}

/** `❤️ Jane, 👍 Me` */
export function reactionsDetail(
  reactions: Reaction[],
  name: (reaction: Reaction) => string,
): string {
  return reactions.map((r) => `${r.emoji} ${name(r)}`).join(", ");
}

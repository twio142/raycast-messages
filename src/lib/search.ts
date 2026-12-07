/** Text a chat can be found by in the chats list. */
export interface SearchFields {
  /** Contact name, or the handle when there is no contact. */
  name: string;
  /** Pinyin forms of the name. */
  keywords: string[];
  handle: string;
  /** Preview of the last message. */
  text: string;
}

/** Lowercase and strip diacritics, so "jose" finds "José". */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function isSubsequence(query: string, s: string): boolean {
  let i = 0;
  for (const ch of s) {
    if (ch === query[i]) i++;
    if (i === query.length) return true;
  }
  return false;
}

/**
 * Rank how well `query` matches a chat: lower is better, `undefined` is no
 * match. Every kind of name match outranks every other field.
 */
export function matchRank(
  query: string,
  fields: SearchFields,
): number | undefined {
  const q = normalize(query.trim());
  if (!q) return 0;
  const name = normalize(fields.name);
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.split(/[\s\-_.()]+/).some((word) => word.startsWith(q))) return 2;
  if (name.includes(q)) return 3;
  const compact = q.replace(/\s+/g, "");
  const keywords = fields.keywords.map(normalize);
  if (keywords.some((k) => k.startsWith(compact))) return 4;
  if (isSubsequence(compact, name.replace(/\s+/g, ""))) return 5;
  if (keywords.some((k) => k.includes(compact))) return 6;
  if (normalize(fields.handle).includes(q)) return 7;
  if (normalize(fields.text).includes(q)) return 8;
  return undefined;
}

/** Items matching `query`, best first; ties keep their input order. */
export function rankBy<T>(
  items: T[],
  query: string,
  fields: (item: T) => SearchFields,
): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => ({ item, rank: matchRank(query, fields(item)) }))
    .filter((r): r is { item: T; rank: number } => r.rank !== undefined)
    .sort((a, b) => a.rank - b.rank)
    .map((r) => r.item);
}

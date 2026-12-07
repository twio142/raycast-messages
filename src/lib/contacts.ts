import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  avatarColor,
  hasCJK,
  initials,
  initialsPngName,
  syncAvatars,
  syncInitialsPngs,
  type PhotoSource,
} from "./avatars.ts";
import { query } from "./sqlite.ts";

export const ADDRESS_BOOK_SOURCES = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "AddressBook",
  "Sources",
);

export interface Contact {
  name: string;
  /** Up to two initials for the generated avatar; empty when there is no name. */
  initials: string;
  /** Pinyin keywords for CJK names. */
  keywords: string[];
  /** Absolute path of the cached photo, if any. */
  photoPath?: string;
  /** Picks the initials avatar colour; the same for all of a contact's handles. */
  colorKey: string;
  /** Absolute path of the rendered initials PNG, if any (else the SVG is used). */
  initialsPath?: string;
}

export interface ContactBook {
  lookup(handle: string): Contact | undefined;
  readonly size: number;
  /** The "My Card" contact, if any source marks one. */
  readonly me?: Contact;
}

export const EMPTY_BOOK: ContactBook = { lookup: () => undefined, size: 0 };

// ---------------------------------------------------------------------------
// Normalisation

/** `+49`, `49`, `0049` → `+49`. Empty when there are no digits. */
export function normaliseCountryCode(code: string): string {
  const digits = code.replace(/\D/g, "").replace(/^00/, "");
  return digits ? `+${digits}` : "";
}

/**
 * Lookup keys for a phone number: a leading `+` and digits only.
 * - `+…` is kept as is; `00…` becomes `+…`.
 * - A single leading `0` (trunk prefix) is replaced by the default country code.
 * - Anything else is kept as digits and also tried with the country code and with a bare `+`.
 */
export function phoneKeys(raw: string, countryCode: string): string[] {
  // "+49 (0) 171 …": the bracketed trunk prefix is not dialled after a country code.
  const trimmed = raw.trim().replace(/^(\+\d+)\s*\(0\)/, "$1");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return [];
  if (trimmed.startsWith("+")) return [`+${digits}`];
  if (digits.startsWith("00")) return [`+${digits.slice(2)}`];
  const cc = normaliseCountryCode(countryCode);
  if (digits.startsWith("0"))
    return cc ? [`${cc}${digits.slice(1)}`] : [digits];
  const keys = [digits];
  if (cc) keys.push(`${cc}${digits}`);
  keys.push(`+${digits}`);
  return [...new Set(keys)];
}

export function isEmail(handle: string): boolean {
  return handle.includes("@");
}

/** Lookup keys for a Messages handle or a contact's phone/email. */
export function handleKeys(handle: string, countryCode: string): string[] {
  const value = handle.trim();
  if (!value) return [];
  if (isEmail(value)) return [value.toLowerCase()];
  return phoneKeys(value, countryCode);
}

/** `First Last`; `LastFirst` when either part is CJK; the organisation when both are empty. */
export function displayName(
  first: string | null,
  last: string | null,
  org: string | null,
): string {
  const f = (first ?? "").trim();
  const l = (last ?? "").trim();
  if (!f && !l) return (org ?? "").trim();
  if (hasCJK(f) || hasCJK(l)) return `${l}${f}`;
  return [f, l].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Pinyin

const HAN_RUN = /\p{Script=Han}+/gu;

type PinyinFn = (
  text: string,
  options: { toneType: "none"; type: "array" },
) => string[];

/** Toneless full pinyin and initials for every run of Han characters in `names`. */
export function pinyinKeywords(names: string[], pinyin: PinyinFn): string[] {
  const keywords = new Set<string>();
  for (const name of names) {
    for (const run of name.match(HAN_RUN) ?? []) {
      const syllables = pinyin(run, { toneType: "none", type: "array" })
        .map((s) =>
          s
            .toLowerCase()
            .replace(/[^a-zü]/g, "")
            .replace(/ü/g, "v"),
        )
        .filter(Boolean);
      if (syllables.length === 0) continue;
      keywords.add(syllables.join(""));
      keywords.add(syllables.map((s) => s[0]).join(""));
    }
  }
  return [...keywords];
}

// ---------------------------------------------------------------------------
// Loading

interface RecordRow {
  pk: number;
  first: string | null;
  last: string | null;
  org: string | null;
  uid: string | null;
  modified: number | null;
  hasThumb: number;
  /** 1 for the "My Card" record of this source. */
  isMe: number;
  phones: unknown;
  emails: unknown;
}

function recordQuery(has: { thumbnail: boolean; me: boolean }): string {
  return `
    SELECT r.Z_PK AS pk, r.ZFIRSTNAME AS first, r.ZLASTNAME AS last, r.ZORGANIZATION AS org,
      r.ZUNIQUEID AS uid, r.ZMODIFICATIONDATE AS modified,
      ${has.thumbnail ? "(r.ZTHUMBNAILIMAGEDATA IS NOT NULL OR r.ZIMAGEDATA IS NOT NULL)" : "0"} AS hasThumb,
      ${has.me ? "(r.ZCONTAINERWHERECONTACTISME IS NOT NULL)" : "0"} AS isMe,
      (SELECT json_group_array(p.ZFULLNUMBER) FROM ZABCDPHONENUMBER p
        WHERE p.ZOWNER = r.Z_PK AND p.ZFULLNUMBER IS NOT NULL) AS phones,
      (SELECT json_group_array(e.ZADDRESS) FROM ZABCDEMAILADDRESS e
        WHERE e.ZOWNER = r.Z_PK AND e.ZADDRESS IS NOT NULL) AS emails
    FROM ZABCDRECORD r
    WHERE length(r.ZFIRSTNAME) > 0 OR length(r.ZLASTNAME) > 0 OR length(r.ZORGANIZATION) > 0`;
}

async function readSource(database: string): Promise<RecordRow[]> {
  // Columns vary by source and schema version: older sources have no ZTHUMBNAILIMAGEDATA (their
  // photos live in Sources/<id>/Images), and some have no ZCONTAINERWHERECONTACTISME.
  const columns = new Set(
    (
      await query<{ name: string }>(
        database,
        "SELECT name FROM pragma_table_info('ZABCDRECORD')",
      )
    ).map((c) => c.name),
  );
  return query<RecordRow>(
    database,
    recordQuery({
      thumbnail: columns.has("ZTHUMBNAILIMAGEDATA"),
      me: columns.has("ZCONTAINERWHERECONTACTISME"),
    }),
  );
}

function stringList(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list)
    ? list.filter((v): v is string => typeof v === "string")
    : [];
}

export function listSourceDatabases(root = ADDRESS_BOOK_SOURCES): string[] {
  try {
    return fs
      .readdirSync(root)
      .map((id) => path.join(root, id, "AddressBook-v22.abcddb"))
      .filter((file) => fs.existsSync(file));
  } catch {
    return [];
  }
}

export interface LoadContactsOptions {
  countryCode: string;
  /** Write avatars to `supportPath/avatars`; omit to skip photos. */
  supportPath?: string;
  /** The extension's assets folder, holding the `render-initials` helper; omit to skip PNG initials. */
  assetsPath?: string;
  /** Compute pinyin keywords (loads `pinyin-pro` only when a CJK name exists). */
  pinyin?: boolean;
}

/**
 * Reads every AddressBook source and returns a book keyed by normalised handle.
 * Missing or unreadable sources are skipped; contacts are optional everywhere.
 */
export async function loadContacts(
  options: LoadContactsOptions,
): Promise<ContactBook> {
  const { countryCode, supportPath, assetsPath, pinyin = true } = options;
  const databases = listSourceDatabases();
  const perSource = await Promise.all(
    databases.map(async (database) => {
      try {
        return { database, rows: await readSource(database) };
      } catch {
        return { database, rows: [] as RecordRow[] };
      }
    }),
  );

  interface Entry {
    contact: Contact;
    keys: string[];
    uid: string;
    first: string;
    last: string;
  }
  const entries: Entry[] = [];
  const photoSources: PhotoSource[] = [];
  // Several sources (e.g. iCloud and On My Mac) can each mark a "My Card"; picked after photos load.
  const meCandidates: Contact[] = [];

  for (const { database, rows } of perSource) {
    for (const row of rows) {
      const name = displayName(row.first, row.last, row.org);
      if (!name) continue;
      const keys = [
        ...stringList(row.phones).flatMap((phone) =>
          phoneKeys(phone, countryCode),
        ),
        ...stringList(row.emails).map((email) => email.trim().toLowerCase()),
      ];
      const isMe = row.isMe === 1;
      // Contacts without a phone or email can't match a handle; keep the "My Card" anyway.
      if (keys.length === 0 && !isMe) continue;
      const uid = (row.uid ?? "").split(":")[0];
      const contact: Contact = {
        name,
        initials: initials(row.first ?? "", row.last ?? "", row.org ?? ""),
        keywords: [],
        colorKey: uid || keys[0] || name,
      };
      if (isMe) meCandidates.push(contact);
      entries.push({
        contact,
        keys,
        uid,
        first: row.first ?? "",
        last: row.last ?? "",
      });
      if (uid) {
        photoSources.push({
          database,
          pk: row.pk,
          uid,
          modified: row.modified,
          hasThumbnail: row.hasThumb === 1,
        });
      }
    }
  }

  if (pinyin && entries.some((e) => /\p{Script=Han}/u.test(e.contact.name))) {
    try {
      const { pinyin: toPinyin } = await import("pinyin-pro");
      for (const entry of entries) {
        if (!/\p{Script=Han}/u.test(entry.contact.name)) continue;
        entry.contact.keywords = pinyinKeywords(
          [entry.contact.name, entry.last, entry.first],
          toPinyin as unknown as PinyinFn,
        );
      }
    } catch {
      // Pinyin is a nicety; keep going without it.
    }
  }

  if (supportPath && photoSources.length > 0) {
    const photos = await syncAvatars(supportPath, photoSources);
    for (const entry of entries) {
      const photo = photos.get(entry.uid);
      if (photo) entry.contact.photoPath = photo;
    }
  }

  if (supportPath && assetsPath) {
    const needInitials = entries
      .map((e) => e.contact)
      .filter((c) => !c.photoPath && c.initials);
    const pngs = await syncInitialsPngs(
      supportPath,
      assetsPath,
      needInitials.map((c) => ({
        text: c.initials,
        color: avatarColor(c.colorKey),
      })),
    );
    for (const contact of needInitials) {
      contact.initialsPath = pngs.get(
        initialsPngName(contact.initials, avatarColor(contact.colorKey)),
      );
    }
  }

  const map = new Map<string, Contact>();
  for (const entry of entries) {
    for (const key of entry.keys) {
      if (!map.has(key)) map.set(key, entry.contact);
    }
  }

  return {
    size: entries.length,
    me: meCandidates.find((c) => c.photoPath) ?? meCandidates[0],
    lookup(handle: string) {
      for (const key of handleKeys(handle, countryCode)) {
        const contact = map.get(key);
        if (contact) return contact;
      }
      return undefined;
    },
  };
}

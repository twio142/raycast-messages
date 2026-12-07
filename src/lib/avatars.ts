import fs from "node:fs";
import path from "node:path";
import { appleSecondsToMs } from "./db.ts";
import { runProcess } from "./process.ts";
import { query, sqlInt } from "./sqlite.ts";

/** Background colours for initials avatars, picked by a hash of the handle. */
export const AVATAR_PALETTE = [
  "#E5484D",
  "#F76B15",
  "#FFB224",
  "#30A46C",
  "#12A594",
  "#0091FF",
  "#6E56CF",
  "#D6409F",
] as const;

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

export function hasCJK(text: string): boolean {
  return CJK.test(text);
}

/** FNV-1a, 32 bit. Stable across runs and hosts. */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function avatarColor(handle: string): string {
  return AVATAR_PALETTE[hashString(handle) % AVATAR_PALETTE.length];
}

function firstChar(text: string): string {
  const [char] = Array.from(text.trim());
  return char ?? "";
}

/**
 * Up to two initials. CJK names use the first character of the family name (or of the given name
 * if there is no family name). Latin names use given + family initials; organisations use the first
 * letters of their first two words. Empty when there is no name.
 */
export function initials(first: string, last: string, org = ""): string {
  first = first.trim();
  last = last.trim();
  if (hasCJK(first) || hasCJK(last)) return firstChar(last || first);
  if (first || last) {
    return [first, last]
      .filter(Boolean)
      .map(firstChar)
      .join("")
      .toLocaleUpperCase();
  }
  const words = org.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (hasCJK(words[0])) return firstChar(words[0]);
  return words.slice(0, 2).map(firstChar).join("").toLocaleUpperCase();
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** An SVG circle with initials, as a base64 `data:` URL. Undefined when there are no initials. */
export function initialsAvatar(
  text: string,
  handle: string,
): string | undefined {
  if (!text) return undefined;
  const size = Array.from(text).length > 1 ? 26 : 30;
  // macOS's SVG renderer ignores `dy` and `dominant-baseline`, so place the baseline explicitly:
  // centre + half the glyph height (cap height for Latin, ~0.36em; similar for CJK ideographs).
  const baseline = (32 + size * 0.36).toFixed(1);
  // Measured in Tinycast: centred text renders ~0.05em right of centre (Latin and CJK alike), so
  // pull it back.
  const centre = (32 - size * 0.05).toFixed(1);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
    `<circle cx="32" cy="32" r="32" fill="${avatarColor(handle)}"/>` +
    `<text x="${centre}" y="${baseline}" text-anchor="middle" fill="#FFFFFF" font-size="${size}" font-weight="600" ` +
    `font-family="-apple-system, 'Helvetica Neue', 'PingFang SC', sans-serif">${escapeXml(text)}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

// ---------------------------------------------------------------------------
// Contact photos

export interface PhotoSource {
  /** Path of the AddressBook database the record came from. */
  database: string;
  /** `Z_PK` of the record. */
  pk: number;
  /** UUID part of `ZUNIQUEID` (before `:`). */
  uid: string;
  /** `ZMODIFICATIONDATE`, Apple-epoch seconds. */
  modified: number | null;
  /** The record has `ZTHUMBNAILIMAGEDATA`. */
  hasThumbnail: boolean;
}

export function avatarDir(supportPath: string): string {
  return path.join(supportPath, "avatars");
}

function isFresh(file: string, modified: number | null): boolean {
  try {
    const stat = fs.statSync(file);
    return modified == null || stat.mtimeMs >= appleSecondsToMs(modified);
  } catch {
    return false;
  }
}

/** Drops the one-byte `0x01` prefix AddressBook stores before the JPEG data. */
export function stripThumbnailPrefix(data: Buffer): Buffer {
  return data.length > 0 && data[0] === 0x01 ? data.subarray(1) : data;
}

/** JPEG, PNG, HEIC/HEIF (ftyp box) or TIFF magic bytes. */
export function isImageData(data: Uint8Array): boolean {
  if (data.length < 12) return false;
  if (data[0] === 0xff && data[1] === 0xd8) return true;
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  )
    return true;
  if (
    data[4] === 0x66 &&
    data[5] === 0x74 &&
    data[6] === 0x79 &&
    data[7] === 0x70
  )
    return true;
  if (
    (data[0] === 0x49 && data[1] === 0x49) ||
    (data[0] === 0x4d && data[1] === 0x4d)
  )
    return true;
  return false;
}

/**
 * Makes sure `supportPath/avatars/<uid>.jpg` exists and is up to date for every record that has a
 * photo, and returns uid → absolute path. Thumbnail blobs are only read for missing or stale files.
 * Older sources without `ZTHUMBNAILIMAGEDATA` keep photos as `Sources/<id>/Images/<uid>`.
 */
export async function syncAvatars(
  supportPath: string,
  sources: PhotoSource[],
): Promise<Map<string, string>> {
  const dir = avatarDir(supportPath);
  const result = new Map<string, string>();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return result;
  }

  const staleByDb = new Map<string, PhotoSource[]>();
  for (const source of sources) {
    if (!source.uid || !/^[\w-]+$/.test(source.uid)) continue;
    const target = path.join(dir, `${source.uid}.jpg`);
    if (isFresh(target, source.modified)) {
      result.set(source.uid, target);
      continue;
    }
    if (source.hasThumbnail) {
      const list = staleByDb.get(source.database) ?? [];
      list.push(source);
      staleByDb.set(source.database, list);
      continue;
    }
    const imageFile = path.join(
      path.dirname(source.database),
      "Images",
      source.uid,
    );
    try {
      const data = fs.readFileSync(imageFile);
      // Some files in Images/ are small text references rather than pictures.
      if (!isImageData(data)) continue;
      fs.writeFileSync(target, data);
      result.set(source.uid, target);
    } catch {
      // No photo file for this record.
    }
  }

  await Promise.all(
    [...staleByDb].map(async ([database, list]) => {
      const byPk = new Map(list.map((s) => [s.pk, s]));
      const pks = list.map((s) => sqlInt(s.pk)).join(",");
      try {
        const rows = await query<{ pk: number; data: string }>(
          database,
          // A thumbnail starting with 0x02 is a reference to an image stored elsewhere, not the
          // image; the full picture is then often inline in ZIMAGEDATA (also 0x01 + JPEG).
          `SELECT Z_PK AS pk, CASE WHEN substr(ZTHUMBNAILIMAGEDATA, 1, 1) = x'01' THEN hex(ZTHUMBNAILIMAGEDATA) ELSE hex(ZIMAGEDATA) END AS data FROM ZABCDRECORD WHERE Z_PK IN (${pks})`,
        );
        for (const row of rows) {
          const source = byPk.get(row.pk);
          if (!source || !row.data) continue;
          const target = path.join(dir, `${source.uid}.jpg`);
          const data = stripThumbnailPrefix(Buffer.from(row.data, "hex"));
          if (!isImageData(data)) continue;
          try {
            fs.writeFileSync(target, data);
            result.set(source.uid, target);
          } catch {
            // Skip this photo.
          }
        }
      } catch {
        // Unreadable source: fall back to initials.
      }
    }),
  );
  return result;
}

// ---------------------------------------------------------------------------
// Initials as PNG via the bundled `render-initials` helper (swift/render-initials.swift), which
// centres the glyphs' real ink bounds with Core Text. The SVG above is the fallback.

export const INITIALS_RENDERER = "render-initials";
const INITIALS_PX = 128;
/** Bump when the helper's drawing changes, so cached PNGs are redrawn. */
const INITIALS_VERSION = "swift-1";

export function initialsPngName(text: string, color: string): string {
  const key = `${INITIALS_VERSION}\u0000${text}\u0000${color}`;
  return `${hashString(key).toString(16).padStart(8, "0")}.png`;
}

/** Paths reported as `ok <path>` by the helper. */
export function parseRendererOutput(stdout: string): Set<string> {
  const ok = new Set<string>();
  for (const line of stdout.split("\n")) {
    if (line.startsWith("ok ")) ok.add(line.slice(3));
  }
  return ok;
}

function executable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    // Raycast has been known to drop the executable bit on assets.
    try {
      fs.chmodSync(file, 0o755);
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Makes sure `supportPath/avatars/initials/<name>.png` exists for every `{ text, color }`, rendering
 * the missing ones in one run of the helper in `assetsPath`. Returns `initialsPngName` → absolute
 * path for those available; anything missing (no helper, a failed render) falls back to the SVG.
 */
export async function syncInitialsPngs(
  supportPath: string,
  assetsPath: string,
  avatars: { text: string; color: string }[],
): Promise<Map<string, string>> {
  const dir = path.join(avatarDir(supportPath), "initials");
  const result = new Map<string, string>();
  const missing: string[] = [];
  for (const { text, color } of avatars) {
    if (!text) continue;
    const name = initialsPngName(text, color);
    const file = path.join(dir, name);
    if (result.has(name)) continue;
    if (fs.existsSync(file)) {
      result.set(name, file);
    } else if (!missing.includes(file)) {
      missing.push(text, color, file);
    }
  }
  if (missing.length === 0) return result;

  const renderer = path.join(assetsPath, INITIALS_RENDERER);
  if (!executable(renderer)) return result;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const { stdout } = await runProcess(renderer, [
      String(INITIALS_PX),
      ...missing,
    ]);
    const ok = parseRendererOutput(stdout);
    for (let i = 2; i < missing.length; i += 3) {
      if (ok.has(missing[i])) result.set(path.basename(missing[i]), missing[i]);
    }
  } catch {
    // Helper failed or timed out: SVG fallback for the missing ones.
  }
  return result;
}

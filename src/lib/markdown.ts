import fs from "node:fs";
import path from "node:path";
import type { Attachment } from "./db.ts";
import { isImage } from "./db.ts";
import { runProcess } from "./process.ts";

const SIPS = "/usr/bin/sips";

/** Largest PNG/JPEG/GIF embedded as is; larger ones are scaled down with sips. */
export const MAX_EMBED_BYTES = 2 * 1024 * 1024;
/** `?raycast-width=` for images in the detail panel. */
export const PREVIEW_WIDTH = 320;

// ---------------------------------------------------------------------------
// Escaping

/** Escapes inline markers only, for text that never starts a line. */
export function escapeInline(text: string): string {
  return text.replace(/[\\`*_[\]~]/g, "\\$&");
}

/**
 * Escapes one line of plain text for Tinycast's line-based Markdown parser (and CommonMark).
 * Inline markers are escaped everywhere; block markers (headings, quotes, list items, rules,
 * tables, raw HTML) only at the start of the line, where they take effect.
 */
export function escapeMarkdownLine(line: string): string {
  let out = escapeInline(line);
  out = out.replace(/^(\s*)([#>|<+-])/, "$1\\$2");
  out = out.replace(/^(\s*\d+)([.)])(\s|$)/, "$1\\$2$3");
  return out;
}

/**
 * Plain text → Markdown paragraphs. Tinycast has no hard line breaks inside a paragraph,
 * so every non-empty line becomes its own paragraph.
 */
export function textToMarkdown(text: string): string {
  return text
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(escapeMarkdownLine)
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// URLs

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi;

export function extractUrls(text: string): string[] {
  const urls = (text.match(URL_PATTERN) ?? []).map((url) =>
    url.replace(/[.,;:!?)\]}>'"]+$/, ""),
  );
  return [...new Set(urls)];
}

/** The URL when the whole body is a single http(s) URL. */
export function singleUrl(text: string): string | undefined {
  const trimmed = text.trim();
  if (!/^\S+$/.test(trimmed)) return undefined;
  try {
    const url = new URL(trimmed);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host
      ? trimmed
      : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Detail Markdown

export interface QuotedMessage {
  sender: string;
  text: string;
}

/**
 * 1. A single-level quote of the replied-to message's first paragraph, if known.
 * 2. The body, one paragraph per line.
 * 3. Each image (`data:` URL) on its own line.
 */
export function detailMarkdown(
  body: string,
  options: { quote?: QuotedMessage; images?: string[] } = {},
): string {
  const parts: string[] = [];
  const { quote, images = [] } = options;
  if (quote) {
    const first =
      quote.text
        .split(/\r\n|\r|\n/)
        .map((l) => l.trim())
        .find(Boolean) ?? "";
    parts.push(`> **${escapeInline(quote.sender)}:** ${escapeInline(first)}`);
  }
  const text = textToMarkdown(body);
  if (text) parts.push(text);
  for (const image of images)
    parts.push(`![](${image}?raycast-width=${PREVIEW_WIDTH})`);
  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// Image previews

const NATIVE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

function extension(file: string): string {
  return path.extname(file).slice(1).toLowerCase();
}

export function previewPath(
  supportPath: string,
  attachment: Attachment,
): string {
  const id = (attachment.guid || path.basename(attachment.path)).replace(
    /[^\w.-]/g,
    "_",
  );
  return path.join(supportPath, "previews", `${id}.jpg`);
}

/**
 * A `data:` URL for an image attachment, or undefined when it can't be shown (not an image,
 * file not downloaded, sips failed). PNG/JPEG/GIF under 2 MB are embedded as is; everything else
 * (HEIC, HEIF, TIFF, large files) is converted once with sips into `supportPath/previews`.
 */
export async function imagePreview(
  attachment: Attachment,
  supportPath: string,
): Promise<string | undefined> {
  if (!isImage(attachment)) return undefined;
  let size: number;
  try {
    size = fs.statSync(attachment.path).size;
  } catch {
    return undefined;
  }

  const mime = NATIVE[extension(attachment.path)];
  if (mime && size <= MAX_EMBED_BYTES) {
    try {
      return `data:${mime};base64,${fs.readFileSync(attachment.path).toString("base64")}`;
    } catch {
      return undefined;
    }
  }

  const target = previewPath(supportPath, attachment);
  if (!fs.existsSync(target)) {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const result = await runProcess(
        SIPS,
        [
          "-s",
          "format",
          "jpeg",
          "-Z",
          "1200",
          attachment.path,
          "--out",
          target,
        ],
        {
          timeout: 15000,
        },
      );
      if (result.code !== 0 || !fs.existsSync(target)) return undefined;
    } catch {
      return undefined;
    }
  }
  try {
    return `data:image/jpeg;base64,${fs.readFileSync(target).toString("base64")}`;
  } catch {
    return undefined;
  }
}

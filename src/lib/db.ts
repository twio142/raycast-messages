import os from "node:os";
import path from "node:path";
import type { ReactionRow } from "./reactions.ts";
import { query, sqlInt } from "./sqlite.ts";

export const CHAT_DB = path.join(
  os.homedir(),
  "Library",
  "Messages",
  "chat.db",
);

/** Seconds between the Unix epoch and the Apple epoch (2001-01-01 UTC). */
const APPLE_EPOCH_OFFSET = 978307200;

export interface Attachment {
  guid: string;
  /** Absolute path, `~` expanded. */
  path: string;
  mime: string;
  uti: string;
  name: string;
  size: number;
}

export interface Chat {
  id: number;
  guid: string;
  /** `chat_identifier`: the other party's handle for one-to-one chats. */
  handle: string;
  service: string;
  isGroup: boolean;
  lastText: string;
  lastAttachments: Attachment[];
  lastDate: Date;
  unread: boolean;
}

export interface Message {
  id: number;
  guid: string;
  text: string;
  date: Date;
  fromMe: boolean;
  read: boolean;
  delivered: boolean;
  /** Own message that failed or was never sent. */
  failed: boolean;
  service: string;
  replyTo: string;
  /** Sender handle for incoming messages; empty for own messages. */
  handle: string;
  attachments: Attachment[];
}

export interface IncomingMessage {
  id: number;
  text: string;
  date: Date;
  handle: string;
  service: string;
}

// ---------------------------------------------------------------------------
// Dates

/** Converts `message.date` (Apple-epoch nanoseconds; seconds in very old databases) to a Date. */
export function appleToDate(value: number | null | undefined): Date {
  const n = Number(value ?? 0);
  const seconds = Math.abs(n) > 1e12 ? n / 1e9 : n;
  return new Date((seconds + APPLE_EPOCH_OFFSET) * 1000);
}

/** Converts a Date to Apple-epoch nanoseconds as an integer literal for SQL. */
export function dateToApple(date: Date): string {
  const seconds = Math.floor(date.getTime() / 1000) - APPLE_EPOCH_OFFSET;
  return (BigInt(seconds) * 1000000000n).toString();
}

/** Converts AddressBook `ZMODIFICATIONDATE` (Apple-epoch seconds, real) to Unix milliseconds. */
export function appleSecondsToMs(value: number | null | undefined): number {
  return ((value ?? 0) + APPLE_EPOCH_OFFSET) * 1000;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `yyyy-MM-dd HH:mm`, or `yyyy-MM-dd HH:mm:ss` with `seconds`, in local time. */
export function formatDate(date: Date, seconds = false): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${day} ${time}${seconds ? `:${pad(date.getSeconds())}` : ""}`;
}

export function relativeTime(date: Date, now = new Date()): string {
  const seconds = Math.max(
    0,
    Math.round((now.getTime() - date.getTime()) / 1000),
  );
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDate(date);
}

// ---------------------------------------------------------------------------
// Text

/**
 * Extracts the string from a typedstream `attributedBody` (given as hex, as returned by SQL `hex()`).
 *
 * Adapted from `decodeHexString` in Raycast's official Messages extension
 * (https://github.com/raycast/extensions/blob/main/extensions/messages/src/helpers.ts, MIT):
 * find the `0x01 0x2B` marker after the NSString class name, then read the length-prefixed
 * UTF-8 string. Unlike the original, the length prefix is decoded (one byte, or `0x81` + uint16 LE,
 * or `0x82` + uint32 LE) instead of trimming characters after decoding.
 */
export function decodeAttributedBody(hex: string | null | undefined): string {
  if (!hex) return "";
  const bytes = Buffer.from(hex, "hex");
  const nsString = indexOf(bytes, Buffer.from("NSString", "latin1"), 0);
  const marker = indexOf(
    bytes,
    Buffer.from([0x01, 0x2b]),
    nsString < 0 ? 0 : nsString,
  );
  if (marker < 0) return "";
  let i = marker + 2;
  if (i >= bytes.length) return "";
  let length = bytes[i++];
  if (length === 0x81) {
    if (i + 2 > bytes.length) return "";
    length = bytes[i] | (bytes[i + 1] << 8);
    i += 2;
  } else if (length === 0x82) {
    if (i + 4 > bytes.length) return "";
    length =
      (bytes[i] |
        (bytes[i + 1] << 8) |
        (bytes[i + 2] << 16) |
        (bytes[i + 3] << 24)) >>>
      0;
    i += 4;
  } else if (length >= 0x80) {
    return "";
  }
  if (i + length > bytes.length) return "";
  return bytes.subarray(i, i + length).toString("utf8");
}

function indexOf(
  haystack: Uint8Array,
  needle: Uint8Array,
  from: number,
): number {
  outer: for (
    let i = Math.max(0, from);
    i <= haystack.length - needle.length;
    i++
  ) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/** Strips the attachment placeholder (U+FFFC) and surrounding whitespace. */
export function cleanText(text: string): string {
  return text.replace(/￼/g, "").trim();
}

/** `message.text` if non-empty, else the decoded `attributedBody`. */
export function messageText(
  text: string | null | undefined,
  bodyHex: string | null | undefined,
): string {
  const plain = cleanText(text ?? "");
  return plain || cleanText(decodeAttributedBody(bodyHex));
}

export function firstLineOf(text: string): string {
  return (
    text
      .split("\n")
      .find((line) => line.trim())
      ?.trim() ?? ""
  );
}

// ---------------------------------------------------------------------------
// Queries

const ATTACHMENT_OK =
  "a.filename IS NOT NULL AND a.filename NOT LIKE '%.pluginPayloadAttachment'";

/** Rows that are real messages: no tapbacks, not unsent, some text or an attachment. */
function realMessage(m: string): string {
  return `IFNULL(${m}.associated_message_type, 0) = 0
    AND IFNULL(${m}.date_retracted, 0) = 0
    AND (length(${m}.text) > 0 OR ${m}.attributedBody IS NOT NULL OR EXISTS (
      SELECT 1 FROM message_attachment_join maj JOIN attachment a ON a.ROWID = maj.attachment_id
      WHERE maj.message_id = ${m}.ROWID AND ${ATTACHMENT_OK}))`;
}

function attachmentsJson(m: string): string {
  return `(SELECT json_group_array(json_object(
      'guid', a.guid, 'filename', a.filename, 'mime', a.mime_type, 'uti', a.uti,
      'name', a.transfer_name, 'size', a.total_bytes))
    FROM message_attachment_join maj JOIN attachment a ON a.ROWID = maj.attachment_id
    WHERE maj.message_id = ${m}.ROWID AND ${ATTACHMENT_OK})`;
}

interface RawAttachment {
  guid?: string | null;
  filename?: string | null;
  mime?: string | null;
  uti?: string | null;
  name?: string | null;
  size?: number | null;
}

export function expandHome(file: string): string {
  return file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
}

/** sqlite3 -json prints `json_group_array` results as a string; accept an array too. */
export function parseAttachments(value: unknown): Attachment[] {
  let list: unknown = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return (list as RawAttachment[])
    .filter((a) => a && typeof a.filename === "string" && a.filename)
    .map((a) => ({
      guid: a.guid ?? "",
      path: expandHome(a.filename as string),
      mime: a.mime ?? "",
      uti: a.uti ?? "",
      name: a.name || path.basename(a.filename as string),
      size: a.size ?? 0,
    }));
}

export function isImage(attachment: Attachment): boolean {
  return (
    attachment.mime.startsWith("image/") ||
    /\.(heic|heif|jpe?g|png|gif|tiff?|webp)$/i.test(attachment.path)
  );
}

interface ChatRow {
  id: number;
  guid: string;
  handle: string;
  service: string | null;
  style: number;
  date: number;
  text: string | null;
  body: string;
  attachments: unknown;
  unread: number;
}

export async function loadChats(now = new Date()): Promise<Chat[]> {
  const since = new Date(now);
  since.setMonth(since.getMonth() - 3);
  const sql = `
    WITH latest AS (
      SELECT cmj.chat_id AS chat_id, m.ROWID AS message_id, MAX(m.date) AS date
      FROM chat_message_join cmj JOIN message m ON m.ROWID = cmj.message_id
      WHERE m.date > ${dateToApple(since)} AND ${realMessage("m")}
      GROUP BY cmj.chat_id
    )
    SELECT c.ROWID AS id, c.guid AS guid, c.chat_identifier AS handle, c.service_name AS service,
      c.style AS style, l.date AS date, m.text AS text, hex(m.attributedBody) AS body,
      ${attachmentsJson("m")} AS attachments,
      IFNULL((SELECT m2.is_read = 0
        FROM chat_message_join j2 JOIN message m2 ON m2.ROWID = j2.message_id
        WHERE j2.chat_id = c.ROWID AND m2.is_from_me = 0 AND ${realMessage("m2")}
        ORDER BY m2.date DESC LIMIT 1), 0) AS unread
    FROM latest l
      JOIN chat c ON c.ROWID = l.chat_id
      JOIN message m ON m.ROWID = l.message_id
    ORDER BY l.date DESC`;
  const rows = await query<ChatRow>(CHAT_DB, sql);
  return rows.map((row) => ({
    id: row.id,
    guid: row.guid,
    handle: row.handle,
    service: row.service ?? "",
    isGroup: row.style === 43,
    lastText: messageText(row.text, row.body),
    lastAttachments: parseAttachments(row.attachments),
    lastDate: appleToDate(row.date),
    unread: row.unread === 1,
  }));
}

interface MessageRow {
  id: number;
  guid: string;
  text: string | null;
  body: string;
  date: number;
  fromMe: number;
  isRead: number;
  delivered: number;
  sent: number;
  error: number | null;
  service: string | null;
  replyTo: string | null;
  handle: string | null;
  attachments: unknown;
}

export const THREAD_LIMIT = 100;

export async function loadMessages(chatId: number): Promise<Message[]> {
  const sql = `
    SELECT m.ROWID AS id, m.guid AS guid, m.text AS text, hex(m.attributedBody) AS body, m.date AS date,
      m.is_from_me AS fromMe, m.is_read AS isRead, m.is_delivered AS delivered, m.is_sent AS sent,
      m.error AS error, m.service AS service, m.thread_originator_guid AS replyTo, h.id AS handle,
      ${attachmentsJson("m")} AS attachments
    FROM chat_message_join cmj
      JOIN message m ON m.ROWID = cmj.message_id
      LEFT JOIN handle h ON h.ROWID = m.handle_id
    WHERE cmj.chat_id = ${sqlInt(chatId)} AND ${realMessage("m")}
    ORDER BY m.date DESC
    LIMIT ${THREAD_LIMIT}`;
  const rows = await query<MessageRow>(CHAT_DB, sql);
  return rows
    .map((row) => {
      const fromMe = row.fromMe === 1;
      const delivered = row.delivered === 1;
      return {
        id: row.id,
        guid: row.guid,
        text: messageText(row.text, row.body),
        date: appleToDate(row.date),
        fromMe,
        read: row.isRead === 1,
        delivered,
        failed:
          fromMe && !delivered && ((row.error ?? 0) !== 0 || row.sent !== 1),
        service: row.service ?? "",
        replyTo: row.replyTo ?? "",
        handle: fromMe ? "" : (row.handle ?? ""),
        attachments: parseAttachments(row.attachments),
      };
    })
    .filter((message) => message.text || message.attachments.length > 0);
}

interface ReactionDbRow {
  target: string | null;
  type: number;
  emoji: string | null;
  date: number;
  fromMe: number;
  handle: string | null;
}

/** Reaction rows (2000–3999) in the chat whose target is one of `guids`, oldest first. */
export async function loadReactions(
  chatId: number,
  guids: string[],
): Promise<ReactionRow[]> {
  if (guids.length === 0) return [];
  const list = guids.map((g) => `'${g.replace(/'/g, "''")}'`).join(", ");
  // rtrim(g, <g without '/' and ':'>) keeps g up to its last '/' or ':'; the rest is the target guid.
  const sql = `
    SELECT * FROM (
      SELECT substr(m.associated_message_guid, length(rtrim(m.associated_message_guid,
          replace(replace(m.associated_message_guid, '/', ''), ':', ''))) + 1) AS target,
        m.associated_message_type AS type, m.associated_message_emoji AS emoji, m.date AS date,
        m.is_from_me AS fromMe, h.id AS handle
      FROM chat_message_join cmj
        JOIN message m ON m.ROWID = cmj.message_id
        LEFT JOIN handle h ON h.ROWID = m.handle_id
      WHERE cmj.chat_id = ${sqlInt(chatId)} AND m.associated_message_type BETWEEN 2000 AND 3999
    )
    WHERE target IN (${list})
    ORDER BY date`;
  const rows = await query<ReactionDbRow>(CHAT_DB, sql);
  return rows.map((row) => {
    const fromMe = row.fromMe === 1;
    return {
      target: row.target ?? "",
      type: row.type,
      emoji: row.emoji ?? "",
      date: appleToDate(row.date),
      fromMe,
      handle: fromMe ? "" : (row.handle ?? ""),
    };
  });
}

interface IncomingRow {
  id: number;
  text: string | null;
  body: string;
  date: number;
  handle: string | null;
  service: string | null;
}

/** Incoming messages from all services since `since`, newest first. */
export async function loadIncomingSince(
  since: Date,
  limit = 50,
): Promise<IncomingMessage[]> {
  const sql = `
    SELECT m.ROWID AS id, m.text AS text, hex(m.attributedBody) AS body, m.date AS date,
      h.id AS handle, m.service AS service
    FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id
    WHERE m.is_from_me = 0 AND m.date > ${dateToApple(since)}
      AND IFNULL(m.associated_message_type, 0) = 0 AND IFNULL(m.date_retracted, 0) = 0
    ORDER BY m.date DESC
    LIMIT ${sqlInt(limit)}`;
  const rows = await query<IncomingRow>(CHAT_DB, sql);
  return rows
    .map((row) => ({
      id: row.id,
      text: messageText(row.text, row.body),
      date: appleToDate(row.date),
      handle: row.handle ?? "",
      service: row.service ?? "",
    }))
    .filter((message) => message.text);
}

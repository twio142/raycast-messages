import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appleToDate,
  cleanText,
  dateToApple,
  decodeAttributedBody,
  formatDate,
  messageText,
  parseAttachments,
  relativeTime,
} from "../src/lib/db.ts";

/** Builds a synthetic typedstream NSAttributedString blob, as hex, around `text`. */
function typedstream(text: string, prefix: number[] = []): string {
  const utf8 = Buffer.from(text, "utf8");
  let length: Buffer;
  if (utf8.length < 0x80) {
    length = Buffer.from([utf8.length]);
  } else if (utf8.length < 0x10000) {
    length = Buffer.alloc(3);
    length[0] = 0x81;
    length.writeUInt16LE(utf8.length, 1);
  } else {
    length = Buffer.alloc(5);
    length[0] = 0x82;
    length.writeUInt32LE(utf8.length, 1);
  }
  const header = Buffer.concat([
    Buffer.from([0x04, 0x0b]),
    Buffer.from("streamtyped", "latin1"),
    Buffer.from([0x81, 0xe8, 0x03, 0x84, 0x01, 0x40, 0x84, 0x84, 0x84, 0x12]),
    Buffer.from(prefix),
    Buffer.from("NSAttributedString", "latin1"),
    Buffer.from([0x00, 0x84, 0x84, 0x08]),
    Buffer.from("NSObject", "latin1"),
    Buffer.from([0x00, 0x85, 0x92, 0x84, 0x84, 0x84, 0x08]),
    Buffer.from("NSString", "latin1"),
    Buffer.from([0x01, 0x94, 0x84, 0x01, 0x2b]),
  ]);
  const tail = Buffer.from([
    0x86, 0x84, 0x02, 0x69, 0x49, 0x01, 0x05, 0x92, 0x84, 0x84, 0x84,
  ]);
  return Buffer.concat([header, length, utf8, tail])
    .toString("hex")
    .toUpperCase();
}

describe("decodeAttributedBody", () => {
  it("decodes a short string", () => {
    assert.equal(
      decodeAttributedBody(typedstream("Hello there")),
      "Hello there",
    );
  });

  it("decodes multi-byte UTF-8", () => {
    const text = "Grüße 你好 👋";
    assert.equal(decodeAttributedBody(typedstream(text)), text);
  });

  it("decodes a 0x81 (uint16) length prefix", () => {
    const text = "x".repeat(300) + "\nend";
    assert.equal(decodeAttributedBody(typedstream(text)), text);
  });

  it("decodes a 0x82 (uint32) length prefix", () => {
    const text = "y".repeat(70000);
    assert.equal(decodeAttributedBody(typedstream(text)), text);
  });

  it("ignores a 0x01 0x2B pair before the NSString class name", () => {
    assert.equal(
      decodeAttributedBody(typedstream("Body", [0x01, 0x2b, 0x05])),
      "Body",
    );
  });

  it("returns empty for empty, invalid or truncated input", () => {
    assert.equal(decodeAttributedBody(""), "");
    assert.equal(decodeAttributedBody(null), "");
    assert.equal(decodeAttributedBody("DEADBEEF"), "");
    const full = typedstream("Truncated text");
    assert.equal(decodeAttributedBody(full.slice(0, full.length - 30)), "");
  });
});

describe("messageText", () => {
  it("prefers message.text", () => {
    assert.equal(messageText("Plain", typedstream("Rich")), "Plain");
  });

  it("falls back to attributedBody when text is empty", () => {
    assert.equal(messageText("", typedstream("Rich")), "Rich");
    assert.equal(messageText(null, typedstream("Rich")), "Rich");
  });

  it("strips U+FFFC and trims", () => {
    assert.equal(cleanText("￼  Look ￼\n"), "Look");
    assert.equal(messageText("￼", ""), "");
  });
});

describe("dates", () => {
  it("converts Apple-epoch nanoseconds", () => {
    assert.equal(appleToDate(0).toISOString(), "2001-01-01T00:00:00.000Z");
    assert.equal(
      appleToDate(1_000_000_000 * 86400).toISOString(),
      "2001-01-02T00:00:00.000Z",
    );
  });

  it("accepts Apple-epoch seconds from old databases", () => {
    assert.equal(appleToDate(86400).toISOString(), "2001-01-02T00:00:00.000Z");
  });

  it("converts a Date to an integer literal", () => {
    const date = new Date("2026-01-01T00:00:00Z");
    const literal = dateToApple(date);
    assert.match(literal, /^\d+000000000$/);
    assert.equal(
      appleToDate(Number(literal)).toISOString(),
      date.toISOString(),
    );
  });

  it("formats in local time", () => {
    const date = new Date(2026, 0, 2, 3, 4, 5);
    assert.equal(formatDate(date), "2026-01-02 03:04");
    assert.equal(formatDate(date, true), "2026-01-02 03:04:05");
  });

  it("formats relative times", () => {
    const now = new Date(2026, 0, 2, 12, 0, 0);
    assert.equal(
      relativeTime(new Date(now.getTime() - 20_000), now),
      "just now",
    );
    assert.equal(
      relativeTime(new Date(now.getTime() - 3 * 60_000), now),
      "3 min ago",
    );
    assert.equal(
      relativeTime(new Date(now.getTime() - 2 * 3600_000), now),
      "2 h ago",
    );
  });
});

describe("parseAttachments", () => {
  it("parses the JSON string sqlite3 returns and expands ~", () => {
    const json = JSON.stringify([
      {
        guid: "G1",
        filename: "~/Library/Messages/Attachments/aa/IMG_0001.HEIC",
        mime: "image/heic",
        uti: "public.heic",
        name: "IMG_0001.HEIC",
        size: 1234,
      },
      { guid: "G2", filename: null },
    ]);
    const [attachment, ...rest] = parseAttachments(json);
    assert.equal(rest.length, 0);
    assert.equal(attachment.guid, "G1");
    assert.ok(
      attachment.path.endsWith(
        "/Library/Messages/Attachments/aa/IMG_0001.HEIC",
      ),
    );
    assert.ok(!attachment.path.startsWith("~"));
    assert.equal(attachment.size, 1234);
  });

  it("tolerates null and bad JSON", () => {
    assert.deepEqual(parseAttachments(null), []);
    assert.deepEqual(parseAttachments("not json"), []);
    assert.deepEqual(parseAttachments("[]"), []);
  });
});

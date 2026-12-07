import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AVATAR_PALETTE,
  avatarColor,
  hashString,
  initials,
  initialsAvatar,
  initialsPngName,
  parseRendererOutput,
  isImageData,
  stripThumbnailPrefix,
} from "../src/lib/avatars.ts";

describe("initials", () => {
  it("uses given + family initials for Latin names", () => {
    assert.equal(initials("ada", "example"), "AE");
    assert.equal(initials("Ada", ""), "A");
    assert.equal(initials("", "Example"), "E");
  });

  it("uses the first character of the family name for CJK names", () => {
    assert.equal(initials("小明", "王"), "王");
    assert.equal(initials("", "王"), "王");
    assert.equal(initials("小明", ""), "小");
  });

  it("falls back to the organisation", () => {
    assert.equal(initials("", "", "example widget corp"), "EW");
    assert.equal(initials("", "", "示例公司"), "示");
  });

  it("is empty without a name", () => {
    assert.equal(initials("", "", ""), "");
  });

  it("does not split surrogate pairs", () => {
    assert.equal(initials("😀x", "y"), "😀Y");
  });
});

describe("avatarColor", () => {
  it("is deterministic and from the palette", () => {
    const handles = [
      "+15550100001",
      "+15550100002",
      "someone@example.com",
      "55501",
    ];
    for (const handle of handles) {
      assert.equal(avatarColor(handle), avatarColor(handle));
      assert.ok(
        (AVATAR_PALETTE as readonly string[]).includes(avatarColor(handle)),
      );
    }
  });

  it("spreads handles over several colours", () => {
    const colours = new Set(
      Array.from({ length: 40 }, (_, i) =>
        avatarColor(`+1555010${String(i).padStart(4, "0")}`),
      ),
    );
    assert.ok(colours.size >= 4);
  });

  it("hashes with FNV-1a", () => {
    assert.equal(hashString(""), 0x811c9dc5);
    assert.equal(hashString("a"), 0xe40c292c);
  });
});

describe("initialsAvatar", () => {
  it("returns an SVG data URL with the initials and colour", () => {
    const url = initialsAvatar("AE", "+15550100001");
    assert.ok(url?.startsWith("data:image/svg+xml;base64,"));
    const svg = Buffer.from(url!.split(",")[1], "base64").toString("utf8");
    assert.match(svg, /<svg [^>]*>/);
    assert.ok(svg.includes(">AE</text>"));
    assert.ok(svg.includes(`fill="${avatarColor("+15550100001")}"`));
  });

  it("escapes XML", () => {
    const svg = Buffer.from(
      initialsAvatar("<&", "x")!.split(",")[1],
      "base64",
    ).toString("utf8");
    assert.ok(svg.includes("&#60;&#38;"));
  });

  it("is undefined without initials", () => {
    assert.equal(initialsAvatar("", "+15550100001"), undefined);
  });
});

describe("thumbnail data", () => {
  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1,
  ]);

  it("drops the leading 0x01 byte", () => {
    assert.deepEqual(
      stripThumbnailPrefix(Buffer.concat([Buffer.from([0x01]), jpeg])),
      jpeg,
    );
    assert.deepEqual(stripThumbnailPrefix(jpeg), jpeg);
  });

  it("recognises image data and rejects text references", () => {
    assert.ok(isImageData(jpeg));
    assert.ok(
      !isImageData(
        Buffer.from("00000000-0000-0000-0000-000000000000", "latin1"),
      ),
    );
  });
});

describe("initialsPngName", () => {
  it("is stable and changes with text and colour", () => {
    const base = initialsPngName("AB", "#000000");
    assert.match(base, /^[0-9a-f]{8}\.png$/);
    assert.equal(initialsPngName("AB", "#000000"), base);
    assert.notEqual(initialsPngName("AC", "#000000"), base);
    assert.notEqual(initialsPngName("AB", "#000001"), base);
  });
});

describe("parseRendererOutput", () => {
  it("collects the paths reported ok, including ones with spaces", () => {
    const ok = parseRendererOutput(
      "ok /tmp/a b/1.png\nerror /tmp/2.png no glyphs\nok /tmp/3.png\n",
    );
    assert.deepEqual([...ok], ["/tmp/a b/1.png", "/tmp/3.png"]);
  });
});

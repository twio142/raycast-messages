import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  displayName,
  handleKeys,
  normaliseCountryCode,
  phoneKeys,
  pinyinKeywords,
} from "../src/lib/contacts.ts";

// All numbers, names and addresses below are synthetic.

describe("normaliseCountryCode", () => {
  it("accepts +, bare digits and 00", () => {
    assert.equal(normaliseCountryCode("+49"), "+49");
    assert.equal(normaliseCountryCode("49"), "+49");
    assert.equal(normaliseCountryCode("0049"), "+49");
    assert.equal(normaliseCountryCode(" +1 "), "+1");
    assert.equal(normaliseCountryCode(""), "");
  });
});

describe("phoneKeys", () => {
  it("keeps + numbers, stripping formatting", () => {
    assert.deepEqual(phoneKeys("+99 555 0100-2000", "+49"), ["+9955501002000"]);
    assert.deepEqual(phoneKeys("+1 (555) 010-0199", "+49"), ["+15550100199"]);
  });

  it("turns 00 into +", () => {
    assert.deepEqual(phoneKeys("0044 20 5550 0100", "+49"), ["+442055500100"]);
  });

  it("replaces a single leading 0 with the default country code", () => {
    assert.deepEqual(phoneKeys("0155 5010 0200", "+49"), ["+4915550100200"]);
    assert.deepEqual(phoneKeys("0155-5010-0200", "49"), ["+4915550100200"]);
  });

  it("drops a bracketed trunk 0 after a country code", () => {
    assert.deepEqual(phoneKeys("+49 (0) 155 5010 0200", "+1"), [
      "+4915550100200",
    ]);
  });

  it("tries numbers without + or 0 as is, with the country code, and with +", () => {
    assert.deepEqual(phoneKeys("555 0100 199", "+1"), [
      "5550100199",
      "+15550100199",
      "+5550100199",
    ]);
    assert.deepEqual(phoneKeys("55501", "+49"), [
      "55501",
      "+4955501",
      "+55501",
    ]);
  });

  it("returns nothing without digits", () => {
    assert.deepEqual(phoneKeys("n/a", "+49"), []);
  });

  it("matches a handle and a locally written contact number on a shared key", () => {
    const handle = handleKeys("+4915550100200", "+49");
    const contact = phoneKeys("0155 50100200", "+49");
    assert.ok(handle.some((key) => contact.includes(key)));
  });
});

describe("handleKeys", () => {
  it("lowercases emails", () => {
    assert.deepEqual(handleKeys("Someone@Example.COM", "+49"), [
      "someone@example.com",
    ]);
  });

  it("normalises phone handles like contact numbers", () => {
    assert.deepEqual(handleKeys("+15550100199", "+49"), ["+15550100199"]);
    assert.deepEqual(handleKeys("", "+49"), []);
  });
});

describe("displayName", () => {
  it("joins Latin names as First Last", () => {
    assert.equal(displayName("Ada", "Example", null), "Ada Example");
    assert.equal(displayName("Ada", null, "Org"), "Ada");
  });

  it("writes CJK names as LastFirst without a space", () => {
    assert.equal(displayName("小明", "王", null), "王小明");
    assert.equal(displayName("Ming", "王", null), "王Ming");
  });

  it("falls back to the organisation", () => {
    assert.equal(displayName(null, " ", "Example Corp"), "Example Corp");
    assert.equal(displayName(null, null, null), "");
  });
});

describe("pinyinKeywords", () => {
  // A stand-in for pinyin-pro, so the test needs no dependency.
  const table: Record<string, string> = { 王: "wáng", 小: "xiǎo", 明: "míng" };
  const fake = (text: string) =>
    Array.from(text).map((c) =>
      (table[c] ?? c).normalize("NFD").replace(/\p{M}/gu, ""),
    );

  it("returns full pinyin and initials per Han run", () => {
    const keywords = pinyinKeywords(["王小明", "王", "小明"], fake);
    assert.deepEqual(keywords, [
      "wangxiaoming",
      "wxm",
      "wang",
      "w",
      "xiaoming",
      "xm",
    ]);
  });

  it("ignores non-Han text", () => {
    assert.deepEqual(pinyinKeywords(["Ada Example"], fake), []);
  });
});

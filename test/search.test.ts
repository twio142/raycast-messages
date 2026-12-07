import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRank, rankBy, type SearchFields } from "../src/lib/search.ts";

function chat(name: string, rest: Partial<SearchFields> = {}): SearchFields {
  return { name, keywords: [], handle: "+10000000000", text: "", ...rest };
}

describe("matchRank", () => {
  it("ranks name matches from exact to fuzzy", () => {
    assert.equal(matchRank("anna", chat("Anna")), 0);
    assert.equal(matchRank("ann", chat("Anna Berg")), 1);
    assert.equal(matchRank("berg", chat("Anna Berg")), 2);
    assert.equal(matchRank("nna", chat("Anna Berg")), 3);
    assert.equal(matchRank("abg", chat("Anna Berg")), 5);
  });

  it("ignores case, diacritics and surrounding spaces", () => {
    assert.equal(matchRank("  JOSE ", chat("José")), 0);
  });

  it("matches pinyin keywords, with or without spaces", () => {
    const zhang = chat("张三", { keywords: ["zhangsan", "zs"] });
    assert.equal(matchRank("zhang san", zhang), 4);
    assert.equal(matchRank("zs", zhang), 4);
    assert.equal(matchRank("san", zhang), 6);
  });

  it("falls back to handle, then last message", () => {
    assert.equal(matchRank("555", chat("Bob", { handle: "+15551234" })), 7);
    assert.equal(matchRank("lunch", chat("Bob", { text: "Lunch?" })), 8);
    assert.equal(matchRank("xyz", chat("Bob")), undefined);
  });
});

describe("rankBy", () => {
  const items = [
    chat("Team", { text: "ask anna about it" }),
    chat("Annabel"),
    chat("Anna"),
    chat("Carl"),
  ];

  it("puts the exact name first, message-only matches last", () => {
    const names = rankBy(items, "anna", (c) => c).map((c) => c.name);
    assert.deepEqual(names, ["Anna", "Annabel", "Team"]);
  });

  it("keeps input order for ties and for an empty query", () => {
    const names = rankBy(items, "", (c) => c).map((c) => c.name);
    assert.deepEqual(names, ["Team", "Annabel", "Anna", "Carl"]);
    assert.deepEqual(
      rankBy([chat("Anna B"), chat("Anna A")], "anna", (c) => c).map(
        (c) => c.name,
      ),
      ["Anna B", "Anna A"],
    );
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  reactionsDetail,
  reactionsText,
  reactionsTooltip,
  resolveReactions,
  targetGuid,
  type Reaction,
  type ReactionRow,
} from "../src/lib/reactions.ts";

// Synthetic data only.

const GUID = "11111111-2222-3333-4444-555555555555";
const OTHER = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
const JANE = "+15555550101";
const JOHN = "john@example.com";

let clock = 0;
function row(
  type: number,
  sender: string,
  extra: Partial<ReactionRow> = {},
): ReactionRow {
  return {
    target: `p:0/${GUID}`,
    type,
    emoji: "",
    date: new Date(Date.UTC(2026, 0, 1) + ++clock * 1000),
    fromMe: sender === "",
    handle: sender,
    ...extra,
  };
}

function summary(rows: ReactionRow[], guid = GUID): string[] {
  return (resolveReactions(rows).get(guid) ?? []).map(
    (r) => `${r.fromMe ? "Me" : r.handle} ${r.emoji}`,
  );
}

describe("targetGuid", () => {
  const cases: [string, string][] = [
    [`p:0/${GUID}`, GUID],
    [`p:2/${GUID}`, GUID],
    [`bp:${GUID}`, GUID],
    [GUID, GUID],
  ];
  for (const [raw, expected] of cases) {
    it(raw, () => assert.equal(targetGuid(raw), expected));
  }
});

describe("resolveReactions", () => {
  it("add", () => {
    assert.deepEqual(summary([row(2000, JANE)]), [`${JANE} ❤️`]);
  });

  it("add then matching remove", () => {
    assert.deepEqual(summary([row(2001, JANE), row(3001, JANE)]), []);
    assert.equal(resolveReactions([row(2001, JANE), row(3001, JANE)]).size, 0);
  });

  it("a new add by the same sender replaces the previous one", () => {
    assert.deepEqual(summary([row(2000, ""), row(2001, "")]), ["Me 👍"]);
  });

  it("replays by date, not input order", () => {
    const add = row(2003, JANE);
    const remove = row(3003, JANE);
    assert.deepEqual(summary([remove, add]), []);
  });

  it("a remove that does not match the current reaction is ignored", () => {
    assert.deepEqual(summary([row(2000, JANE), row(3001, JANE)]), [
      `${JANE} ❤️`,
    ]);
  });

  it("two senders with the same emoji", () => {
    const reactions = resolveReactions([row(2000, JANE), row(2000, JOHN)]).get(
      GUID,
    );
    assert.equal(reactions?.length, 2);
    assert.equal(reactionsText(reactions ?? []), "❤️ 2");
  });

  it("a remove with no prior add is a no-op", () => {
    assert.deepEqual(summary([row(3000, JANE)]), []);
    assert.deepEqual(summary([row(3000, JANE), row(2002, JOHN)]), [
      `${JOHN} 👎`,
    ]);
  });

  it("emoji reaction (2006) uses associated_message_emoji", () => {
    assert.deepEqual(summary([row(2006, JANE, { emoji: "🎉" })]), [
      `${JANE} 🎉`,
    ]);
    assert.deepEqual(
      summary([
        row(2006, JANE, { emoji: "🎉" }),
        row(3006, JANE, { emoji: "🎉" }),
      ]),
      [],
    );
  });

  it("sticker reaction (2007)", () => {
    assert.deepEqual(summary([row(2007, JANE)]), [`${JANE} 🏷️`]);
  });

  it("ignores other associated types", () => {
    assert.equal(resolveReactions([row(1000, JANE), row(4000, JANE)]).size, 0);
  });

  it("groups by target guid, whatever the prefix", () => {
    const map = resolveReactions([
      row(2000, JANE, { target: `bp:${GUID}` }),
      row(2001, JANE, { target: OTHER }),
    ]);
    assert.equal(map.get(GUID)?.[0].emoji, "❤️");
    assert.equal(map.get(OTHER)?.[0].emoji, "👍");
  });
});

describe("reactionsText", () => {
  it("orders groups by first reaction and counts duplicates", () => {
    const reactions = resolveReactions([
      row(2000, JANE),
      row(2001, ""),
      row(2000, JOHN),
    ]).get(GUID) as Reaction[];
    assert.equal(reactionsText(reactions), "❤️ 2 👍");
  });

  it("single reactions are not counted", () => {
    const reactions = resolveReactions([row(2001, ""), row(2000, JANE)]).get(
      GUID,
    ) as Reaction[];
    assert.equal(reactionsText(reactions), "👍 ❤️");
  });

  it("a replaced reaction moves to the time of the new one", () => {
    const reactions = resolveReactions([
      row(2000, JANE),
      row(2001, ""),
      row(2002, JANE),
    ]).get(GUID) as Reaction[];
    assert.equal(reactionsText(reactions), "👍 👎");
  });

  it("is empty for no reactions", () => {
    assert.equal(reactionsText([]), "");
  });
});

describe("reactionsTooltip and reactionsDetail", () => {
  const reactions = resolveReactions([row(2000, JANE), row(2001, "")]).get(
    GUID,
  ) as Reaction[];
  const name = (r: Reaction) => (r.fromMe ? "Me" : "Jane");

  it("tooltip", () => {
    assert.equal(reactionsTooltip(reactions, name), "Jane: ❤️, Me: 👍");
  });

  it("detail", () => {
    assert.equal(reactionsDetail(reactions, name), "❤️ Jane, 👍 Me");
  });
});

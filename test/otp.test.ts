import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { otpCandidates, selectOTP } from "../src/lib/otp.ts";

// Synthetic messages only.

describe("selectOTP", () => {
  const cases: [string, string | null][] = [
    ["Your verification code is 482913. It expires in 10 minutes.", "482913"],
    ["482913 is your Example login code.", "482913"],
    ["Example: use 7741 to sign in. Questions? Call 0800 555 1234.", "7741"],
    ["Card ending in 4821 was charged. Code: 99123", "99123"],
    ["Your code is 123-456", "123456"],
    ["Your code: 5521 10 min", "5521"],
    ["Account 12345678 updated. Your one-time code is 6061", "6061"],
    ["Ref 20261231 confirmed", null],
    ["Call +1 555 0100 now", null],
    ["See you at 5", null],
    ["No digits at all", null],
    ["Order 2026 shipped", "2026"],
  ];
  for (const [text, expected] of cases) {
    it(`${JSON.stringify(text)} → ${expected}`, () => {
      assert.equal(selectOTP(text), expected);
    });
  }

  it("prefers a labelled code over an unlabelled number", () => {
    assert.equal(
      selectOTP("Order 99887766: your security code is 1234"),
      "1234",
    );
  });
});

describe("otpCandidates", () => {
  const at = (minutesAgo: number) =>
    new Date(Date.UTC(2026, 0, 1, 12, 0, 0) - minutesAgo * 60_000);

  it("drops messages without a code and deduplicates codes, keeping the newest", () => {
    const candidates = otpCandidates([
      { text: "Your code is 111111", handle: "55501", date: at(0) },
      { text: "Hello there", handle: "+15550100001", date: at(1) },
      { text: "Your code is 222222", handle: "55502", date: at(2) },
      { text: "Reminder: your code is 111111", handle: "55501", date: at(3) },
    ]);
    assert.deepEqual(
      candidates.map((c) => [c.code, c.handle, c.date]),
      [
        ["111111", "55501", at(0).getTime()],
        ["222222", "55502", at(2).getTime()],
      ],
    );
  });

  it("returns an empty list when nothing matches", () => {
    assert.deepEqual(
      otpCandidates([{ text: "Hi", handle: "55501", date: at(0) }]),
      [],
    );
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PREVIEW_WIDTH,
  detailMarkdown,
  escapeInline,
  escapeMarkdownLine,
  extractUrls,
  singleUrl,
  textToMarkdown,
} from "../src/lib/markdown.ts";

describe("escapeMarkdownLine", () => {
  it("escapes inline markers anywhere", () => {
    assert.equal(
      escapeMarkdownLine("a *b* _c_ `d` ~~e~~"),
      "a \\*b\\* \\_c\\_ \\`d\\` \\~\\~e\\~\\~",
    );
    assert.equal(
      escapeMarkdownLine("![](https://example.com/x.png)"),
      "!\\[\\](https://example.com/x.png)",
    );
    assert.equal(escapeMarkdownLine("back\\slash"), "back\\\\slash");
  });

  it("escapes block markers at the start of a line only", () => {
    assert.equal(escapeMarkdownLine("# not a heading"), "\\# not a heading");
    assert.equal(escapeMarkdownLine("> not a quote"), "\\> not a quote");
    assert.equal(escapeMarkdownLine("- not a list"), "\\- not a list");
    assert.equal(escapeMarkdownLine("+ not a list"), "\\+ not a list");
    assert.equal(escapeMarkdownLine("---"), "\\---");
    assert.equal(escapeMarkdownLine("| a | b |"), "\\| a | b |");
    assert.equal(escapeMarkdownLine("<img src=x>"), "\\<img src=x>");
    assert.equal(escapeMarkdownLine("1. not a list"), "1\\. not a list");
    assert.equal(escapeMarkdownLine("2) not a list"), "2\\) not a list");
    assert.equal(escapeMarkdownLine("a # b > c - d"), "a # b > c - d");
    assert.equal(escapeMarkdownLine("3.14 is pi"), "3.14 is pi");
  });

  it("leaves plain text alone", () => {
    assert.equal(escapeMarkdownLine("See you at 5, ok?"), "See you at 5, ok?");
  });
});

describe("escapeInline", () => {
  it("does not escape block markers", () => {
    assert.equal(escapeInline("+15550100001"), "+15550100001");
    assert.equal(escapeInline("*x*"), "\\*x\\*");
  });
});

describe("textToMarkdown", () => {
  it("makes every non-empty line its own paragraph", () => {
    assert.equal(
      textToMarkdown("one\ntwo\r\nthree\n\n\nfour"),
      "one\n\ntwo\n\nthree\n\nfour",
    );
  });

  it("escapes each line", () => {
    assert.equal(textToMarkdown("# a\n- b"), "\\# a\n\n\\- b");
  });

  it("trims and drops blank lines", () => {
    assert.equal(textToMarkdown("  \n  hi  \n "), "hi");
    assert.equal(textToMarkdown(""), "");
  });
});

describe("detailMarkdown", () => {
  it("puts a single-level quote of the first paragraph before the body", () => {
    const md = detailMarkdown("Sure\nsee you", {
      quote: { sender: "Ada", text: "\nLunch *today*?\n> more\nlater" },
    });
    assert.equal(md, "> **Ada:** Lunch \\*today\\*?\n\nSure\n\nsee you");
  });

  it("puts each image on its own line with a width", () => {
    const md = detailMarkdown("Look", {
      images: ["data:image/jpeg;base64,AAAA", "data:image/png;base64,BBBB"],
    });
    const w = `?raycast-width=${PREVIEW_WIDTH}`;
    assert.equal(
      md,
      `Look\n\n![](data:image/jpeg;base64,AAAA${w})\n\n![](data:image/png;base64,BBBB${w})`,
    );
  });

  it("handles an image-only message", () => {
    const md = detailMarkdown("", { images: ["data:image/gif;base64,R0"] });
    assert.equal(
      md,
      `![](data:image/gif;base64,R0?raycast-width=${PREVIEW_WIDTH})`,
    );
  });
});

describe("URLs", () => {
  it("detects a body that is a single URL", () => {
    assert.equal(
      singleUrl(" https://example.com/a?b=1 "),
      "https://example.com/a?b=1",
    );
    assert.equal(singleUrl("see https://example.com"), undefined);
    assert.equal(singleUrl("example.com"), undefined);
    assert.equal(singleUrl("ftp://example.com"), undefined);
  });

  it("extracts URLs without trailing punctuation", () => {
    assert.deepEqual(
      extractUrls(
        "Try https://example.com/x. Or (https://example.org/y), https://example.com/x",
      ),
      ["https://example.com/x", "https://example.org/y"],
    );
  });
});

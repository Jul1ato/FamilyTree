import { describe, test, expect } from "vitest";
import { parseBlocks, parseInline } from "../chat-markdown";

// The parser is the part worth pinning down; the JSX is a thin mapping
// over it. What matters most here is the NEGATIVE space — the syntax we
// deliberately do not honour has to survive as literal text.

describe("parseInline", () => {
  test("bold, italic and code", () => {
    expect(parseInline("a **b** c")).toEqual([
      { type: "text", value: "a " },
      { type: "bold", value: "b" },
      { type: "text", value: " c" },
    ]);
    expect(parseInline("*em*")).toEqual([{ type: "italic", value: "em" }]);
    expect(parseInline("`x`")).toEqual([{ type: "code", value: "x" }]);
  });

  test("bold wins over italic so **x** is not two italics", () => {
    expect(parseInline("**Jacobus**")).toEqual([{ type: "bold", value: "Jacobus" }]);
  });

  // Dutch names, column names and ids are full of underscores.
  test("underscores are literal, never italics", () => {
    expect(parseInline("first_name and van_Haaster")).toEqual([
      { type: "text", value: "first_name and van_Haaster" },
    ]);
  });

  test("plain text passes through untouched", () => {
    expect(parseInline("just a sentence")).toEqual([
      { type: "text", value: "just a sentence" },
    ]);
  });

  test("an unclosed marker stays literal rather than eating the rest", () => {
    expect(parseInline("2 * 3 = 6")).toEqual([{ type: "text", value: "2 * 3 = 6" }]);
  });
});

describe("parseBlocks", () => {
  test("bullets become one list", () => {
    const blocks = parseBlocks("- one\n- two");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("ul");
    expect(blocks[0]).toMatchObject({ items: [[{ value: "one" }], [{ value: "two" }]] });
  });

  test("numbered items become an ordered list", () => {
    const blocks = parseBlocks("1. first\n2. second");
    expect(blocks[0].type).toBe("ol");
  });

  test("a marker change splits one run into two lists", () => {
    const blocks = parseBlocks("- a\n1. b");
    expect(blocks.map((b) => b.type)).toEqual(["ul", "ol"]);
  });

  test("headings are their own block", () => {
    const blocks = parseBlocks("## Who they are\ntext");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "p"]);
  });

  test("a blank line separates paragraphs", () => {
    const blocks = parseBlocks("one\n\ntwo");
    expect(blocks.map((b) => b.type)).toEqual(["p", "p"]);
  });

  test("single newlines stay inside one paragraph", () => {
    const blocks = parseBlocks("line one\nline two");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: "p" });
    expect((blocks[0] as { lines: unknown[] }).lines).toHaveLength(2);
  });

  test("prose with no markdown at all is a single paragraph", () => {
    const blocks = parseBlocks("Jacobus was born in Wassenaar.");
    expect(blocks).toEqual([
      { type: "p", lines: [[{ type: "text", value: "Jacobus was born in Wassenaar." }]] },
    ]);
  });

  // The real answer from the screenshot that started this.
  test("a mixed answer parses into prose plus a list", () => {
    const blocks = parseBlocks(
      "In this tree, the oldest recorded person is:\n\n- **Jacobus van Haestrecht**, born **1450**."
    );
    expect(blocks.map((b) => b.type)).toEqual(["p", "ul"]);
    expect(blocks[1]).toMatchObject({
      items: [
        [
          { type: "bold", value: "Jacobus van Haestrecht" },
          { type: "text", value: ", born " },
          { type: "bold", value: "1450" },
          { type: "text", value: "." },
        ],
      ],
    });
  });

  test("empty input produces no blocks", () => {
    expect(parseBlocks("")).toEqual([]);
  });
});

import type { ReactNode } from "react";

// A deliberately small markdown subset for AI chat answers.
//
// The chat bubble rendered model output as plain text, which was fine
// while Anthropic answered — Claude follows the "write like a relative,
// not a database" instruction and mostly wrote prose. GPT formats far
// more assertively, so the moment the OpenAI fallback started serving
// real traffic the raw `**asterisks**` and `- dashes` showed up on
// screen. Rendering them is the right fix rather than forbidding them:
// when an answer is genuinely a list of people, a list is the honest
// shape for it.
//
// WHAT IS SUPPORTED, and why the list is short:
//   **bold**, *italic*, `code`, - bullets, 1. numbers, # headings.
//
// Everything else — links, images, tables, block quotes, raw HTML —
// renders as the literal characters the model typed. That is the safe
// failure direction on every axis: this output is untrusted text from a
// model that just read an archive record, so a model-authored <a href>
// or <img src> is a phishing and tracking surface we simply do not
// open. Nothing here uses dangerouslySetInnerHTML; every node below is
// a React element built from a string, so markup in the text cannot
// become markup on the page.
//
// `_underscore_` is NOT italic on purpose: this app is full of Dutch
// names, ids and column names (first_name, van_Haaster) that would
// otherwise turn into stray italics mid-sentence.

export type Inline =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "italic"; value: string }
  | { type: "code"; value: string };

export type Block =
  | { type: "p"; lines: Inline[][] }
  | { type: "ul"; items: Inline[][] }
  | { type: "ol"; items: Inline[][] }
  | { type: "heading"; inlines: Inline[] };

const BULLET_RE = /^\s{0,3}[-*•]\s+(.*)$/;
const NUMBER_RE = /^\s{0,3}\d+[.)]\s+(.*)$/;
const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*)$/;
// Bold before italic — otherwise `**x**` matches the italic arm twice.
const INLINE_RE = /(\*\*)(.+?)\1|(\*)([^*\n]+?)\3|`([^`\n]+)`/g;

/** Pure, exported for its own tests: the JSX below is a thin mapping
 *  over this, and the parsing is the part worth pinning down. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push({ type: "text", value: text.slice(last, start) });
    if (m[2] !== undefined) out.push({ type: "bold", value: m[2] });
    else if (m[4] !== undefined) out.push({ type: "italic", value: m[4] });
    else if (m[5] !== undefined) out.push({ type: "code", value: m[5] });
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out.length > 0 ? out : [{ type: "text", value: text }];
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");

  let paragraph: Inline[][] = [];
  let list: Inline[][] | null = null;
  let listType: "ul" | "ol" = "ul";

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "p", lines: paragraph });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list && list.length > 0) blocks.push({ type: listType, items: list });
    list = null;
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", inlines: parseInline(heading[1]) });
      continue;
    }

    const bullet = BULLET_RE.exec(line);
    const numbered = bullet ? null : NUMBER_RE.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const nextType: "ul" | "ol" = bullet ? "ul" : "ol";
      // A list that changes marker mid-run is two lists, not one.
      if (list && listType !== nextType) flushList();
      listType = nextType;
      if (!list) list = [];
      list.push(parseInline((bullet ? bullet[1] : numbered![1]).trim()));
      continue;
    }

    flushList();
    paragraph.push(parseInline(line));
  }

  flushParagraph();
  flushList();
  return blocks;
}

function renderInlines(inlines: Inline[], keyPrefix: string): ReactNode[] {
  return inlines.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.type) {
      case "bold":
        return (
          <strong key={key} className="font-semibold">
            {node.value}
          </strong>
        );
      case "italic":
        return <em key={key}>{node.value}</em>;
      case "code":
        return (
          <code key={key} className="rounded bg-neutral-100 px-1 py-0.5 text-[12px]">
            {node.value}
          </code>
        );
      default:
        return <span key={key}>{node.value}</span>;
    }
  });
}

/**
 * Model output → React nodes. The caller supplies the text colour and
 * size on a wrapper; everything here is structure only.
 */
export function renderChatMarkdown(text: string): ReactNode {
  const blocks = parseBlocks(text);

  return blocks.map((block, i) => {
    const key = `b${i}`;
    if (block.type === "heading") {
      return (
        <p key={key} className="font-semibold">
          {renderInlines(block.inlines, key)}
        </p>
      );
    }
    if (block.type === "ul" || block.type === "ol") {
      const ListTag = block.type === "ul" ? "ul" : "ol";
      return (
        <ListTag
          key={key}
          className={`space-y-0.5 pl-4 ${
            block.type === "ul" ? "list-disc" : "list-decimal"
          }`}
        >
          {block.items.map((item, j) => (
            <li key={`${key}-${j}`}>{renderInlines(item, `${key}-${j}`)}</li>
          ))}
        </ListTag>
      );
    }
    return (
      <p key={key} className="whitespace-pre-wrap">
        {block.lines.map((line, j) => (
          <span key={`${key}-${j}`}>
            {j > 0 ? "\n" : null}
            {renderInlines(line, `${key}-${j}`)}
          </span>
        ))}
      </p>
    );
  });
}

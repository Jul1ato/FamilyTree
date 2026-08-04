// Line tokenizer + tree builder.
//
// GEDCOM's grammar is one record per line:
//
//     <level> <delim> [<xref_ID> <delim>] <tag> [<delim> <line_value>]
//
// Everything here is a single linear pass with index walking — no regex is
// applied to attacker-controlled spans, so there is no input that makes
// this quadratic. Every cap below exists because an uploaded file is
// untrusted input that runs inside a 60-second serverless budget.
/** Real exporters break the spec's 255 far past any sane margin; this is
 *  the memory guard, not a conformance check. */
export const MAX_LINE_LENGTH = 32_768;
export const MAX_LINES = 3_000_000;
export const MAX_DEPTH = 32;
export const MAX_RECORDS = 500_000;
/** After CONC/CONT reassembly — a 1MB NOTE is already absurd. */
export const MAX_VALUE_LENGTH = 1_000_000;
/**
 * `@@` is GEDCOM's escape for a literal `@` inside a line value. Pointers
 * (`@I1@`) are left alone — they are matched before this runs.
 */
function unescapeValue(v) {
    return v.includes("@@") ? v.replace(/@@/g, "@") : v;
}
function isPointer(v) {
    return v.length >= 3 && v.startsWith("@") && v.endsWith("@") && !v.startsWith("@@");
}
/** Parse one physical line. Returns null when it is not a GEDCOM line. */
export function parseLine(raw, lineNo) {
    let i = 0;
    const n = raw.length;
    // Leading whitespace is illegal but common; skip it silently.
    while (i < n && (raw[i] === " " || raw[i] === "\t"))
        i++;
    if (i >= n)
        return null;
    // level
    const levelStart = i;
    while (i < n && raw[i] >= "0" && raw[i] <= "9")
        i++;
    if (i === levelStart)
        return null;
    const level = Number(raw.slice(levelStart, i));
    if (!Number.isFinite(level))
        return null;
    if (i >= n || (raw[i] !== " " && raw[i] !== "\t"))
        return null;
    while (i < n && (raw[i] === " " || raw[i] === "\t"))
        i++;
    // optional xref
    let xref = null;
    if (raw[i] === "@") {
        const close = raw.indexOf("@", i + 1);
        // `@@` at this position is a value, not an xref — but an xref can
        // never be empty, so the same check covers both.
        if (close > i + 1) {
            xref = raw.slice(i, close + 1);
            i = close + 1;
            while (i < n && (raw[i] === " " || raw[i] === "\t"))
                i++;
        }
    }
    // tag
    const tagStart = i;
    while (i < n && raw[i] !== " " && raw[i] !== "\t")
        i++;
    const tag = raw.slice(tagStart, i);
    if (!tag)
        return null;
    // value — exactly one delimiter is consumed; the rest is data, because
    // "  Amsterdam" with two spaces is a value that starts with a space.
    let value = "";
    if (i < n) {
        i++; // the single delimiter
        value = raw.slice(i);
    }
    return { level, xref, tag: tag.toUpperCase(), value, line: lineNo };
}
/**
 * Split on every line-ending shape a real file uses: LF, CRLF, CR, and the
 * mixed output of a file edited on two platforms.
 */
function splitLines(text) {
    return text.split(/\r\n|\n|\r/);
}
export function tokenize(text) {
    const warnings = [];
    const records = [];
    // Strip a decoded BOM: when the bytes were UTF-8 without our BOM branch
    // firing (e.g. nested inside a UTF-16 decode) it survives as U+FEFF and
    // would make the first line unparseable.
    if (text.charCodeAt(0) === 0xfeff)
        text = text.slice(1);
    const lines = splitLines(text);
    let sawTrailer = false;
    let sawHeader = false;
    let capped = false;
    // Stack of open nodes indexed by level.
    const stack = [];
    let lastLevel = -1;
    /** The node a CONC/CONT appends to — the most recent value-bearing node. */
    let concTarget = null;
    const total = Math.min(lines.length, MAX_LINES);
    if (lines.length > MAX_LINES) {
        warnings.push({ code: "cap_lines", params: { limit: MAX_LINES, seen: lines.length } });
    }
    for (let idx = 0; idx < total; idx++) {
        const rawLine = lines[idx];
        const lineNo = idx + 1;
        if (rawLine.length === 0)
            continue;
        if (rawLine.length > MAX_LINE_LENGTH) {
            warnings.push({
                code: "line_too_long",
                line: lineNo,
                params: { length: rawLine.length, limit: MAX_LINE_LENGTH },
            });
            continue;
        }
        const parsed = parseLine(rawLine, lineNo);
        if (!parsed) {
            // Blank-ish or garbage. Report once per line but keep going: a
            // truncated download should still yield everything before the cut.
            if (rawLine.trim() !== "") {
                warnings.push({
                    code: "line_malformed",
                    line: lineNo,
                    params: { snippet: rawLine.slice(0, 40) },
                });
            }
            continue;
        }
        // ── CONC / CONT ──────────────────────────────────────────────────
        //
        // CONC joins with NO separator (the classic corruption: exporters that
        // split mid-word rely on this, and a parser that adds a space silently
        // renames people). CONT is a hard newline.
        if (parsed.tag === "CONC" || parsed.tag === "CONT") {
            if (!concTarget) {
                warnings.push({ code: "line_malformed", line: lineNo, params: { tag: parsed.tag } });
                continue;
            }
            const addition = (parsed.tag === "CONT" ? "\n" : "") + unescapeValue(parsed.value);
            if (concTarget.value.length + addition.length > MAX_VALUE_LENGTH) {
                if (!capped) {
                    warnings.push({
                        code: "cap_value_length",
                        line: lineNo,
                        params: { limit: MAX_VALUE_LENGTH },
                    });
                    capped = true;
                }
                continue;
            }
            concTarget.value += addition;
            continue;
        }
        if (parsed.level === 0) {
            if (records.length >= MAX_RECORDS) {
                warnings.push({ code: "cap_records", params: { limit: MAX_RECORDS } });
                break;
            }
            if (parsed.tag === "TRLR") {
                sawTrailer = true;
                // Everything after the trailer is not part of the file.
                break;
            }
            if (parsed.tag === "HEAD")
                sawHeader = true;
        }
        // ── level validation ─────────────────────────────────────────────
        let level = parsed.level;
        if (level > lastLevel + 1 && lastLevel >= 0) {
            warnings.push({
                code: "level_jump",
                line: lineNo,
                params: { from: lastLevel, to: level, tag: parsed.tag },
            });
            // Lenient recovery: attach where the file *could* have meant, rather
            // than dropping the subtree.
            level = lastLevel + 1;
        }
        if (level > MAX_DEPTH) {
            warnings.push({ code: "cap_depth", line: lineNo, params: { limit: MAX_DEPTH } });
            continue;
        }
        const node = {
            tag: parsed.tag,
            xref: parsed.xref,
            value: isPointer(parsed.value) ? parsed.value : unescapeValue(parsed.value),
            children: [],
            line: lineNo,
        };
        if (level === 0) {
            records.push(node);
            stack.length = 0;
            stack[0] = node;
        }
        else {
            const parent = stack[level - 1];
            if (!parent) {
                // A level-1 line before any level-0 record. Nothing legitimate
                // produces this; skip rather than invent a container.
                warnings.push({ code: "line_malformed", line: lineNo, params: { tag: parsed.tag } });
                continue;
            }
            parent.children.push(node);
            stack.length = level;
            stack[level] = node;
        }
        lastLevel = level;
        concTarget = node;
    }
    if (!sawHeader)
        warnings.push({ code: "missing_header" });
    if (!sawTrailer)
        warnings.push({ code: "missing_trailer" });
    return { records, warnings, truncated: !sawTrailer, totalLines: total };
}
// ─── Re-serialization of unmapped subtrees ────────────────────────────
/**
 * Render a node back to GEDCOM text with its level rebased to `base`.
 * This is what gets archived in `import_records.raw`, so it must be a
 * faithful round-trip of everything we chose not to map — long values are
 * re-split into CONC/CONT by the serializer at export time.
 */
export function nodeToText(node, base = 0) {
    const out = [];
    const walk = (n, level) => {
        const parts = [String(level)];
        if (n.xref)
            parts.push(n.xref);
        parts.push(n.tag);
        // Values containing newlines are re-split so the archive stays
        // re-parseable; a bare newline inside a value would corrupt the level
        // structure of the archived fragment.
        const lines = n.value === "" ? [""] : n.value.split("\n");
        parts.push(lines[0]);
        out.push(parts.join(" ").trimEnd());
        for (let i = 1; i < lines.length; i++) {
            out.push(`${level + 1} CONT ${lines[i]}`.trimEnd());
        }
        for (const c of n.children)
            walk(c, level + 1);
    };
    walk(node, base);
    return out.join("\n");
}

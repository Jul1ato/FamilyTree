// Character-set detection and decoding.
//
// This is the single biggest source of silent corruption in GEDCOM
// interchange, for one reason: headers lie. `1 CHAR ANSEL` on a file that
// is plainly UTF-8 is normal, because the exporter wrote the header from a
// config field and the bytes from a different code path. So the rule here
// is: BOM beats declaration, byte evidence beats declaration, and every
// disagreement produces a warning rather than a silent choice.
//
// Never use File.text() upstream of this: the web spec defines it as UTF-8
// and it turns a UTF-16 file into mojibake without an error.
// ─── ANSEL ────────────────────────────────────────────────────────────
//
// ANSI/NISO Z39.47, the character set GEDCOM 5.5.1 mandates. Two things
// make it unlike every other 8-bit set:
//
//   1. 0xE0–0xFE are COMBINING diacritics that PRECEDE their base
//      character — the opposite of Unicode, where they follow. `0xE2 0x65`
//      is "é", not "´e".
//   2. 0xA0–0xCF are standalone graphic characters with no relationship to
//      Latin-1 at the same code points.
//
// Anything not in these tables is a warning with a line number, never a
// silent U+FFFD.
const ANSEL_GRAPHIC = {
    0xa1: "Ł", // Ł
    0xa2: "Ø", // Ø
    0xa3: "Đ", // Đ
    0xa4: "Þ", // Þ
    0xa5: "Æ", // Æ
    0xa6: "Œ", // Œ
    0xa7: "ʹ", // ʹ modifier prime (soft sign)
    0xa8: "·", // ·
    0xa9: "♭", // ♭
    0xaa: "®", // ®
    0xab: "±", // ±
    0xac: "Ơ", // Ơ
    0xad: "Ư", // Ư
    0xae: "ʼ", // ʼ modifier apostrophe (alif)
    0xb0: "ʻ", // ʻ ayn
    0xb1: "ł", // ł
    0xb2: "ø", // ø
    0xb3: "đ", // đ
    0xb4: "þ", // þ
    0xb5: "æ", // æ
    0xb6: "œ", // œ
    0xb7: "ʺ", // ʺ modifier double prime (hard sign)
    0xb8: "ı", // ı dotless i
    0xb9: "£", // £
    0xba: "ð", // ð
    0xbc: "ơ", // ơ
    0xbd: "ư", // ư
    0xc0: "°", // °
    0xc1: "ℓ", // ℓ
    0xc2: "℗", // ℗
    0xc3: "©", // ©
    0xc4: "♯", // ♯
    0xc5: "¿", // ¿
    0xc6: "¡", // ¡
    // 0xC7/0xC8 are GEDCOM 5.5.1's documented additions to Z39.47, present
    // because German and euro-era files need them.
    0xc7: "ß", // ß
    0xc8: "€", // €
    0xcd: "e", // e (used by some exporters as a spacing filler)
    0xce: "o", // o
    0xcf: "ß", // ß (alternate encoding seen in the wild)
};
const ANSEL_COMBINING = {
    0xe0: "̉", // hook above
    0xe1: "̀", // grave
    0xe2: "́", // acute
    0xe3: "̂", // circumflex
    0xe4: "̃", // tilde
    0xe5: "̄", // macron
    0xe6: "̆", // breve
    0xe7: "̇", // dot above
    0xe8: "̈", // diaeresis
    0xe9: "̌", // caron
    0xea: "̊", // ring above
    0xeb: "︠", // ligature left half
    0xec: "︡", // ligature right half
    0xed: "̕", // comma above right
    0xee: "̋", // double acute
    0xef: "̐", // candrabindu
    0xf0: "̧", // cedilla
    0xf1: "̨", // ogonek
    0xf2: "̣", // dot below
    0xf3: "̤", // double dot below
    0xf4: "̥", // ring below
    0xf5: "̳", // double underscore
    0xf6: "̲", // underscore
    0xf7: "̦", // comma below
    0xf8: "̜", // left half ring below
    0xf9: "̮", // breve below
    0xfa: "︢", // double tilde left half
    0xfb: "︣", // double tilde right half
    0xfe: "̓", // comma above
};
/**
 * Decode ANSEL. Combining marks are buffered and emitted AFTER the base
 * character, then NFC-normalized so "e" + U+0301 becomes a single "é" —
 * which is what every downstream comparison (dedupe, place matching,
 * round-trip equality) assumes.
 */
export function decodeAnsel(buf, warnings) {
    const out = [];
    let pending = "";
    let line = 1;
    for (let i = 0; i < buf.length; i++) {
        const b = buf[i];
        if (b === 0x0a)
            line++;
        if (b < 0x80) {
            out.push(String.fromCharCode(b));
            if (pending) {
                out.push(pending);
                pending = "";
            }
            continue;
        }
        const combining = ANSEL_COMBINING[b];
        if (combining !== undefined) {
            // Multiple diacritics stack in source order; Unicode wants them in
            // the same order after the base, so append rather than prepend.
            pending += combining;
            continue;
        }
        const graphic = ANSEL_GRAPHIC[b];
        if (graphic !== undefined) {
            out.push(graphic);
            if (pending) {
                out.push(pending);
                pending = "";
            }
            continue;
        }
        warnings.push({
            code: "encoding_ansel_unknown_byte",
            line,
            params: { byte: `0x${b.toString(16).toUpperCase()}` },
        });
        // Preserved as an unmistakable placeholder rather than dropped: data
        // preservation is absolute, and a visible marker is findable later.
        out.push("�");
        if (pending) {
            out.push(pending);
            pending = "";
        }
    }
    // A file that ends mid-sequence leaves a diacritic with no base.
    if (pending)
        out.push(pending);
    return out.join("").normalize("NFC");
}
// ─── Detection ────────────────────────────────────────────────────────
function hasBom(buf, bytes) {
    if (buf.length < bytes.length)
        return false;
    return bytes.every((b, i) => buf[i] === b);
}
/**
 * UTF-8 validity check over the first slice. Cheap, and decisive: a byte
 * sequence that is valid multi-byte UTF-8 is essentially never accidental
 * ANSEL or CP1252.
 */
function looksLikeUtf8(buf) {
    let sawMultibyte = false;
    const limit = Math.min(buf.length, 64 * 1024);
    let i = 0;
    while (i < limit) {
        const b = buf[i];
        if (b < 0x80) {
            i++;
            continue;
        }
        let need;
        if (b >= 0xc2 && b <= 0xdf)
            need = 1;
        else if (b >= 0xe0 && b <= 0xef)
            need = 2;
        else if (b >= 0xf0 && b <= 0xf4)
            need = 3;
        else
            return { valid: false, sawMultibyte };
        // A truncated sequence at the slice boundary is not evidence of
        // invalidity — stop rather than misjudge the whole file on it.
        if (i + need >= limit)
            break;
        for (let k = 1; k <= need; k++) {
            const c = buf[i + k];
            if (c < 0x80 || c > 0xbf)
                return { valid: false, sawMultibyte };
        }
        sawMultibyte = true;
        i += need + 1;
    }
    return { valid: true, sawMultibyte };
}
/**
 * Distinguish ANSEL from CP1252 when the header does not settle it.
 * The tell is the combining range: ANSEL puts its diacritics at 0xE0–0xFE,
 * where CP1252 puts common accented lowercase letters (à á â ã ä å…). In
 * Western-European text 0xC0–0xDF (uppercase accents in CP1252) appears
 * far less often than 0xE0–0xFE, so a file with high-byte traffic but
 * essentially none in 0xC0–0xDF reads as ANSEL.
 */
function highByteProfile(buf) {
    const limit = Math.min(buf.length, 256 * 1024);
    let high = 0;
    let combining = 0;
    let graphic = 0;
    for (let i = 0; i < limit; i++) {
        const b = buf[i];
        if (b < 0x80)
            continue;
        high++;
        if (b >= 0xe0 && b <= 0xfe)
            combining++;
        if (b >= 0xa0 && b <= 0xcf)
            graphic++;
    }
    return { high, combining, graphic };
}
/** Read `1 CHAR <value>` out of the header without decoding the whole file. */
export function readDeclaredCharset(buf) {
    // Works for 8-bit encodings; for UTF-16 the BOM has already decided and
    // the declaration is advisory anyway.
    const probe = buf.subarray(0, 4096);
    let ascii = "";
    for (let i = 0; i < probe.length; i++) {
        const b = probe[i];
        ascii += b === 0x00 ? "" : String.fromCharCode(b < 0x80 ? b : 0x3f);
    }
    const m = /^\s*1\s+CHAR\s+(.+)$/im.exec(ascii);
    return m ? m[1].trim() : null;
}
function normalizeDeclared(declared) {
    if (!declared)
        return null;
    const d = declared.trim().toUpperCase();
    if (d === "ANSEL")
        return "ansel";
    if (d === "UTF-8" || d === "UTF8")
        return "utf-8";
    // GEDCOM's "UNICODE" means UTF-16; the endianness comes from the BOM.
    if (d === "UNICODE" || d === "UTF-16")
        return "utf-16le";
    if (d === "ASCII")
        return "ascii";
    if (d === "ANSI" || d === "WINDOWS-1252" || d === "CP1252" || d === "IBMWINDOWS") {
        return "cp1252";
    }
    return null;
}
export function decodeGedcom(buffer) {
    const warnings = [];
    const declared = readDeclaredCharset(buffer);
    const declaredCharset = normalizeDeclared(declared);
    if (declared && !declaredCharset) {
        warnings.push({
            code: "encoding_unknown_charset",
            params: { declared: declared.slice(0, 40) },
        });
    }
    let detected;
    let body = buffer;
    // 1. BOM wins outright. It is the only signal written by the code path
    //    that actually produced the bytes.
    if (hasBom(buffer, [0xff, 0xfe])) {
        detected = "utf-16le";
        body = buffer.subarray(2);
    }
    else if (hasBom(buffer, [0xfe, 0xff])) {
        detected = "utf-16be";
        body = buffer.subarray(2);
    }
    else if (hasBom(buffer, [0xef, 0xbb, 0xbf])) {
        detected = "utf-8";
        body = buffer.subarray(3);
    }
    else if (buffer.length >= 4 && buffer[0] === 0x30 && buffer[1] === 0x00) {
        // BOM-less UTF-16LE: "0\0" opening the first line.
        detected = "utf-16le";
    }
    else if (buffer.length >= 4 && buffer[0] === 0x00 && buffer[1] === 0x30) {
        detected = "utf-16be";
    }
    else {
        // 2. No BOM: byte evidence, then the declaration as a tiebreak.
        const utf8 = looksLikeUtf8(buffer);
        const profile = highByteProfile(buffer);
        if (profile.high === 0) {
            // Pure 7-bit: every candidate decodes identically. Honour the
            // declaration so the round-trip re-emits what came in. A UTF-16
            // declaration on BOM-less single-byte content is simply wrong.
            detected = declaredCharset ?? "ascii";
            if (detected === "utf-16le" || detected === "utf-16be")
                detected = "ascii";
        }
        else if (utf8.valid && utf8.sawMultibyte) {
            detected = "utf-8";
        }
        else if (declaredCharset === "utf-8" && utf8.sawMultibyte) {
            // Declared UTF-8, mostly valid UTF-8, with a damaged sequence
            // somewhere. Re-reading the whole file as CP1252 to accommodate one
            // bad byte would garble every correctly-encoded name in it — so we
            // honour the declaration and report the damage instead.
            detected = "utf-8";
        }
        else if (declaredCharset === "ansel" || declaredCharset === "cp1252") {
            detected = declaredCharset;
        }
        else if (profile.combining > profile.graphic && profile.combining > profile.high * 0.4) {
            detected = "ansel";
        }
        else {
            // The safest 8-bit fallback: CP1252 maps every byte to something,
            // so no data is lost even when the guess is wrong, and the raw
            // file in the archive bucket remains the authority.
            detected = "cp1252";
        }
    }
    if (declaredCharset && declaredCharset !== detected) {
        const bothUtf16 = (declaredCharset === "utf-16le" || declaredCharset === "utf-16be") &&
            (detected === "utf-16le" || detected === "utf-16be");
        // ASCII declared and any 8-bit superset detected is not a conflict
        // worth reporting unless high bytes actually appeared.
        const asciiCompatible = declaredCharset === "ascii" && (detected === "utf-8" || detected === "cp1252");
        if (!bothUtf16 && !asciiCompatible) {
            warnings.push({
                code: "encoding_declared_mismatch",
                params: { declared: declared ?? "", detected },
            });
        }
    }
    let text;
    if (detected === "ansel") {
        text = decodeAnsel(body, warnings);
    }
    else {
        const label = detected === "utf-16le"
            ? "utf-16le"
            : detected === "utf-16be"
                ? "utf-16be"
                : detected === "cp1252"
                    ? "windows-1252"
                    : detected === "ascii"
                        ? "windows-1252" // superset; pure-ASCII input is unaffected
                        : "utf-8";
        // fatal:false so one bad byte never costs us the whole file — but we
        // count the replacement characters and report them rather than let a
        // silent U+FFFD reach the database.
        text = new TextDecoder(label, { fatal: false }).decode(body);
        // Every U+FFFD here came from a byte we could not decode (windows-1252
        // maps all 256 bytes, so it never produces one of its own). Counting
        // them is the difference between "we imported your file" and "we
        // imported your file and 47 characters are gone".
        const bad = countReplacementChars(text);
        if (bad > 0) {
            warnings.push({ code: "encoding_undecodable_byte", params: { count: bad } });
        }
    }
    return { text, declared, detected, warnings };
}
function countReplacementChars(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 0xfffd)
            n++;
    }
    return n;
}

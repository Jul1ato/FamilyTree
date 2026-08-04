// Structural signature check, run on the server before megabytes reach
// the parser — the same role looksLikeHzb() plays for .hzb uploads.
//
// Every conforming GEDCOM file starts its first record with `0 HEAD`. We
// look for exactly that, at the start of a line, inside the first kilobyte,
// in the three byte layouts a real upload arrives in: 8-bit (UTF-8, ANSEL,
// CP1252, ASCII — all identical for these six characters) and UTF-16 in
// both endiannesses. A BOM and leading blank lines are tolerated because
// exporters emit both.
const PROBE_BYTES = 1024;
/** `0 HEAD` in ASCII/UTF-8/ANSEL/CP1252 — identical bytes in all four. */
const MARKER_8BIT = [0x30, 0x20, 0x48, 0x45, 0x41, 0x44];
function matchesAt(buf, at, marker, stride, offset) {
    for (let i = 0; i < marker.length; i++) {
        const idx = at + i * stride + offset;
        if (idx >= buf.length || buf[idx] !== marker[i])
            return false;
    }
    return true;
}
/**
 * True when `at` is the start of a line: either the start of the probe
 * region or preceded by CR/LF in the same code-unit width.
 */
function atLineStart(buf, at, stride, offset) {
    const prev = at - stride;
    if (prev < 0)
        return true;
    const b = buf[prev + offset];
    // For UTF-16 the other half of the previous unit must be zero, or we are
    // looking at the tail of some unrelated character.
    if (stride === 2 && buf[prev + (offset === 0 ? 1 : 0)] !== 0x00)
        return false;
    return b === 0x0a || b === 0x0d;
}
/** Length of a leading byte-order mark, or 0. */
function bomLength(buf) {
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)
        return 3;
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe)
        return 2;
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff)
        return 2;
    return 0;
}
export function looksLikeGedcom(buffer) {
    // The BOM is stripped before scanning rather than special-cased in the
    // line-start test: after it, byte 0 really is the start of line 1.
    const start = bomLength(buffer);
    const buf = buffer.subarray(start, start + PROBE_BYTES);
    if (buf.length < MARKER_8BIT.length)
        return false;
    for (let i = 0; i < buf.length; i++) {
        // 8-bit: one byte per character.
        if (matchesAt(buf, i, MARKER_8BIT, 1, 0) && atLineStart(buf, i, 1, 0)) {
            return true;
        }
        // UTF-16LE: low byte first, high byte zero.
        if (matchesAt(buf, i, MARKER_8BIT, 2, 0) && buf[i + 1] === 0x00 && atLineStart(buf, i, 2, 0)) {
            return true;
        }
        // UTF-16BE: high byte (zero) first.
        if (matchesAt(buf, i, MARKER_8BIT, 2, 1) && buf[i] === 0x00 && atLineStart(buf, i, 2, 1)) {
            return true;
        }
    }
    return false;
}

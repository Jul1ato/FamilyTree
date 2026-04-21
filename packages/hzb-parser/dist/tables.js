import { parseCsvRow } from "./csv.js";
const TABLE_HEADER = /^([A-Z][A-Z_]+),(\d{10}),"(\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2})",(.+)$/;
export function decodeHzb(buffer) {
    // Skip the 16-byte Matlab-v4-ish binary prefix. After that, tables are
    // plain CP1252/Latin-1 text. Using "latin1" keeps every byte 1:1 so we
    // can later re-encode any field that turns out to be CP1252 without
    // having lost information.
    const body = buffer.subarray(16);
    return body.toString("latin1");
}
export function splitTables(text) {
    const lines = text.split(/\r\n/);
    const tables = [];
    let i = 0;
    while (i < lines.length) {
        const m = TABLE_HEADER.exec(lines[i]);
        if (!m) {
            i++;
            continue;
        }
        const name = m[1];
        const declaredRowCount = Number(m[2]);
        // The header line is itself CSV: NAME, rowcount, timestamp, col1, col2...
        // We already matched the first three fields via the regex; parse the
        // rest as CSV to handle any quoted column names.
        const headerCsv = parseCsvRow(lines[i]);
        const columns = headerCsv.slice(3);
        i++;
        const rows = [];
        // Consume rows until we see another table header or EOF. Because
        // relation memo fields etc. never contain a bare \r\n, line-oriented
        // parsing is safe.
        while (i < lines.length && !TABLE_HEADER.test(lines[i])) {
            if (lines[i].length === 0) {
                i++;
                continue;
            }
            rows.push(parseCsvRow(lines[i]));
            i++;
        }
        tables.push({ name, declaredRowCount, columns, rows });
    }
    return tables;
}
export function indexColumns(cols) {
    const out = {};
    cols.forEach((c, i) => (out[c] = i));
    return out;
}
export function cell(row, idx) {
    if (idx === undefined)
        return "";
    const v = row[idx];
    return v === undefined ? "" : v;
}

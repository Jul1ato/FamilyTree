// RFC-4180-ish CSV row parser. Handles quoted fields, embedded commas,
// and doubled quotes ("") as an escaped quote inside quoted fields.
// Haza-Data rows never contain raw newlines inside quoted fields in
// practice, so we split the file on \r?\n first and hand each line here.
export function parseCsvRow(line) {
    const out = [];
    let field = "";
    let i = 0;
    let inQuotes = false;
    while (i < line.length) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (i + 1 < line.length && line[i + 1] === '"') {
                    field += '"';
                    i += 2;
                    continue;
                }
                inQuotes = false;
                i++;
                continue;
            }
            field += ch;
            i++;
            continue;
        }
        if (ch === '"') {
            inQuotes = true;
            i++;
            continue;
        }
        if (ch === ",") {
            out.push(field);
            field = "";
            i++;
            continue;
        }
        field += ch;
        i++;
    }
    out.push(field);
    return out;
}

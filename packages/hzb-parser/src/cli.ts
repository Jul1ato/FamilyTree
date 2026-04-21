#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseHzbFile } from "./index.js";
import { toCanonical } from "./canonical.js";

function usage(): never {
  console.error(
    "Usage: hzb-parse <file.hzb> [--out canonical.json] [--report report.json]"
  );
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length === 0) usage();
const inputPath = args[0];
let outPath = "familytree.json";
let reportPath: string | null = null;
for (let i = 1; i < args.length; i++) {
  if (args[i] === "--out") outPath = args[++i];
  else if (args[i] === "--report") reportPath = args[++i];
  else usage();
}

const abs = resolve(inputPath);
console.error(`parsing ${abs}`);
const t0 = Date.now();
const result = parseHzbFile(abs);
const elapsed = Date.now() - t0;
console.error(`parsed in ${elapsed} ms`);

console.error(
  `PERSOON: declared=${result.report.declaredPersonCount} parsed=${result.report.parsedPersonCount} ` +
    `(dup=${result.report.duplicatePersonIds.length} placeholders=${result.report.placeholders})`
);
console.error(
  `RELATIE: declared=${result.report.declaredRelationCount} parsed=${result.report.parsedRelationCount} ` +
    `(dupRows=${result.report.duplicateRelationRows} orphans=${result.report.orphanRelations.length})`
);
console.error(
  `persons with >2 parents: ${result.report.personsWithManyParents.length}`
);
const unknownKeys = Object.keys(result.report.unknownRelationTypes);
if (unknownKeys.length) {
  console.error(
    `unknown relation types: ${JSON.stringify(result.report.unknownRelationTypes)}`
  );
}

const canonical = toCanonical(result);
writeFileSync(outPath, JSON.stringify(canonical));
console.error(
  `wrote ${outPath} (${canonical.p.length} persons, ${canonical.r.length} relations)`
);

if (reportPath) {
  writeFileSync(reportPath, JSON.stringify(result.report, null, 2));
  console.error(`wrote ${reportPath}`);
}

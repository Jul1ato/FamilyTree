// Regenerate the torture corpus:
//   npx tsx test/fixtures/torture/generate.ts
//
// The outputs are committed so CI is hermetic and the corpus is stable
// across runs; this script exists so the hazards are readable as intent
// rather than as opaque bytes.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const write = (name: string, content: string | Buffer) =>
  writeFileSync(join(here, name), content);

const HEAD = "0 HEAD\n1 CHAR UTF-8\n1 GEDC\n2 VERS 5.5.1\n2 FORM LINEAGE-LINKED\n";

write(
  "truncated.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME Complete /Person/\n1 BIRT\n2 DATE 1890\n0 @I2@ INDI\n1 NAME Cut /Off`
);

write("no-header.ged", `0 @I1@ INDI\n1 NAME No /Header/\n0 TRLR\n`);

write(
  "level-jumps.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME Jumpy /Levels/\n5 DEEP skipped four levels\n2 BACK up again\n0 @I2@ INDI\n3 ODD start\n1 NAME Second /Person/\n0 TRLR\n`
);

write(
  "huge-conc.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME Long /Note/\n1 NOTE start\n` +
    Array.from({ length: 800 }, () => `2 CONC ${"y".repeat(200)}`).join("\n") +
    `\n0 TRLR\n`
);

write(
  "deep-nesting.ged",
  `${HEAD}0 @I1@ INDI\n` +
    Array.from({ length: 60 }, (_, i) => `${i + 1} T${i} value ${i}`).join("\n") +
    `\n0 TRLR\n`
);

write(
  "binary-garbage.ged",
  Buffer.concat([
    Buffer.from(`${HEAD}0 @I1@ INDI\n1 NAME Before /Garbage/\n`),
    Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x7f, 0x00, 0x1b, 0x5b, 0x41, 0x0a]),
    Buffer.from(`0 @I2@ INDI\n1 NAME After /Garbage/\n0 TRLR\n`),
  ])
);

write(
  "dangling-xrefs.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME First /One/\n1 NOTE @NOPE@\n1 ASSO @ALSONOPE@\n` +
    `0 @I1@ INDI\n1 NAME Duplicate /Xref/\n` +
    `0 @F1@ FAM\n1 HUSB @MISSING@\n1 WIFE @I1@\n1 CHIL @ALSOMISSING@\n0 TRLR\n`
);

write(
  "cyclic.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME A /Loop/\n0 @I2@ INDI\n1 NAME B /Loop/\n0 @I3@ INDI\n1 NAME C /Loop/\n` +
    `0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n` +
    `0 @F2@ FAM\n1 HUSB @I2@\n1 CHIL @I3@\n` +
    `0 @F3@ FAM\n1 HUSB @I3@\n1 CHIL @I1@\n0 TRLR\n`
);

write(
  "weird-names.ged",
  `${HEAD}0 @I1@ INDI\n1 NAME\n` +
    `0 @I2@ INDI\n1 NAME /OnlySurname/\n` +
    `0 @I3@ INDI\n1 NAME OnlyGiven\n` +
    `0 @I4@ INDI\n1 NAME Too /Many/ /Slashes/\n` +
    `0 @I5@ INDI\n1 NAME 李   /王/\n` +
    `0 @I6@ INDI\n1 NAME ${"x".repeat(600)} /${"y".repeat(600)}/\n` +
    `0 @I7@ INDI\n1 NAME Mail /At/\n2 NICK a@@b\n0 TRLR\n`
);

write(
  "mixed-endings.ged",
  `${HEAD.replace(/\n/g, "\r\n")}0 @I1@ INDI\r1 NAME Carriage /Return/\r\n0 @I2@ INDI\n1 NAME Line /Feed/\r\n0 TRLR\r`
);

console.log("torture fixtures written");

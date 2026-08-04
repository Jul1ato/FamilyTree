#!/usr/bin/env node
// Fails CI on any high/critical advisory except ones on this allowlist.
// Entries here are advisories bundled inside next's own dependency tree
// (postcss, sharp) with no non-breaking fix yet — `npm audit fix --force`
// would downgrade next to 9.3.3. Re-check and shrink this list whenever
// next is upgraded.
// The postcss/sharp advisories that used to sit here are now fixed by the
// `overrides` block in package.json (postcss ^8.5.25, sharp ^0.35.3),
// which pulls patched copies into next's own tree. Re-check whether the
// overrides are still needed whenever next is upgraded.
const ALLOWLIST = new Set([
  // brace-expansion, pulled in by eslint's own deps (devDependency only,
  // never shipped). Two advisories, same package, same reason: a scoped
  // `overrides` entry (even one aimed only at typescript-eslint) is
  // hoisted onto @eslint/eslintrc's minimatch@3 as well, which needs the
  // 1.x API and throws `pathMatches is not a function` on every lint run.
  // Verified again 2026-08-03. Drop these when eslint ships the bump.
  "GHSA-mh99-v99m-4gvg",
  "GHSA-rgw5-rvv9-x895", // DoS via unbounded intermediate arrays
]);

const { execSync } = require("node:child_process");

let raw;
try {
  raw = execSync("npm audit --json", { encoding: "utf8", maxBuffer: 1024 * 1024 * 20 });
} catch (err) {
  raw = err.stdout;
}

const data = JSON.parse(raw);
const unallowed = [];

for (const [name, vuln] of Object.entries(data.vulnerabilities || {})) {
  if (vuln.severity !== "high" && vuln.severity !== "critical") continue;
  const advisoryUrls = vuln.via.filter((v) => typeof v === "object").map((v) => v.url);
  if (advisoryUrls.length === 0) continue; // rollup entry; its direct deps are checked separately
  const allAllowed = advisoryUrls.every((url) => ALLOWLIST.has(url.split("/").pop()));
  if (!allAllowed) unallowed.push(name);
}

if (unallowed.length) {
  console.error("High/critical vulnerabilities not on the allowlist:", unallowed.join(", "));
  process.exit(1);
}

console.log("OK: no high/critical vulnerabilities outside the allowlist.");

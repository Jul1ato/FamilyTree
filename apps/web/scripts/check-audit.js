#!/usr/bin/env node
// Fails CI on any high/critical advisory except ones on this allowlist.
// Entries here are advisories bundled inside next's own dependency tree
// (postcss, sharp) with no non-breaking fix yet — `npm audit fix --force`
// would downgrade next to 9.3.3. Re-check and shrink this list whenever
// next is upgraded.
const ALLOWLIST = new Set([
  "GHSA-f88m-g3jw-g9cj", // sharp <0.35.0, bundled by next
  "GHSA-qx2v-qp2m-jg93", // postcss, bundled by next
  "GHSA-6g55-p6wh-862q", // postcss, bundled by next
  "GHSA-r28c-9q8g-f849", // postcss, bundled by next
  "GHSA-mh99-v99m-4gvg", // brace-expansion, pulled in by eslint's own deps (devDependency only);
  // forcing a patched version via `overrides` breaks eslint (API changed across majors)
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

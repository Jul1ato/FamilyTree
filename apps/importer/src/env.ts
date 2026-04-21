import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// Tiny .env loader — we don't need dotenv's full feature set. Reads
// ../../.env.local from the repo root (relative to this file) and copies
// any missing keys into process.env. Shell env wins over file values.

export function loadEnv(): void {
  const repoRoot = resolve(new URL(".", import.meta.url).pathname, "../../..");
  const envPath = resolve(repoRoot, ".env.local");
  if (!existsSync(envPath)) return;
  const text = readFileSync(envPath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.startsWith("YOUR_")) {
    throw new Error(
      `Missing ${name} in environment. Fill in .env.local at the repo root.`
    );
  }
  return v;
}

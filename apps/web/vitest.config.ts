import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  // The component tests render JSX. Without this the test files parse as
  // plain TypeScript and every `<Component />` is a syntax error.
  plugins: [react()],
  resolve: {
    alias: {
      // Mirror the tsconfig "@/*" path alias so tests import modules the
      // same way app code does.
      "@": root,
      // The browser-only SDK has no usable Node entry; component tests mock it.
      "gaussian-splat-renderer-for-lam": fileURLToPath(new URL(
        "./node_modules/gaussian-splat-renderer-for-lam/build/gaussian-splat-renderer-for-lam.module.js", import.meta.url
      )),
      // `server-only` is a build-time guard that throws when resolved
      // outside a React Server Component graph. Unit tests import the
      // guarded modules directly, so stub it out.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
});

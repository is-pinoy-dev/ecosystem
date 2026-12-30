import { defineConfig } from "vitest/config"

export default defineConfig({
  // The tsconfig leaves JSX to Next, so tests that render a template need the
  // automatic runtime spelled out here.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": new URL(".", import.meta.url).pathname,
    },
  },
})

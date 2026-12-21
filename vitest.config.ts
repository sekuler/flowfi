import { defineConfig } from "vitest/config";

// Unit tests only (the app's own config, with its dev proxies, isn't needed here). lib/ holds Foundry
// dependencies with their own test suites, which must not be picked up.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

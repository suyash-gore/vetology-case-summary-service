import { defineConfig } from "vitest/config";

// Backend tests only. vite.config.ts stays dedicated to the React frontend
// (its root is "client"), so tests get their own config with the project root.
export default defineConfig({
  test: {
    root: ".",
    include: ["server/tests/**/*.test.{ts,tsx}"],
    environment: "node"
  }
});

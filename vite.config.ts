
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: "client",
  server: {
    port: 5173,
    // Forward API calls to the Express server so the browser has no CORS problem
    proxy: {
      "/cases": "http://localhost:3001"
    }
  },
  build: {
    outDir: "../dist/client",
    emptyOutDir: true
  }
});

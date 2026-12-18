import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The API runs on :8787 (see docs/api.md); WIDGFRED_API points the dev proxy elsewhere. The builder calls relative URLs.
const API = process.env.WIDGFRED_API ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/v1": API,
      "/mock-webapp": API,
    },
  },
  worker: { format: "es" },
  // The JSON view lazy-loads Monaco (~3.5 MB); that chunk is expected to be large.
  build: { chunkSizeWarningLimit: 4000 },
});

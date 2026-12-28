import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { wardrobeImportApi } from "./scripts/import-job-api.mjs";
import { createAuth } from "./scripts/auth.mjs";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const host = process.env.HOST || env.HOST || "0.0.0.0";
  const plugins = [react()];

  if (command === "serve") {
    // Throws with a clear message if AUTH_PASSWORD is missing — never serve the API unauthenticated.
    const auth = createAuth({
      password: process.env.AUTH_PASSWORD || env.AUTH_PASSWORD,
      username: process.env.AUTH_USERNAME || env.AUTH_USERNAME || "admin",
      dataDir: path.resolve(process.cwd(), process.env.WARDROBE_DATA_DIR || env.WARDROBE_DATA_DIR || "data"),
    });
    // Must precede wardrobeImportApi so /api/import/* is guarded first.
    plugins.push({
      name: "wardrobe-auth",
      configureServer(server) { server.middlewares.use(auth.middleware); },
      configurePreviewServer(server) { server.middlewares.use(auth.middleware); },
    });
  }

  plugins.push(wardrobeImportApi({ env }));

  return {
    optimizeDeps: {
      include: ["react", "react-dom/client"],
    },
    server: {
      host,
      allowedHosts: [".local"],
      warmup: {
        clientFiles: ["./src/main.jsx"],
      },
    },
    preview: {
      host,
      port: 4173,
      allowedHosts: [".local"],
    },
    plugins,
  };
});

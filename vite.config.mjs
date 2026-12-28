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

  const root = process.cwd();
  const dataDir = path.resolve(root, process.env.WARDROBE_DATA_DIR || env.WARDROBE_DATA_DIR || "data");
  const configuredReference = (process.env.WARDROBE_MODEL_REFERENCE || env.WARDROBE_MODEL_REFERENCE || "").trim();
  const modelReference = configuredReference ? path.resolve(root, configuredReference) : path.join(dataDir, "model-reference.png");
  const escapeGlob = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const absoluteGlob = (value) => escapeGlob(value.split(path.sep).join("/"));
  const deny = [".env", ".env.*", "*.{crt,pem}", "**/.git/**"];
  if (dataDir.startsWith(root + path.sep)) {
    deny.push(`${absoluteGlob(dataDir)}/**`);
  } else if (dataDir === root) {
    // Blocking the whole root would block the app, so block the known data entries by name.
    for (const entry of [".auth-sessions.json", "library.json", "looks.json", "model-reference.png"]) deny.push(absoluteGlob(path.join(root, entry)));
    for (const entry of ["jobs", "imported", "outfit-images"]) deny.push(`${absoluteGlob(path.join(root, entry))}/**`);
  }
  deny.push(absoluteGlob(modelReference));

  return {
    optimizeDeps: {
      include: ["react", "react-dom/client"],
    },
    server: {
      host,
      allowedHosts: [".local"],
      fs: {
        deny,
      },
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

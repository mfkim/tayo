import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const frontendDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const apiTarget = env.VITE_API_PROXY_TARGET || "http://127.0.0.1:8000";
  const apiPaths = ["/health", "/analytics", "/routes", "/quality", "/etl", "/notices", "/docs"];

  return {
    root: frontendDir,
    plugins: [react()],
    base: "/",
    build: {
      outDir: "../dist",
      emptyOutDir: true,
      sourcemap: false,
    },
    server: {
      proxy: Object.fromEntries(apiPaths.map((path) => [path, apiTarget])),
    },
  };
});

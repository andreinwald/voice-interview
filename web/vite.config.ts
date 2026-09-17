import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/session": "http://localhost:8787",
      "/scene": "http://localhost:8787",
      "/draw-help": "http://localhost:8787",
      "/judgement": "http://localhost:8787",
      "/health": "http://localhost:8787",
    },
  },
});

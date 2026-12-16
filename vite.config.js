import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 8081,
    strictPort: true,
    host: "127.0.0.1",
    proxy: { "/api": "http://127.0.0.1:8090" },
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/.prototype-backup/**",
        "**/backend/**",
        "**/output/**",
      ],
    },
    watch: { ignored: ["**/.prototype-backup/**", "**/backend/**", "**/output/**"] },
  },
});

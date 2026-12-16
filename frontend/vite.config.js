import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// React API on Preact/compat: same components, a fraction of the JS weight
// (same proven setup as issa-portfolio). Speed first for phone users.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  resolve: {
    alias: [
      { find: /^react$/, replacement: "preact/compat" },
      { find: /^react-dom$/, replacement: "preact/compat" },
      { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
      { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
      { find: /^react\/jsx-dev-runtime$/, replacement: "preact/jsx-dev-runtime" },
    ],
  },
  build: {
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
  },
});

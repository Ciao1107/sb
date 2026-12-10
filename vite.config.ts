import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { dashboardIdentity } from "./scripts/dashboardVersion.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version as string;
const identity = dashboardIdentity(root, version);

export default defineConfig({
  base: "./",
  css: {
    modules: {
      localsConvention: "camelCaseOnly",
    },
  },
  define: { __DASHBOARD_IDENTITY__: JSON.stringify(identity) },
  plugins: [
    { name: "dashboard-version-metadata", generateBundle() {
      this.emitFile({ type: "asset", fileName: "dashboard-version.json", source: JSON.stringify(identity) });
      this.emitFile({ type: "asset", fileName: `dashboard-worker-${identity.buildId}.js`,
        source: `self.addEventListener("message",event=>{if(event.data?.type==="DASHBOARD_IDENTITY"&&event.ports[0])event.ports[0].postMessage(${JSON.stringify(identity)});});` });
    } },
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister: "script-defer",
      pwaAssets: {
        config: true,
        injectThemeColor: false,
      },
      manifest: {
        name: "sing-box dashboard",
        short_name: "sing-box",
        description: "Web dashboard for sing-box.",
        id: "./",
        start_url: "./",
        scope: "./",
        display: "standalone",
        theme_color: "#181818",
        background_color: "#1e1e1e",
        lang: "en",
        dir: "ltr",
      },
      workbox: {
        // VitePWA appends the web manifest separately; scanning it again
        // creates duplicate URLs with conflicting revisions in Workbox.
        globPatterns: ["**/*.{js,css,html,woff2,svg,png,ico}"],
        globIgnores: ["**/dashboard-version.json", "**/dashboard-worker-*.js"],
        importScripts: [`dashboard-worker-${identity.buildId}.js`],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        runtimeCaching: [],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    port: 5173,
  },
});

import { defineConfig, type Plugin } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

const EMPTY_MPP_HTML_ID = "\0oboe:empty-mpp-html";

const stripUnusedMppHtml = (): Plugin => ({
  name: "oboe-strip-unused-mpp-html",
  enforce: "pre",
  resolveId(source, importer) {
    if (
      importer &&
      (importer.includes("/node_modules/mppx/") ||
        importer.includes("\\node_modules\\mppx\\")) &&
      source.endsWith("/internal/html.gen.js")
    ) {
      return EMPTY_MPP_HTML_ID;
    }
    return null;
  },
  load(id) {
    if (id === EMPTY_MPP_HTML_ID) {
      return 'export const html = "";';
    }
    return null;
  },
});

export default defineConfig({
  plugins: [
    stripUnusedMppHtml(),
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});

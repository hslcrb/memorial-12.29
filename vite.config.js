import { defineConfig } from "vite";
import { configureRibbons } from "./worker/local.js";

export default defineConfig({
  server: {
    watch: { ignored: ["**/.cache/**", "**/*.sqlite*"] },
    fs: {
      // Vite replaces its default deny list when an extra pattern is supplied.
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/.cache/**",
        "*.sqlite*",
      ],
    },
  },
  plugins: [
    {
      name: "local-ribbons",
      configureServer: configureRibbons,
      configurePreviewServer: configureRibbons,
    },
  ],
});

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // When this copy of the app was built. Vercel has no variable for it, and
  // a key saved in Vercel only reaches copies built after the save: Admin,
  // Storage says this time when a saved key isn't seen (lib/siteFacts).
  env: { BUILD_TIME: new Date().toISOString() },
  // @napi-rs/canvas is a native binding (deep-read page rendering) — it must
  // load from node_modules at runtime; bundlers can't place .node binaries.
  serverExternalPackages: ["@napi-rs/canvas"],
  // pdf.js's own fonts (lib/pdfFonts): the server has none, and PDFs that
  // don't carry their Arial rendered with every typed value missing.
  outputFileTracingIncludes: {
    "/**": ["./node_modules/pdfjs-dist/standard_fonts/**"],
  },
  // Tree-shake big barrel imports (we import from lucide-react in ~190 files)
  // so each route chunk only carries the icons it actually uses.
  experimental: {
    optimizePackageImports: ["lucide-react", "date-fns"],
  },
};

export default nextConfig;

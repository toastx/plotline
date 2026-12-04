import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // native addon; must stay a runtime require
  serverExternalPackages: ["@resvg/resvg-js"],
  // the TTFs are read by path at runtime, so tell the tracer to ship them
  outputFileTracingIncludes: { "/api/render/[id]": ["./assets/fonts/**"] },
  async headers() {
    // embeds must be frameable anywhere; no X-Frame-Options is set by Next
    return [{ source: "/e/:id", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

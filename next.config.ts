import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Keep the development badge away from the sidebar's sign-out button.
  devIndicators: { position: "bottom-right" },
  // In development Next.js prints every server action's inputs in the terminal: that would
  // include PINs, passwords and Social Security numbers typed into forms. (Never on Vercel.)
  logging: { serverFunctions: false },
  // A year of Toast monthly summaries for four shops is about 1.3 MB; the default limit
  // for a form upload is 1 MB. Stays under Vercel's 4.5 MB limit.
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },
  },
  // Expenses moved from Reports to Chart of accounts; old links (and their filters) still work.
  async redirects() {
    return [
      { source: "/reports/expenses", destination: "/accounts/expenses", permanent: false },
      // The POS connection is part of Settings → Connections now; old links (and ?entity=) still work.
      { source: "/divisions", destination: "/os", permanent: false },
      { source: "/settings/pos", destination: "/settings/connections", permanent: false },
    ];
  },
  // Basic protections on every page: no embedding in other sites (clickjacking), no
  // guessing file types, HTTPS only, and no camera/microphone/location access.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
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

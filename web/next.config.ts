import type { NextConfig } from 'next';

// Resolved at build time (rewrites are baked into the routes manifest) — see web/Dockerfile.
const apiUrl = process.env.INTERNAL_API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Same-origin proxy: the browser only ever talks to the web origin, so the API's session cookie
  // is first-party and SameSite=Lax works without cross-site cookie gymnastics.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;

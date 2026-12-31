import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Local development keeps one .env at the repository root. Next.js only reads .env files from
// this app's directory, so load the root file here. Existing variables are not overridden, and
// only NEXT_PUBLIC_* variables are ever exposed to the browser. The browser tests set
// SKIP_ROOT_ENV and give every setting themselves (apps/e2e).
const rootEnv = resolve(process.cwd(), '../../.env');
if (process.env['SKIP_ROOT_ENV'] !== 'true' && existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

// `next dev` refuses its dev resources (the hot-reload socket, without which pages never start)
// to hosts other than localhost. When BETTER_AUTH_URL points at a tunnel, for testing on a phone
// (docs/paymongo.md), allow that host. Only `next dev` reads this; builds ignore it.
const appHost = URL.parse(process.env['BETTER_AUTH_URL'] ?? '')?.hostname;
const allowedDevOrigins = appHost && appHost !== 'localhost' ? [appHost] : [];

// Trip photos on Cloudflare R2 (ADR-0018): Next.js resizes them for each screen, from the
// bucket's public origin only. Read when the app is built, so the Docker build needs it too.
// Unset (photos kept in memory locally, or none), photos are shown as stored.
const media = URL.parse(process.env['MEDIA_PUBLIC_URL'] ?? '');
const mediaPatterns = media
  ? [
      {
        protocol: media.protocol.replace(':', '') as 'http' | 'https',
        hostname: media.hostname,
        port: media.port,
        pathname: '/i/**',
      },
    ]
  : [];

const nextConfig: NextConfig = {
  images: { remotePatterns: mediaPatterns },
  // The board's "How it works" is part of the home page.
  redirects: () =>
    Promise.resolve([{ source: '/how-it-works', destination: '/#how', permanent: true }]),
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins,
  // The Docker image sets NEXT_STANDALONE=true; local `next start` keeps the default output.
  ...(process.env['NEXT_STANDALONE'] === 'true'
    ? { output: 'standalone' as const, outputFileTracingRoot: resolve(process.cwd(), '../..') }
    : {}),
  // Tailwind CSS v4 through its Turbopack loader (the setup this Next.js version documents).
  turbopack: {
    rules: { '*.css': { loaders: ['@tailwindcss/turbopack'] } },
  },
  experimental: {
    // Source maps for server code, so errors reported to Sentry (and logged) name the source
    // file and line rather than minified chunks. The image runs Node with --enable-source-maps;
    // the maps stay on the server, never served.
    serverSourceMaps: true,
    // The proxy (proxy.ts) passes /api/* bodies on to the API and cuts any longer than this. A
    // photo upload is at most 10 MB plus the form's own lines (ADR-0018), and a highlight video
    // brings its still picture, at most 512 KB; the API sets the exact limits and refuses larger
    // ones, so here it only needs to let a whole one through. Below nginx's 11 MB.
    proxyClientMaxBodySize: 10 * 1024 * 1024 + 512 * 1024 + 64 * 1024,
  },
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@agova/validation', '@agova/booking', '@agova/error-reporting'],
  // `next dev` prints each request URL. Skip the ones that can carry a single-use token: reset
  // links (page and proxied API path), any `token` query parameter (ADR-0010), the OAuth
  // callback, whose query carries Google's authorization code and the state (ADR-0011), and
  // guest booking links (ADR-0004 slice 2).
  logging: {
    incomingRequests: {
      ignore: [
        /\/reset-password/,
        /[?&]token=/,
        /\/api\/auth\/callback\//,
        // Guest booking links and their API reads carry the link token (ADR-0004 slice 2).
        /\/bookings\/[^/?]+\?(.*&)?t=/,
      ],
    },
  },
  // Security headers on every page (ADR-0009, review L3). The Content Security Policy needs a
  // fresh nonce per request, so proxy.ts sets it. /api/* is left to the API's own headers
  // (helmet), so no header is sent twice with different values.
  headers() {
    return Promise.resolve([
      {
        source: '/:path((?!api/).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
          // Google sign-in is a full-page redirect, not a popup, so this does not affect it.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          // HTTPS only, for a year. Browsers ignore it on plain http. No includeSubDomains or
          // preload until AGOVA's own domain is settled (owner decision).
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
            : []),
        ],
      },
      // No page may be framed, except the booking widget's (ADR-0006 decision 4), whose
      // frame-ancestors the proxy sets in the Content Security Policy.
      {
        source: '/:path((?!api/|embed/b/).*)',
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
      },
      // Guests' booking pages, which hold no session, open in new tabs from website builders'
      // restricted frames (Wix), and come back from paying there. Browsers refuse a page with an
      // opener policy in such a tab (ADR-0006 decision 7). Listed after the general rule, so it wins.
      ...['/b/:path*', '/embed/b/:path*'].map((source) => ({
        source,
        headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' }],
      })),
      // The reset page's URL carries a single-use token: never send it as a referrer (ADR-0010).
      // Listed after the general rule, so it wins.
      {
        source: '/reset-password',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // A guest's booking link carries its token (ADR-0004 slice 2): never send it on.
      {
        source: '/b/:slug/bookings/:reference',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/embed/b/:slug/bookings/:reference',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ]);
  },
};

export default nextConfig;

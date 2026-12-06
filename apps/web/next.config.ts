import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Local development keeps one .env at the repository root. Next.js only reads .env files from
// this app's directory, so load the root file here. Existing variables are not overridden, and
// only NEXT_PUBLIC_* variables are ever exposed to the browser.
const rootEnv = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The Docker image sets NEXT_STANDALONE=true; local `next start` keeps the default output.
  ...(process.env['NEXT_STANDALONE'] === 'true'
    ? { output: 'standalone' as const, outputFileTracingRoot: resolve(process.cwd(), '../..') }
    : {}),
  // Tailwind CSS v4 through its Turbopack loader (the setup this Next.js version documents).
  turbopack: {
    rules: { '*.css': { loaders: ['@tailwindcss/turbopack'] } },
  },
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@agova/validation'],
  // `next dev` prints each request URL. Skip the ones that can carry a single-use token: reset
  // links (page and proxied API path), any `token` query parameter (ADR-0010), and the OAuth
  // callback, whose query carries Google's authorization code and the state (ADR-0011).
  logging: {
    incomingRequests: { ignore: [/\/reset-password/, /[?&]token=/, /\/api\/auth\/callback\//] },
  },
  // The reset page's URL carries a single-use token: never send it as a referrer (ADR-0010).
  headers() {
    return Promise.resolve([
      {
        source: '/reset-password',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ]);
  },
};

export default nextConfig;

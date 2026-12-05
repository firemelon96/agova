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
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@agova/validation'],
};

export default nextConfig;

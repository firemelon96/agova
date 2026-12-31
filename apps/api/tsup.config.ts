import { defineConfig } from 'tsup';

// The production build bundles everything (workspace packages and third-party dependencies)
// into dist/server.js, so the runtime image needs no node_modules. This keeps optional peers of
// @prisma/client (the Prisma CLI, Studio, TypeScript) out of the image.
export default defineConfig({
  // dist/server.js runs the API; the other entries are operator commands (src/cli).
  entry: {
    server: 'src/server.ts',
    'create-user': 'src/cli/create-user.ts',
    'email-test': 'src/cli/email-test.ts',
    'org-create': 'src/cli/org-create.ts',
    'org-set-slug': 'src/cli/org-set-slug.ts',
    'org-set-plan': 'src/cli/org-set-plan.ts',
    domain: 'src/cli/domain.ts',
    'org-set-service-limit': 'src/cli/org-set-service-limit.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Everything but sharp (ADR-0018), which loads a native library for the platform it runs on: a
  // bundle cannot carry it, so the Dockerfile copies the package into the image's node_modules.
  noExternal: [/^(?!sharp$)/],
  // Optional native binding that pg only loads when explicitly requested; never installed.
  external: ['pg-native', 'sharp'],
  // Bundled CommonJS dependencies (express, pg) call require() for Node built-ins.
  banner: {
    js: "import { createRequire as __agovaCreateRequire } from 'node:module'; const require = __agovaCreateRequire(import.meta.url);",
  },
});

import { defineConfig } from 'tsup';

// The production build bundles everything (workspace packages and third-party dependencies)
// into dist/server.js, so the runtime image needs no node_modules. This keeps optional peers of
// @prisma/client (the Prisma CLI, Studio, TypeScript) out of the image.
export default defineConfig({
  // dist/server.js runs the API; dist/create-user.js is the operator command (invite-only sign-up).
  entry: { server: 'src/server.ts', 'create-user': 'src/cli/create-user.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/.*/],
  // Optional native binding that pg only loads when explicitly requested; never installed.
  external: ['pg-native'],
  // Bundled CommonJS dependencies (express, pg) call require() for Node built-ins.
  banner: {
    js: "import { createRequire as __agovaCreateRequire } from 'node:module'; const require = __agovaCreateRequire(import.meta.url);",
  },
});

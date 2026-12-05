import { defineConfig } from 'tsup';

// Workspace packages (@agova/*) ship TypeScript source, so they are bundled into the API build.
// Third-party dependencies stay external and are installed from apps/api/package.json.
export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@agova\//],
});

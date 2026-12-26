import { createConfig } from '@agova/config/eslint';

export default [
  { ignores: ['test-results/'] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
];

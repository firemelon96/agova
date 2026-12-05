import { createConfig } from '@agova/config/eslint';

export default [
  { ignores: ['src/generated/**'] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
];

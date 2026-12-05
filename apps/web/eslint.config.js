import { createConfig } from '@agova/config/eslint';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

const config = [
  { ignores: ['.next/**', 'next-env.d.ts'] },
  ...nextCoreWebVitals,
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
];

export default config;

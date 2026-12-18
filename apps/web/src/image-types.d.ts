// Types for static image imports (`import picture from './picture.png'`). Next.js writes the same
// reference into next-env.d.ts, which is generated and not committed, so CI's lint, which runs
// before any build, would not have it.
/// <reference types="next/image-types/global" />

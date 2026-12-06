import type { ReactNode } from 'react';

/** Centred single-column layout for the signed-out pages. Route groups do not change URLs. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center sm:py-16">
      <div className="w-full max-w-sm">{children}</div>
    </div>
  );
}

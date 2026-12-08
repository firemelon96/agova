import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell/app-shell';
import { loadShell } from '@/components/app-shell/load-shell';

/** The account page sits in the signed-in app's frame, with the organization last opened. */
export default async function AccountLayout({ children }: { children: ReactNode }) {
  return <AppShell {...await loadShell('account')}>{children}</AppShell>;
}

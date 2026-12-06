import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';

type Tone = 'success' | 'error' | 'info';

const variants = { success: 'success', error: 'destructive', info: 'info' } as const;
const icons = { success: CircleCheck, error: CircleAlert, info: Info };

/**
 * A message after an action. Errors use role="alert" (announced at once); success and info
 * use role="status" (announced politely).
 */
export function Notice({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = icons[tone];
  return (
    <Alert variant={variants[tone]} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

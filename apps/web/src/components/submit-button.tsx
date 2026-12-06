import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

/** A full-width submit button that shows a spinner and stays disabled while pending. */
export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <Button type="submit" className="w-full" disabled={pending}>
      {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
      {pending ? 'Please wait…' : children}
    </Button>
  );
}

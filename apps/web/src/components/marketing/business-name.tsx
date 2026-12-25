'use client';

import { slugFromName } from '@agova/validation/slug';
import { createContext, type ReactNode, use, useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { marketingButton } from './styles';

const EXAMPLE_NAME = 'El Nido Tours';
const NAME_MAX_LENGTH = 100;

const BusinessNameContext = createContext<{ name: string; setName: (name: string) => void }>({
  name: '',
  setName: () => undefined,
});

/** Shares the typed business name between the page's two fields and the phone in the picture. */
export function BusinessNameProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState('');
  return <BusinessNameContext value={{ name, setName }}>{children}</BusinessNameContext>;
}

/** The typed name, or the example. */
export function ShownBusinessName() {
  return use(BusinessNameContext).name.trim() || EXAMPLE_NAME;
}

/**
 * "What is your business called?", which opens the request form with the name filled in. A plain
 * GET form, so it also works before (or without) the page's script. For the blue sections.
 */
export function BusinessNameField({ marker }: { marker?: string }) {
  const { name, setName } = use(BusinessNameContext);
  const id = useId();
  return (
    <form
      action="/request-access"
      className="grid max-w-[540px] gap-2.5"
      {...(marker ? { [marker]: '' } : {})}
    >
      <label htmlFor={id} className="font-semibold">
        What is your business called?
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          name="business"
          autoComplete="organization"
          maxLength={NAME_MAX_LENGTH}
          placeholder={EXAMPLE_NAME}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-[54px] flex-[1_1_100%] rounded-[10px] bg-card px-4 text-[17px] font-medium text-foreground focus-visible:ring-highlight sm:flex-[1_1_250px] md:text-[17px] dark:bg-card"
        />
        <button
          type="submit"
          className={cn(
            marketingButton,
            'h-[54px] flex-[1_1_100%] bg-foreground text-[17px] text-background hover:bg-foreground/90 focus-visible:ring-highlight sm:flex-none',
          )}
        >
          Request free access
        </button>
      </div>
      <p className="wrap-anywhere" aria-live="polite">
        Your booking link could be{' '}
        <b className="font-semibold">getkumpas.com/b/{slugFromName(name.trim() || EXAMPLE_NAME)}</b>
      </p>
    </form>
  );
}

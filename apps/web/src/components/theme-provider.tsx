'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { applyTheme, isDark, themeCookie, type ThemeChoice } from '@/lib/theme';

const DEVICE_DARK = '(prefers-color-scheme: dark)';

interface ThemeContextValue {
  choice: ThemeChoice;
  setChoice: (choice: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Keeps <html> on the right theme after the first paint (the head script, THEME_SCRIPT, sets it
 * before): on every page change, when the person picks another theme, and when the device
 * switches between light and dark while "system" is chosen.
 */
export function ThemeProvider({
  initialChoice,
  lightOnly = false,
  children,
}: {
  /** The cookie's choice, read on the server so the menus render it without a mismatch. */
  initialChoice: ThemeChoice;
  /** Every page is light: on a business's own domain, where the path does not say so. */
  lightOnly?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [choice, setChoiceState] = useState(initialChoice);
  // Read at once (not after mounting), so the first effect does not flash a dark device light.
  // Only effects use it, so the server's render and the first client render still match.
  const [deviceDark, setDeviceDark] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(DEVICE_DARK).matches,
  );

  useEffect(() => {
    const query = window.matchMedia(DEVICE_DARK);
    const onChange = (event: MediaQueryListEvent) => setDeviceDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    applyTheme(document.documentElement, !lightOnly && isDark(choice, pathname, deviceDark));
  }, [lightOnly, choice, pathname, deviceDark]);

  const setChoice = useCallback((next: ThemeChoice) => {
    document.cookie = themeCookie(next, window.location.protocol === 'https:');
    setChoiceState(next);
  }, []);

  const value = useMemo(() => ({ choice, setChoice }), [choice, setChoice]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider');
  return value;
}

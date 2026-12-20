'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { downloadFile } from '@/lib/download';
import { notify } from '@/lib/notify';

/** Downloads a CSV the API makes; a refusal or a network error shows as a toast. */
export function DownloadButton({
  path,
  filename,
  children,
}: {
  path: `/api/v1/${string}`;
  /** Used when the API's answer names no file. */
  filename: string;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    const error = await downloadFile(path, filename);
    setBusy(false);
    if (error) notify.error(error);
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void download()}
      disabled={busy}
    >
      <Download aria-hidden="true" />
      {busy ? 'Preparing…' : children}
    </Button>
  );
}

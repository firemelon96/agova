import { connection } from 'next/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerEnv } from '../../env';
import { getApiStatus, type ApiStatus } from '../../lib/api-status';

export const metadata = { title: 'System status · Kumpas' };

type Tone = 'success' | 'danger' | 'warning';
type Check = { label: string; tone: Tone };

function describe(status: ApiStatus): { api: Check; database: Check } {
  switch (status.state) {
    case 'ready':
    case 'not-ready': {
      const databaseOk = status.readiness.checks.database === 'ok';
      return {
        api:
          status.state === 'ready'
            ? { label: 'Ready', tone: 'success' }
            : { label: 'Not ready', tone: 'danger' },
        database: databaseOk
          ? { label: 'OK', tone: 'success' }
          : { label: 'Unavailable', tone: 'danger' },
      };
    }
    case 'unreachable':
      return {
        api: { label: 'Unreachable', tone: 'danger' },
        database: { label: 'Unknown', tone: 'warning' },
      };
    case 'invalid-response':
      return {
        api: { label: 'Unexpected response', tone: 'warning' },
        database: { label: 'Unknown', tone: 'warning' },
      };
  }
}

export default async function StatusPage() {
  // Render per request: status must never be prerendered at build time.
  await connection();
  const status = await getApiStatus(getServerEnv().API_INTERNAL_URL);
  const checks = describe(status);
  const rows = [
    { name: 'API', testId: 'api-status', check: checks.api },
    { name: 'Database', testId: 'database-status', check: checks.database },
  ];

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">System status</h1>
          </CardTitle>
          <CardDescription>Live checks of the Kumpas API and its database.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            {rows.map((row) => (
              <div key={row.name} className="flex items-center justify-between py-3 text-sm">
                <dt className="font-medium">{row.name}</dt>
                <dd>
                  <Badge variant={row.check.tone} data-testid={row.testId}>
                    {row.check.label}
                  </Badge>
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </main>
  );
}

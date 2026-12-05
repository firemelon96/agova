import { connection } from 'next/server';
import { getServerEnv } from '../../env';
import { getApiStatus, type ApiStatus } from '../../lib/api-status';

export const metadata = { title: 'System status · AGOVA' };

function describe(status: ApiStatus): { api: string; database: string } {
  switch (status.state) {
    case 'ready':
    case 'not-ready':
      return {
        api: status.state === 'ready' ? 'Ready' : 'Not ready',
        database: status.readiness.checks.database === 'ok' ? 'OK' : 'Unavailable',
      };
    case 'unreachable':
      return { api: 'Unreachable', database: 'Unknown' };
    case 'invalid-response':
      return { api: 'Unexpected response', database: 'Unknown' };
  }
}

export default async function StatusPage() {
  // Render per request: status must never be prerendered at build time.
  await connection();
  const status = await getApiStatus(getServerEnv().API_INTERNAL_URL);
  const { api, database } = describe(status);

  return (
    <main>
      <h1>System status</h1>
      <dl>
        <dt>API</dt>
        <dd data-testid="api-status">{api}</dd>
        <dt>Database</dt>
        <dd data-testid="database-status">{database}</dd>
      </dl>
    </main>
  );
}

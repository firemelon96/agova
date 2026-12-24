import type { ChildProcess } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { acceptInvitation } from './accounts';
import { assertPortFree, run, start, stop, waitForServer } from './processes';
import {
  API_ORIGIN,
  API_PORT,
  apiEnv,
  DATABASE_URL,
  E2E_DIR,
  OUTBOX_DIR,
  OWNER,
  REPO_DIR,
  WEB_ORIGIN,
  WEB_PORT,
  webEnv,
} from './settings';

const WEB_DIR = join(REPO_DIR, 'apps/web');
const NEXT = join(WEB_DIR, 'node_modules/next/dist/bin/next');
const API_DIST = join(REPO_DIR, 'apps/api/dist');

const compose = (...args: string[]) =>
  run({
    name: `docker compose ${args[0]}`,
    command: 'docker',
    args: ['compose', '--file', join(E2E_DIR, 'compose.yaml'), ...args],
    cwd: E2E_DIR,
    env: apiEnv,
  });

/** Removes the tests' own container (its data is in memory), then starts an empty one. */
async function freshDatabase() {
  await compose('down');
  await compose('up', '--detach', '--wait');
  await run({
    name: 'Migrations',
    command: 'pnpm',
    args: ['--filter', '@agova/db', 'db:deploy'],
    cwd: REPO_DIR,
    // Set here, so prisma.config.ts does not take DATABASE_URL from the root .env.
    env: { ...apiEnv, DATABASE_URL },
  });
}

/** Builds both apps as they are deployed. E2E_SKIP_BUILD=1 reuses the last build. */
async function build() {
  if (process.env['E2E_SKIP_BUILD'] === '1') return;
  await run({
    name: 'API build',
    command: 'pnpm',
    args: ['--filter', '@agova/api', 'build'],
    cwd: REPO_DIR,
    env: apiEnv,
  });
  await run({
    name: 'Web build',
    command: process.execPath,
    args: [NEXT, 'build'],
    cwd: WEB_DIR,
    env: webEnv,
  });
}

/** The operator's own command makes the business; its owner accepts the emailed invitation. */
async function createBusiness() {
  await run({
    name: 'Creating the business',
    command: process.execPath,
    args: [
      join(API_DIST, 'org-create.js'),
      ...['--name', OWNER.business],
      ...['--owner-email', OWNER.email],
      ...['--owner-name', OWNER.name],
    ],
    cwd: E2E_DIR,
    env: apiEnv,
  });
  await acceptInvitation(OWNER.email, OWNER.password);
}

export default async function globalSetup() {
  await Promise.all([assertPortFree(WEB_PORT), assertPortFree(API_PORT)]);
  await rm(OUTBOX_DIR, { recursive: true, force: true });

  const servers: ChildProcess[] = [];
  const teardown = async () => {
    await Promise.all(servers.map(stop));
    await compose('down');
  };

  try {
    await Promise.all([freshDatabase(), build()]);

    const api = start({
      name: 'API',
      command: process.execPath,
      args: [join(API_DIST, 'server.js')],
      cwd: E2E_DIR,
      env: apiEnv,
    });
    servers.push(api);
    const web = start({
      name: 'Web app',
      command: process.execPath,
      args: [NEXT, 'start', '--hostname', 'localhost', '--port', String(WEB_PORT)],
      cwd: WEB_DIR,
      env: webEnv,
    });
    servers.push(web);
    await Promise.all([
      waitForServer('The API', `${API_ORIGIN}/api/v1/health/ready`, api),
      waitForServer('The web app', `${WEB_ORIGIN}/sign-in`, web),
    ]);

    await createBusiness();
  } catch (err) {
    await teardown();
    throw err;
  }
  return teardown;
}

/**
 * Error reporting to Sentry for the API and the web server (PILOT_READINESS D3). Errors only: no
 * tracing, no session replay, no breadcrumbs, nothing from the browser.
 *
 * Built on @sentry/core alone: @sentry/node and @sentry/nextjs instrument through OpenTelemetry and
 * import hooks, which the API's single-file bundle cannot carry, and do much more than we need.
 *
 * Personal data never leaves the server. An event is rebuilt from an allowlist (`scrubEvent`):
 * the exception's type, a scrubbed message and stack frames (file, function, line), the tags the
 * caller sets, and the release. No request, user, IP address, cookie, header, query string, body
 * or local variable is sent, and emails, phone numbers, long tokens and URL queries are masked
 * in every message that is kept.
 */
import {
  Scope,
  createStackParser,
  createTransport,
  dedupeIntegration,
  linkedErrorsIntegration,
  type BaseTransportOptions,
  type ErrorEvent,
  type EventHint,
  type Exception,
  type StackFrame,
  type Transport,
} from '@sentry/core';
import { ServerRuntimeClient, nodeStackLineParser } from '@sentry/core/server';

export type ErrorTags = Record<string, string | number | undefined>;

export interface ErrorReporter {
  /** False when no DSN is set: capture does nothing. */
  readonly enabled: boolean;
  /** Reports an unexpected error. Never throws, never waits on the network. */
  capture(err: unknown, tags?: ErrorTags): void;
  /**
   * Reports a failure that has no error object, such as a background job's error-level log line.
   * Only `text` and the tags are sent.
   */
  message(text: string, tags?: ErrorTags): void;
  /** Waits up to `timeoutMs` for reports in flight, as on shutdown. */
  flush(timeoutMs?: number): Promise<boolean>;
}

export interface ErrorReporterOptions {
  /** The Sentry project's DSN. Unset: reporting is off. */
  dsn: string | undefined;
  /** Which app reports: tagged on every event, so one Sentry project serves both. */
  service: 'api' | 'web';
  environment: string;
  /** The deployed commit (KUMPAS_TAG). */
  release?: string | undefined;
  /** Tests only: replaces the HTTPS transport. */
  transport?: (options: BaseTransportOptions) => Transport;
}

const DISABLED: ErrorReporter = {
  enabled: false,
  capture: () => undefined,
  message: () => undefined,
  flush: () => Promise.resolve(true),
};

const MAX_TEXT = 500;
const MAX_TAG = 200;

/** Sends envelopes with the runtime's fetch; createTransport handles rate limits and the queue. */
export function fetchTransport(options: BaseTransportOptions): Transport {
  return createTransport(options, async (request) => {
    const response = await fetch(options.url, {
      method: 'POST',
      // A Uint8Array from the SDK is a plain byte view; fetch's types want an ArrayBuffer one.
      body: typeof request.body === 'string' ? request.body : new Uint8Array(request.body),
      headers: options.headers ?? {},
      signal: AbortSignal.timeout(10_000),
    });
    return {
      statusCode: response.status,
      headers: {
        'x-sentry-rate-limits': response.headers.get('x-sentry-rate-limits'),
        'retry-after': response.headers.get('retry-after'),
      },
    };
  });
}

export function createErrorReporter(options: ErrorReporterOptions): ErrorReporter {
  if (options.dsn === undefined || options.dsn === '') return DISABLED;

  const client = new ServerRuntimeClient({
    dsn: options.dsn,
    environment: options.environment,
    ...(options.release ? { release: options.release } : {}),
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    includeServerName: false,
    maxBreadcrumbs: 0,
    sendClientReports: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    stackParser: createStackParser(nodeStackLineParser()),
    integrations: [dedupeIntegration(), linkedErrorsIntegration()],
    transport: options.transport ?? fetchTransport,
    beforeSend: (event, hint) => scrubEvent(event, hint),
  });
  client.init();

  const scopeWith = (tags: ErrorTags): Scope => {
    const scope = new Scope();
    scope.setClient(client);
    scope.setTag('service', options.service);
    for (const [key, value] of Object.entries(tags)) {
      if (value !== undefined) scope.setTag(key, String(value));
    }
    return scope;
  };

  return {
    enabled: true,
    capture(err, tags = {}) {
      try {
        client.captureException(err, { originalException: err }, scopeWith(tags));
      } catch {
        // Reporting must never break the request or job that failed.
      }
    },
    message(text, tags = {}) {
      try {
        client.captureMessage(text, 'error', {}, scopeWith(tags));
      } catch {
        // As above.
      }
    },
    async flush(timeoutMs = 2000) {
      try {
        return await client.flush(timeoutMs);
      } catch {
        return false;
      }
    },
  };
}

const EMAIL = /[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+\.[a-z]{2,}/gi;
// Seven or more digits, allowing the spaces, dashes, dots and brackets of a phone number.
const PHONE = /\+?\d[\d\s().-]{5,}\d/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// Session tokens, keys, signed links: long runs with no spaces.
const TOKEN = /[A-Za-z0-9_\-+=]{32,}/g;
const QUERY = /\?[^\s"'`)]*/g;
const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Masks what could be personal data or a secret in a message, route or tag. */
export function scrubText(text: string, max = MAX_TEXT): string {
  const masked = text
    .replace(QUERY, '?[query]')
    .replace(EMAIL, '[email]')
    // UUIDs first: they are record ids, not personal data, and would otherwise read as tokens.
    .replace(UUID, ':id')
    .replace(TOKEN, '[token]')
    .replace(PHONE, '[number]');
  return masked.length > max ? `${masked.slice(0, max)}…` : masked;
}

/**
 * Prisma's messages can quote a query's arguments (an email, a name). Keep its class and error
 * code only, as the API's logs do (loggableError).
 */
function prismaSummary(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('clientVersion' in err)) return undefined;
  const { name, code } = err as { name?: unknown; code?: unknown };
  const type = typeof name === 'string' ? name : 'PrismaError';
  return typeof code === 'string' ? `${type} ${code}` : type;
}

function scrubFrame(frame: StackFrame): StackFrame {
  const kept: StackFrame = {};
  // Paths of the server's own files: no personal data.
  if (frame.filename !== undefined) kept.filename = frame.filename;
  if (frame.module !== undefined) kept.module = frame.module;
  if (frame.function !== undefined) kept.function = frame.function;
  if (frame.lineno !== undefined) kept.lineno = frame.lineno;
  if (frame.colno !== undefined) kept.colno = frame.colno;
  if (frame.in_app !== undefined) kept.in_app = frame.in_app;
  return kept;
}

function scrubException(exception: Exception, prisma: string | undefined): Exception {
  const kept: Exception = {};
  if (exception.type !== undefined) kept.type = exception.type;
  if (prisma !== undefined) kept.value = prisma;
  else if (exception.value !== undefined) kept.value = scrubText(exception.value);
  if (exception.mechanism !== undefined) {
    kept.mechanism = { type: exception.mechanism.type, handled: exception.mechanism.handled };
  }
  if (exception.stacktrace?.frames !== undefined) {
    kept.stacktrace = { frames: exception.stacktrace.frames.map(scrubFrame) };
  }
  return kept;
}

/**
 * Rebuilds an event from what may be sent (see the module comment). Exported for tests; the
 * client runs it on every event.
 */
export function scrubEvent(event: ErrorEvent, hint: EventHint = {}): ErrorEvent {
  const prisma = prismaSummary(hint.originalException);
  const values = event.exception?.values ?? [];
  const kept: ErrorEvent = { type: undefined };
  if (values.length > 0) {
    kept.exception = {
      // The outermost error is last; only it carries Prisma's message in hint.originalException.
      values: values.map((value, index) =>
        scrubException(value, index === values.length - 1 ? prisma : undefined),
      ),
    };
  }
  for (const key of [
    'event_id',
    'timestamp',
    'level',
    'platform',
    'release',
    'environment',
    'sdk',
  ] as const) {
    if (event[key] !== undefined) (kept as unknown as Record<string, unknown>)[key] = event[key];
  }
  if (event.message !== undefined) kept.message = scrubText(event.message);
  if (event.tags !== undefined) {
    kept.tags = Object.fromEntries(
      Object.entries(event.tags).map(([key, value]) => {
        const text = String(value);
        // A request id matches the log line it came from, so it is kept as it is when it looks
        // like one (the API makes UUIDs and accepts only short safe ids from callers).
        if (key === 'requestId' && REQUEST_ID.test(text)) return [key, text];
        return [key, scrubText(text, MAX_TAG)];
      }),
    );
  }
  const runtime = event.contexts?.['runtime'];
  if (runtime !== undefined) kept.contexts = { runtime };
  return kept;
}

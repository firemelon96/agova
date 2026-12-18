// Request-log redaction for URLs (ADR-0009 review item L4, ADR-0010). Auth flows put single-use
// tokens in URLs: the password-reset link carries one in the path
// (/api/auth/reset-password/<token>), and verification links and redirects carry one in the query
// string. Logs keep the path and parameter names but never the values.

export const REDACTED = '[REDACTED]';

// The password-reset token, and a PayMongo connection's webhook token (its address's last part).
const TOKEN_PATH_SEGMENT = /(\/reset-password\/|\/webhooks\/paymongo\/[^/?#]+\/)[^/?#]+/g;

function redactQuery(query: string): string {
  if (query === '') return '';
  return query
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      // A bare entry ("?abc") may itself be a token.
      return eq === -1 ? REDACTED : `${pair.slice(0, eq)}=${REDACTED}`;
    })
    .join('&');
}

/**
 * Redacts a relative or absolute URL: every query value, any fragment, and the token segment of
 * reset-password and PayMongo webhook paths. Scheme, host, path, and parameter names are kept for debugging.
 */
export function redactUrl(url: string): string {
  const hashAt = url.indexOf('#');
  const withoutHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = withoutHash.indexOf('?');
  const path = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  const query = queryAt === -1 ? null : withoutHash.slice(queryAt + 1);

  let result = path.replace(TOKEN_PATH_SEGMENT, `$1${REDACTED}`);
  if (query !== null) result += `?${redactQuery(query)}`;
  if (hashAt !== -1) result += `#${REDACTED}`;
  return result;
}

function redactRecordValues(record: unknown): unknown {
  if (typeof record !== 'object' || record === null) return record;
  return Object.fromEntries(Object.keys(record).map((key) => [key, REDACTED]));
}

type Headers = Record<string, unknown>;

function redactUrlHeader(headers: Headers, name: string): Headers {
  const value = headers[name];
  return typeof value === 'string' ? { ...headers, [name]: redactUrl(value) } : headers;
}

interface SerializedRequestLike {
  url?: unknown;
  query?: unknown;
  params?: unknown;
  headers?: unknown;
  [key: string]: unknown;
}

interface SerializedResponseLike {
  headers?: unknown;
  [key: string]: unknown;
}

/**
 * pino-http serializers. They receive pino's serialized request/response objects and return
 * redacted copies; the live request and response are never modified.
 */
export const requestLogSerializers = {
  req(req: SerializedRequestLike): SerializedRequestLike {
    const headers =
      typeof req.headers === 'object' && req.headers !== null
        ? redactUrlHeader(req.headers as Headers, 'referer')
        : req.headers;
    const params =
      typeof req.params === 'object' && req.params !== null && 'splat' in req.params
        ? { ...req.params, splat: REDACTED }
        : req.params;
    return {
      ...req,
      ...(typeof req.url === 'string' ? { url: redactUrl(req.url) } : {}),
      query: redactRecordValues(req.query),
      params,
      headers,
    };
  },
  res(res: SerializedResponseLike): SerializedResponseLike {
    if (typeof res.headers !== 'object' || res.headers === null) return res;
    return { ...res, headers: redactUrlHeader(res.headers as Headers, 'location') };
  },
};

/**
 * Structured JSON logging. Every request log line carries:
 * timestamp, level, requestId, traceId, tenantId, userId, durationMs.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'guardvault-api' },
  timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.refreshToken',
    ],
    censor: '[REDACTED]',
  },
});

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
const TRACEPARENT_PATTERN = /^[\da-f]{2}-([\da-f]{32})-[\da-f]{16}-[\da-f]{2}$/;

/** W3C trace-context: reuse the caller's trace id so logs correlate across services. */
function traceIdOf(req: IncomingMessage): string {
  const header = req.headers.traceparent;
  const match = typeof header === 'string' ? TRACEPARENT_PATTERN.exec(header) : null;
  return match?.[1] ?? randomBytes(16).toString('hex');
}

const traced = new WeakSet<IncomingMessage>();

export const httpLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customAttributeKeys: { responseTime: 'durationMs' },
  // Called at request start (bind ids once, top-level) and again at response end (auth is known by then).
  customProps(req) {
    const auth = (req as { auth?: { tenantId: string; userId: string | null } }).auth;
    const props: Record<string, string | undefined> = { tenantId: auth?.tenantId, userId: auth?.userId ?? undefined };
    if (!traced.has(req)) {
      traced.add(req);
      props.requestId = String(req.id);
      props.traceId = traceIdOf(req);
    }
    return props;
  },
  customLogLevel(_req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req: (req: { method: string; url: string; remoteAddress?: string }) => ({
      method: req.method,
      url: req.url,
      ip: req.remoteAddress,
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
  },
  autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
});

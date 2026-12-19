import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, REPORTED } from '../../src/logger';

describe('log redaction', () => {
  it('hides payment gateway keys and their sealed forms one level down', () => {
    const lines: string[] = [];
    const logger = createLogger(
      { LOG_LEVEL: 'info' },
      new Writable({
        write(chunk: Buffer, _encoding, callback) {
          lines.push(chunk.toString());
          callback();
        },
      }),
    );
    logger.info({
      input: { secretKey: 'sk_test_LEAK1', publicKey: 'pk_test_visible' },
      row: { secretKeyCiphertext: 'v1.LEAK2', webhookSecretCiphertext: 'v1.LEAK3' },
      hook: { secret: 'whsk_LEAK4' },
    });
    const output = lines.join('');
    expect(output).not.toMatch(/LEAK/);
    expect(output).toContain('pk_test_visible');
    expect(output.match(/\[REDACTED\]/g)).toHaveLength(4);
  });

  it("hides a webhook's signature header", () => {
    const lines: string[] = [];
    const logger = createLogger(
      { LOG_LEVEL: 'info' },
      new Writable({
        write(chunk: Buffer, _encoding, callback) {
          lines.push(chunk.toString());
          callback();
        },
      }),
    );
    logger.info({ req: { headers: { 'paymongo-signature': 'LEAK5', 'user-agent': 'PayMongo' } } });
    const output = lines.join('');
    expect(output).not.toMatch(/LEAK/);
    expect(output).toContain('PayMongo');
  });
});

describe('error log sink', () => {
  function logged() {
    const entries: { err: Error | undefined; event: string | undefined; message: string }[] = [];
    const logger = createLogger(
      { LOG_LEVEL: 'info' },
      new Writable({ write: (_chunk, _encoding, callback) => callback() }),
      (entry) => entries.push(entry),
    );
    return { entries, logger };
  }

  it('passes error-level lines on with their event and error only', () => {
    const { entries, logger } = logged();
    const err = new Error('boom');
    logger.info({ event: 'hold.released' }, 'Hold released');
    logger.warn({ event: 'webhook.ignored' }, 'Ignored');
    logger.error({ event: 'hold.sweep_failed', email: 'ana@example.com' }, 'Hold sweep failed');
    logger.child({ reqId: 'r1' }).error({ err }, 'Shutdown failed');
    logger.fatal('Down');

    expect(entries).toEqual([
      { err: undefined, event: 'hold.sweep_failed', message: 'Hold sweep failed' },
      { err, event: undefined, message: 'Shutdown failed' },
      { err: undefined, event: undefined, message: 'Down' },
    ]);
  });

  it('skips a line whose error was already reported', () => {
    const { entries, logger } = logged();
    logger.error({ err: new Error('boom'), [REPORTED]: true }, 'Unhandled error');
    expect(entries).toEqual([]);
  });
});

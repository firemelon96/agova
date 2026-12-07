import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logger';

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

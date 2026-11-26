import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { generateKeyPairSync, sign } from 'node:crypto';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsTelnyx } from '@leyyo/sms-telnyx';
import { KEYS } from './telnyx-api.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
/** The raw 32 bytes of the public key, as base64. */
const RAW = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');

afterEach(() => {
  smses.$testReset();
});

/** A webhook as Telnyx posts it, signed now. */
const webhookOf = (body: unknown, timestampS = Math.floor(Date.now() / 1000)) => {
  const text = JSON.stringify(body);
  const signature = sign(null, Buffer.from(`${String(timestampS)}|${text}`), privateKey);
  return {
    headers: {
      'telnyx-signature-ed25519': signature.toString('base64'),
      'telnyx-timestamp': String(timestampS),
    },
    body: text,
  };
};

const FINALIZED = {
  data: {
    event_type: 'message.finalized',
    id: 'e-1',
    occurred_at: '2026-11-26T10:00:00.000+00:00',
    payload: {
      id: 'm-1',
      to: [
        { phone_number: '+905550000001', status: 'delivered' },
        { phone_number: '+905550000002', status: 'delivery_failed' },
      ],
      errors: [{ code: '40300', title: 'unreachable' }],
    },
  },
};

describe('delivery reports', () => {
  test('[sms-t279] a signed message.finalized is one report per recipient, with a raw or SPKI key', async () => {
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    for (const [name, key] of [
      ['raw', RAW],
      ['spki', spki],
    ] as const) {
      const sms = SmsTelnyx.named(name)
        .configure({ ...KEYS, publicKey: key })
        .attach();
      const reports = await sms.report(webhookOf(FINALIZED));
      assert.deepEqual(
        reports.map((r) => [r.to, r.status]),
        [
          ['+905550000001', 'delivered'],
          ['+905550000002', 'failed'],
        ],
      );
      assert.equal(reports[0]?.at, '2026-11-26T10:00:00.000Z');
    }
  });

  test('[sms-t280] a changed body, an old timestamp or no key is refused', async () => {
    const sms = SmsTelnyx.configure({ ...KEYS, publicKey: RAW }).attach();
    const good = webhookOf(FINALIZED);
    const changed = { ...good, body: good.body.replace('delivered', 'sent') };
    const old = webhookOf(FINALIZED, Math.floor(Date.now() / 1000) - 600);
    for (const notification of [changed, old]) {
      assert.ok(
        (await testTool.rejectionOf(sms.report(notification))) instanceof SmsReportSignatureError,
      );
    }
    const keyless = SmsTelnyx.named('keyless').configure(KEYS).attach();
    const error = (await testTool.rejectionOf(keyless.report(good))) as DeveloperError;
    assert.equal(error.code, 'leyyo.sms.telnyx.no-public-key');
  });
});

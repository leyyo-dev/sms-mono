import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsPlivo } from '@leyyo/sms-plivo';
import { KEYS } from './plivo-api.ts';

const STATUS_URL = 'https://velo.example/sms/plivo';

afterEach(() => {
  smses.$testReset();
});

/** A status callback as Plivo posts it, signed over the address and the nonce (V2). */
const callbackOf = (fields: Record<string, string>, token = KEYS.authToken) => {
  const nonce = '05429567804466091622';
  return {
    url: `${STATUS_URL}?x=1`,
    headers: {
      'X-Plivo-Signature-V2': createHmac('sha256', token)
        .update(`${STATUS_URL}${nonce}`)
        .digest('base64'),
      'X-Plivo-Signature-V2-Nonce': nonce,
    },
    body: new URLSearchParams(fields).toString(),
  };
};

describe('delivery reports', () => {
  test('[sms-t278] a signed status callback is one report; another token or nonce is refused', async () => {
    const sms = SmsPlivo.configure({ ...KEYS, statusUrl: STATUS_URL }).attach();
    const fields = {
      MessageUUID: 'u-1',
      Status: 'undelivered',
      To: '905550000001',
      ErrorCode: '30',
    };
    assert.deepEqual(await sms.report(callbackOf(fields)), [
      {
        messageId: 'u-1',
        to: '+905550000001',
        status: 'failed',
        providerStatus: 'undelivered',
        reason: '30',
      },
    ]);
    const delivered = await sms.report(
      callbackOf({ ...fields, Status: 'delivered', ErrorCode: '000' }),
    );
    assert.equal(delivered[0]?.reason, undefined);
    const other = callbackOf(fields, 'other-token');
    const changed = {
      ...callbackOf(fields),
      headers: { ...callbackOf(fields).headers, 'X-Plivo-Signature-V2-Nonce': '1' },
    };
    for (const notification of [other, changed]) {
      assert.ok(
        (await testTool.rejectionOf(sms.report(notification))) instanceof SmsReportSignatureError,
      );
    }
  });
});

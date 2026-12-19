import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsDexatel } from '@leyyo/sms-dexatel';
import { KEYS } from './dexatel-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A delivery report as Dexatel posts it to the webhook's address, signed over its body. */
function reportOf(
  fields: Record<string, unknown>,
  secret = KEYS.webhookSecret,
  encoding: 'hex' | 'base64' = 'base64',
) {
  const body = JSON.stringify({
    data: {
      account_id: '11111111-0000-4000-8000-000000000001',
      message_id: 'm-1',
      event: 'delivery',
      status: 'delivered',
      channel: 'sms',
      to: '447700900123',
      mccmnc: '23415',
      price: 0.05,
      timestamp: '2026-12-18 10:00:00',
      payload: 'R-1001',
      ...fields,
    },
  });
  return {
    url: 'https://velo.example/sms/dexatel',
    headers: {
      'X-Dexatel-Signature': createHmac('sha256', secret).update(body).digest(encoding),
    },
    body,
  };
}

describe('delivery reports', () => {
  test('[sms-t942] a signed report (base64 or hex) is one report by its status; another channel or event is left out; a wrong or missing signature is refused', async () => {
    const sms = SmsDexatel.configure(KEYS).attach();
    const read = async (
      fields: Record<string, unknown>,
      encoding: 'hex' | 'base64' = 'base64',
    ): Promise<unknown[]> =>
      (await sms.report(reportOf(fields, KEYS.webhookSecret, encoding))).map((r) => [
        r.messageId,
        r.to ?? null,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]);
    assert.deepEqual(await read({}), [
      ['m-1', '+447700900123', 'delivered', 'delivered', null, null],
    ]);
    assert.deepEqual(await read({ status: 'FAILED' }, 'hex'), [
      ['m-1', '+447700900123', 'failed', 'FAILED', null, null],
    ]);
    assert.deepEqual(await read({ status: 'REJECTED' }), [
      ['m-1', '+447700900123', 'rejected', 'REJECTED', null, null],
    ]);
    assert.deepEqual(await read({ status: 'EXPIRED' }), [
      ['m-1', '+447700900123', 'expired', 'EXPIRED', null, null],
    ]);
    assert.deepEqual(await read({ status: 'SOMETHING' }), [
      ['m-1', '+447700900123', 'unknown', 'SOMETHING', null, null],
    ]);
    assert.deepEqual(await read({ channel: 'VIBER' }), []);
    assert.deepEqual(await read({ event: 'message' }), []);
    assert.deepEqual(await read({ message_id: null }), []);

    const wrong = await testTool.rejectionOf(sms.report(reportOf({}, 'another-secret')));
    assert.ok(wrong instanceof SmsReportSignatureError);
    const unsigned = reportOf({});
    const none = await testTool.rejectionOf(sms.report({ ...unsigned, headers: {} }));
    assert.ok(none instanceof SmsReportSignatureError);
    const signedBody = '{"other":1}';
    const noData = await testTool.rejectionOf(
      sms.report({
        url: '/reports',
        headers: {
          'X-Dexatel-Signature': createHmac('sha256', KEYS.webhookSecret)
            .update(signedBody)
            .digest('base64'),
        },
        body: signedBody,
      }),
    );
    assert.ok(noData instanceof SmsReportSignatureError);

    const noSecret = SmsDexatel.named('no-secret').configure({ apiKey: KEYS.apiKey }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(noSecret.report(reportOf({}))),
      'leyyo.sms.dexatel.no-webhook-secret',
    );
  });
});

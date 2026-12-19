import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsMessente } from '@leyyo/sms-messente';
import { KEYS } from './messente-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A delivery report as Messente posts it to `dlr_url`, signed over its body (hex). */
function reportOf(
  fields: Record<string, unknown>,
  password = KEYS.password,
  encoding: 'hex' | 'base64' = 'hex',
) {
  const body = JSON.stringify({
    sender: 'Velo',
    omnimessage_id: '11111111-0000-4000-8000-000000000001',
    timestamp: '2026-12-18T08:09:42.389630',
    price_info: { part_price: '0.04', parts_count: 1, total_price: '0.04' },
    ...fields,
  });
  return {
    url: 'https://velo.example/sms/messente',
    headers: {
      'X-Messente-Signature': createHmac('sha256', password).update(body).digest(encoding),
    },
    body,
  };
}

const DELIVERED = {
  status: 'DELIVRD',
  err: 0,
  error: null,
  message_id: 'm-1',
  to: '+447700900123',
  channel: 'sms',
};

describe('delivery reports', () => {
  test('[sms-t826] a signed report is one report by its status; err is the reason of a failure', async () => {
    const sms = SmsMessente.configure(KEYS).attach();
    const read = async (fields: Record<string, unknown>): Promise<unknown[]> =>
      (await sms.report(reportOf(fields))).map((r) => [
        r.messageId,
        r.to ?? null,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]);
    assert.deepEqual(await read(DELIVERED), [
      ['m-1', '+447700900123', 'delivered', 'DELIVRD', null, null],
    ]);
    assert.deepEqual(
      await read({ ...DELIVERED, status: 'UNDELIV', err: 3, error: 'Invalid number' }),
      [['m-1', '+447700900123', 'failed', 'UNDELIV', '3', null]],
    );
    assert.deepEqual(await read({ ...DELIVERED, status: 'EXPIRED', err: 2 }), [
      ['m-1', '+447700900123', 'expired', 'EXPIRED', '2', null],
    ]);
    assert.deepEqual(await read({ ...DELIVERED, status: 'ACK' }), [
      ['m-1', '+447700900123', 'sent', 'ACK', null, null],
    ]);
    assert.deepEqual(await read({ ...DELIVERED, status: 'REJECTD', err: 7, error: 'Sender' }), [
      ['m-1', '+447700900123', 'rejected', 'REJECTD', '7', null],
    ]);
    // Another channel of the omnimessage is left out.
    assert.deepEqual(await read({ ...DELIVERED, channel: 'whatsapp' }), []);
    // A base64 signature is taken too.
    const base64 = await sms.report(reportOf(DELIVERED, KEYS.password, 'base64'));
    assert.equal(base64[0]?.status, 'delivered');
  });

  test('[sms-t827] another password, a changed body or no signature is refused', async () => {
    const sms = SmsMessente.configure(KEYS).attach();
    const good = reportOf(DELIVERED);
    const cases = [
      reportOf(DELIVERED, 'other-password'),
      { ...good, body: good.body.replace('DELIVRD', 'UNDELIV') },
      { ...good, headers: {} },
    ];
    for (const notification of cases) {
      assert.ok(
        (await testTool.rejectionOf(sms.report(notification))) instanceof SmsReportSignatureError,
      );
    }
  });
});

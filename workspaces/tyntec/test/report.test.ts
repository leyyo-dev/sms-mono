import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsTyntec } from '@leyyo/sms-tyntec';
import { KEYS } from './tyntec-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The JSON body of a delivery report of tyntec: the status of the message. */
function bodyOf(status: string, errorCode?: string): string {
  return JSON.stringify({
    requestId: 'e74db8d4-77ad-4671-8feb-9bc76b0df188',
    status,
    from: 'Velo',
    to: '+447700900123',
    reference: 'R-1001',
    doneDate: '2026-12-18T10:51:06+0100',
    size: 1,
    overallPrice: '0.01',
    ...(errorCode === undefined ? {} : { errorCode }),
    parts: [{ partId: '1', deliveryState: status, price: '0.01', currency: 'EUR' }],
  });
}

describe('delivery reports', () => {
  test('[sms-t981] a POST report is one report from its JSON body; the states map, errorCode the reason', async () => {
    const sms = SmsTyntec.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const headers = { 'Content-Type': 'application/json' };
    const delivered = await sms.report({
      url: '/sms/tyntec?secret=k',
      headers,
      body: bodyOf('DELIVERED'),
    });
    assert.deepEqual(delivered, [
      {
        messageId: 'e74db8d4-77ad-4671-8feb-9bc76b0df188',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'DELIVERED',
        at: '2026-12-18T09:51:06.000Z',
      },
    ]);
    const states: [string, string | undefined, string, string | undefined][] = [
      ['ACCEPTED', undefined, 'queued', undefined],
      ['BUFFERED', undefined, 'sent', undefined],
      ['UNDELIVERABLE', '1', 'failed', '1'],
      ['REJECTED', undefined, 'rejected', 'REJECTED'],
      ['EXPIRED', '27', 'expired', '27'],
      ['SOMETHING', undefined, 'unknown', 'SOMETHING'],
    ];
    for (const [given, code, status, reason] of states) {
      const [r] = await sms.report({
        url: '/sms/tyntec?secret=k',
        headers,
        body: bodyOf(given, code),
      });
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
    }
    // No requestId, no report.
    assert.deepEqual(
      await sms.report({ url: '/sms/tyntec?secret=k', headers, body: '{"status":"DELIVERED"}' }),
      [],
    );
  });

  test('[sms-t984] a GET report reads its query; a wrong or missing secret is refused', async () => {
    const sms = SmsTyntec.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const [query] = await sms.report({
      url: '/sms/tyntec?secret=k&requestId=a1&status=DELIVERED&to=12025550142',
      headers: {},
      body: '',
    });
    assert.deepEqual(
      [query?.messageId, query?.to, query?.status],
      ['a1', '+12025550142', 'delivered'],
    );
    for (const url of ['/sms/tyntec?secret=x&requestId=a3', '/sms/tyntec?requestId=a3']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body: '' }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsTyntec.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/tyntec?secret=k&requestId=a3', headers: {}, body: '' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

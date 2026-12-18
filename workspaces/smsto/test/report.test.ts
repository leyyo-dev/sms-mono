import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSmsto } from '@leyyo/sms-smsto';
import { KEYS } from './smsto-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t677] a JSON callback is one report, errorCode the reason; Viber and Verify callbacks give none', async () => {
    const sms = SmsSmsto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const report = (body: unknown): ReturnType<SmsSmsto['report']> =>
      sms.report({
        url: '/sms/smsto?secret=k',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const delivered = await report({
      trackingId: '449-1754481-7be6-cc1f-651407fa-eedea',
      messageId: '449-1754481-d593-ef1e-df2b77b8-b29d1',
      phone: '+447700900123',
      status: 'DELIVERED',
      type: 'messaging',
      channel: 'sms',
      parts: 1,
      price: 0.044,
      senderId: 'Velo',
    });
    assert.deepEqual(delivered, [
      {
        messageId: '449-1754481-d593-ef1e-df2b77b8-b29d1',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'DELIVERED',
      },
    ]);
    const failed = await report({
      messageId: '449-1754482-0250-c360-9ca0f728-4e3d6',
      phone: '12025550142',
      status: 'FAILED',
      parts: 1,
      errorCode: '2',
      errorMessage: 'Unknown Base Station',
    });
    assert.deepEqual(
      failed.map((r) => [r.to, r.status, r.reason]),
      [['+12025550142', 'failed', '2']],
    );
    assert.deepEqual(await report({ messageId: 'x', status: 'DELIVERED', channel: 'viber' }), []);
    assert.deepEqual(await report({ id: 'x', status: 'verified', type: 'verification' }), []);
  });

  test('[sms-t678] a form callback reads the same; the statuses map; a wrong or missing secret is refused', async () => {
    const sms = SmsSmsto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const form = (status: string): string =>
      new URLSearchParams({
        trackingId: '185c9d63-dae2-4614-b0f4-48453e870dcf',
        messageId: 'e7745289-7236-497f-acf2-f9cfd6a86f16',
        phone: '+447700900123',
        status,
        parts: '1',
        price: '0.015',
      }).toString();
    const statuses: [string, string, string | undefined][] = [
      ['SENT', 'sent', undefined],
      ['DELIVERED', 'delivered', undefined],
      ['FAILED', 'failed', 'FAILED'],
      ['EXPIRED', 'unknown', 'EXPIRED'],
      ['REJECTED', 'rejected', 'REJECTED'],
      ['NO_FUNDS', 'rejected', 'NO_FUNDS'],
      ['UNSUBSCRIBED', 'rejected', 'UNSUBSCRIBED'],
      ['ONGOING', 'unknown', 'ONGOING'],
    ];
    for (const [given, status, reason] of statuses) {
      const [r] = await sms.report({
        url: '/sms/smsto?secret=k',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form(given),
      });
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
      assert.equal(r.messageId, 'e7745289-7236-497f-acf2-f9cfd6a86f16');
    }
    for (const url of ['/sms/smsto?secret=x', '/sms/smsto']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body: form('SENT') }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsSmsto.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/smsto?secret=k', headers: {}, body: form('SENT') }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsTextmagic } from '@leyyo/sms-textmagic';
import { KEYS } from './textmagic-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A delivery status callback of Textmagic: the message resource and the `referenceId`. */
function callbackOf(status: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 4991,
    sender: 'Velo',
    receiver: '447700900123',
    text: 'Your bike waits at the branch.',
    price: 0.04,
    status,
    partsCount: 1,
    messageTime: '2026-12-18T09:48:24+0000',
    charset: 'ISO-8859-1',
    country: 'GB',
    referenceId: 1001,
    ...extra,
  });
}

describe('delivery reports', () => {
  test('[sms-t866] a JSON callback is one report: id, receiver, the time; rejectReason the reason', async () => {
    const sms = SmsTextmagic.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const report = (body: string): ReturnType<SmsTextmagic['report']> =>
      sms.report({
        url: '/sms/textmagic?secret=k',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    assert.deepEqual(await report(callbackOf('d', { deliveredAt: '2026-12-18T09:48:30+0000' })), [
      {
        messageId: '4991',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'd',
        at: '2026-12-18T09:48:30.000Z',
      },
    ]);
    const [rejected] = await report(callbackOf('j', { rejectReason: 'a' }));
    assert.equal(rejected?.status, 'rejected');
    assert.equal(rejected.reason, 'a');
    assert.equal(rejected.at, '2026-12-18T09:48:24.000Z');
    assert.deepEqual(await report(JSON.stringify({ status: 'd' })), []);
  });

  test('[sms-t867] the statuses map; a form reads the same; a wrong or missing secret is refused', async () => {
    const sms = SmsTextmagic.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const statuses: [string, string, string | undefined][] = [
      ['q', 'queued', undefined],
      ['s', 'queued', undefined],
      ['r', 'sent', undefined],
      ['a', 'sent', undefined],
      ['b', 'sent', undefined],
      ['d', 'delivered', undefined],
      ['e', 'failed', 'e'],
      ['f', 'failed', 'f'],
      ['j', 'rejected', 'j'],
      ['g', 'rejected', 'g'],
      ['u', 'unknown', 'u'],
      ['p', 'unknown', 'p'],
    ];
    for (const [given, status, reason] of statuses) {
      const [r] = await sms.report({
        url: '/sms/textmagic?secret=k',
        headers: { 'content-type': 'application/json' },
        body: callbackOf(given),
      });
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
    }
    const [form] = await sms.report({
      url: '/sms/textmagic?secret=k',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id: '4992', receiver: '12025550142', status: 'f' }).toString(),
    });
    assert.deepEqual([form?.messageId, form?.to, form?.status], ['4992', '+12025550142', 'failed']);
    for (const url of ['/sms/textmagic?secret=x', '/sms/textmagic']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body: callbackOf('d') }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsTextmagic.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/textmagic?secret=k', headers: {}, body: callbackOf('d') }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

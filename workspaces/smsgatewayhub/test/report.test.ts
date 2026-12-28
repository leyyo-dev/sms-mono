import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmsgatewayhub } from '@leyyo/sms-smsgatewayhub';
import { KEYS } from './smsgatewayhub-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The documented event of a delivered SMS, its number made up (no Indian number starts with 0). */
function eventOf(extra: object = {}): string {
  return JSON.stringify({
    mobile: '0000000000',
    message_id: 'abc123',
    status: 'DELIVERED',
    time: '2026-04-30 18:30:00',
    ...extra,
  });
}

describe('delivery reports', () => {
  test('[sms-t1643] an event by its message id; the number only with its country, no time without a zone', async () => {
    const sms = SmsSmsgatewayhub.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = (body: string): Promise<readonly SmsReport[]> =>
      sms.report({ url: '/sms/smsgatewayhub?secret=k', headers: {}, body });
    assert.deepEqual(await read(eventOf()), [
      { messageId: 'abc123', status: 'delivered', providerStatus: 'DELIVERED' },
    ]);
    const [whole] = await read(eventOf({ mobile: '910000000000' }));
    assert.equal(whole?.to, '+910000000000');
    const cases: [string, string, string | null][] = [
      ['Message in Queue', 'queued', null],
      ['Submitted to Carrier', 'sent', null],
      ['Delivered', 'delivered', null],
      ['EXPIRED', 'expired', 'EXPIRED'],
      ['Undelivered', 'failed', 'Undelivered'],
      ['REJECTED', 'rejected', 'REJECTED'],
      ['VELO', 'unknown', 'VELO'],
    ];
    for (const [providerStatus, status, reason] of cases) {
      const [report] = await read(eventOf({ status: providerStatus }));
      assert.deepEqual([report?.status, report?.reason ?? null], [status, reason]);
    }
    assert.deepEqual(await read(eventOf({ message_id: '' })), []);
    // An incoming message.
    assert.deepEqual(await read(eventOf({ status: undefined })), []);
  });

  test('[sms-t1644] a wrong or no secret and a body that is no JSON object are refused; no reportSecret is a developer error', async () => {
    const sms = SmsSmsgatewayhub.configure({ ...KEYS, reportSecret: 'k' }).attach();
    for (const [url, body] of [
      ['/sms/smsgatewayhub?secret=x', eventOf()],
      ['/sms/smsgatewayhub', eventOf()],
      ['/sms/smsgatewayhub?secret=k', '{'],
      ['/sms/smsgatewayhub?secret=k', '[]'],
    ] as const) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, `${url} ${body}: ${String(e)}`);
    }
    const bare = SmsSmsgatewayhub.named('bare').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(bare.report({ headers: {}, body: eventOf() })),
      'leyyo.sms.report.no-secret',
    );
  });
});

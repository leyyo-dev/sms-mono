import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsFiretext } from '@leyyo/sms-firetext';
import { KEYS } from './firetext-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The form of a delivery receipt of FireText. */
function receiptOf(status: string, extra: Readonly<Record<string, string>> = {}): string {
  return new URLSearchParams({
    mobile: '447700900123',
    status,
    reference: '0f8fad5bd9cb469fa16570867728950e',
    time: '2026-12-28 10:00:00',
    ...extra,
  }).toString();
}

describe('delivery reports', () => {
  test('[sms-t1189] a receipt is one report by its reference; the statuses map, the time without a zone is left out', async () => {
    const sms = SmsFiretext.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = (body: string): ReturnType<SmsFiretext['report']> =>
      sms.report({ url: '/sms/firetext?secret=k', headers: {}, body });
    assert.deepEqual(await read(receiptOf('0')), [
      {
        messageId: '0f8fad5bd9cb469fa16570867728950e',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: '0',
      },
    ]);
    const statuses: [string, string, string | undefined][] = [
      ['1', 'rejected', '1'],
      ['2', 'sent', undefined],
      ['9', 'unknown', '9'],
    ];
    for (const [given, status, reason] of statuses) {
      const [report] = await read(receiptOf(given));
      assert.equal(report?.status, status, given);
      assert.equal(report.reason, reason, given);
    }
    const numbers: [string, string | undefined][] = [
      ['07700900123', '+447700900123'],
      ['+447700900123', '+447700900123'],
      ['0012025550142', '+12025550142'],
      ['12025550142', '+12025550142'],
      ['', undefined],
    ];
    for (const [mobile, to] of numbers) {
      const [report] = await read(receiptOf('0', { mobile }));
      assert.equal(report?.to, to, mobile);
    }
    // A message sent without the driver: nothing ties it to a send.
    assert.deepEqual(await read(receiptOf('0', { reference: '' })), []);
  });

  test('[sms-t1190] a wrong or missing secret is refused; no reportSecret is a developer error', async () => {
    const sms = SmsFiretext.configure({ ...KEYS, reportSecret: 'k' }).attach();
    for (const url of ['/sms/firetext?secret=x', '/sms/firetext']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body: receiptOf('0') }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsFiretext.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/firetext?secret=k', headers: {}, body: receiptOf('0') }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsWebsms } from '@leyyo/sms-websms';
import { KEYS } from './websms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A delivery report of websms (`messageType` `deliveryReport`). */
function reportOf(status: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    messageType: 'deliveryReport',
    notificationId: '050f9005180a2a212469',
    transferId: '0051949fe700053c4615',
    senderAddress: '12025550100',
    recipientAddress: '12025550142',
    deliveryReportMessageStatus: status,
    sentOn: '2026-12-18T10:00:00.000+01:00',
    deliveredOn: '2026-12-18T10:00:05.000+01:00',
    deliveredAs: 'sms',
    clientMessageId: 'R-1001',
    ...extra,
  });
}

describe('delivery reports', () => {
  test('[sms-t767] a notification is one report of the transfer id, its status mapped; others give none; a wrong secret is refused', async () => {
    const sms = SmsWebsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = async (body: string) =>
      sms.report({ url: '/sms/websms?secret=k', headers: {}, body });
    testMatch.same(await read(reportOf('delivered')), [
      {
        messageId: '0051949fe700053c4615',
        to: '+12025550142',
        status: 'delivered',
        providerStatus: 'delivered',
        at: '2026-12-18T09:00:05.000Z',
      },
    ]);
    const cases: [string, string][] = [
      ['accepted', 'sent'],
      ['undelivered', 'failed'],
      ['deleted', 'failed'],
      ['expired', 'expired'],
      ['rejected', 'rejected'],
      ['something-new', 'unknown'],
    ];
    for (const [providerStatus, status] of cases) {
      const [report] = await read(reportOf(providerStatus));
      assert.equal(report?.status, status, providerStatus);
      assert.equal(report.reason, status === 'sent' ? undefined : providerStatus);
    }
    // A national number has no E.164 form; a missing delivery time takes the sending time.
    const [national] = await read(
      reportOf('accepted', { recipientAddress: '06991234567', deliveredOn: undefined }),
    );
    assert.equal(national?.to, undefined);
    assert.equal(national?.at, '2026-12-18T09:00:00.000Z');
    // An incoming SMS is no report.
    testMatch.same(
      await read(JSON.stringify({ messageType: 'text', textMessageContent: 'Hi' })),
      [],
    );
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/sms/websms', headers: {}, body: reportOf('delivered') }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const xml = await testTool.rejectionOf(read('<notification/>'));
    assert.ok(xml instanceof SmsReportSignatureError);
  });
});

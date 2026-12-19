import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSpirius } from '@leyyo/sms-spirius';
import { KEYS } from './spirius-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A body of Spirius's SMS status webhook. */
function reportOf(result: number, statusCode: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    result,
    statusCode,
    detail: 'The message has been successfully delivered',
    transactionId: '6b252bed-c967-446b-bfba-e71427c188a9',
    externalMessageId: 'R-1001',
    timestamp: '2026-12-18 14:51:00',
    timezone: 'CET',
    ...extra,
  });
}

describe('delivery reports', () => {
  test('[sms-t891] a webhook is one report of the transaction id, its result and status code mapped; a wrong secret is refused', async () => {
    const sms = SmsSpirius.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = async (body: string) =>
      sms.report({ url: '/sms/spirius?secret=k', headers: {}, body });
    testMatch.same(await read(reportOf(1, 1)), [
      {
        messageId: '6b252bed-c967-446b-bfba-e71427c188a9',
        status: 'delivered',
        providerStatus: '1',
        at: '2026-12-18T13:51:00.000Z',
      },
    ]);
    const cases: [number, number, string, string | undefined][] = [
      [32, 0, 'sent', undefined],
      [2, 1, 'failed', '1'],
      [2, 2, 'rejected', '2'],
      [2, 3, 'expired', '3'],
      [2, 4, 'unknown', '4'],
      [2, 5, 'failed', '5'],
      [2, 9, 'failed', '9'],
      [7, 0, 'unknown', undefined],
    ];
    for (const [result, statusCode, status, reason] of cases) {
      const [report] = await read(reportOf(result, statusCode));
      assert.equal(report?.status, status, `${String(result)}/${String(statusCode)}`);
      assert.equal(report.reason, reason);
    }
    // Summer time; a time without a zone is left out.
    const [summer] = await read(
      reportOf(1, 1, { timestamp: '2026-07-01 10:00:00', timezone: 'CEST' }),
    );
    assert.equal(summer?.at, '2026-07-01T08:00:00.000Z');
    const [noZone] = await read(reportOf(1, 1, { timestamp: '', timezone: '' }));
    assert.equal(noZone?.at, undefined);
    // No transaction id, no report.
    testMatch.same(await read(reportOf(2, 4, { transactionId: '' })), []);
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/sms/spirius', headers: {}, body: reportOf(1, 1) }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const xml = await testTool.rejectionOf(read('<status/>'));
    assert.ok(xml instanceof SmsReportSignatureError);
  });
});

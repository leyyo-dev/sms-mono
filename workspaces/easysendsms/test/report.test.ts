import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsEasysendsms } from '@leyyo/sms-easysendsms';
import { KEYS } from './easysendsms-api.ts';

afterEach(() => {
  smses.$testReset();
});

const URL_OF_REPORTS = '/sms/easysendsms?secret=k';

/** The form body of a report, as EasySendSMS's docs show it. */
function reportOf(response: string, msisdn = '12025550142'): string {
  const id = 'fd940f38-151d-47f1-81b8-22d1220f7a55';
  return `source=Velo&msisdn=${msisdn}&response=${response}&sent_date=5%2f24%2f2024+11%3a23%3a34+PM&sms_id=${id}`;
}

describe('delivery reports', () => {
  test('[sms-t1443] a form report by its sms_id; the time without a zone is left out; an unknown status is unknown', async () => {
    const sms = SmsEasysendsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const cases: [string, string, string | undefined][] = [
      ['DELIVRD', 'delivered', undefined],
      ['EXPIRED', 'expired', 'EXPIRED'],
      ['UNDELIV', 'failed', 'UNDELIV'],
      ['VELO', 'unknown', 'VELO'],
    ];
    for (const [response, status, reason] of cases) {
      const reports = await sms.report({
        url: URL_OF_REPORTS,
        headers: {},
        body: reportOf(response),
      });
      assert.deepEqual(reports, [
        {
          messageId: 'fd940f38-151d-47f1-81b8-22d1220f7a55',
          to: '+12025550142',
          status,
          providerStatus: response,
          ...(reason === undefined ? {} : { reason }),
        },
      ]);
    }
  });

  test('[sms-t1444] a wrong or missing secret is refused; the check of the address answers no report', async () => {
    const sms = SmsEasysendsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
    for (const url of ['/sms/easysendsms?secret=x', '/sms/easysendsms']) {
      const e = await testTool.rejectionOf(
        sms.report({ url, headers: {}, body: reportOf('DELIVRD') }),
      );
      assert.ok(e instanceof SmsReportSignatureError);
    }
    assert.deepEqual(await sms.report({ url: URL_OF_REPORTS, headers: {}, body: '' }), []);
    const open = SmsEasysendsms.named('no-secret').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        open.report({ url: URL_OF_REPORTS, headers: {}, body: reportOf('DELIVRD') }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

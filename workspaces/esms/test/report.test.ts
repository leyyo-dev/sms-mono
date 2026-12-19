import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsEsms } from '@leyyo/sms-esms';
import { KEYS } from './esms-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t904] a report from the query of a GET, its status mapped; a wrong or missing secret is refused', async () => {
    const sms = SmsEsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const of = async (query: string) =>
      sms.report({ url: `/sms/esms?secret=k&${query}`, headers: {}, body: '' });
    const cases: [string, string, string, string, string | null][] = [
      ['5', '1', '0', 'delivered', null],
      ['5', '0', '1', 'failed', '5'],
      ['5', '0', '0', 'sent', null],
      ['7', '0', '0', 'sent', null],
      ['1', '0', '0', 'queued', null],
      ['2', '0', '0', 'queued', null],
      ['4', '0', '1', 'rejected', '4'],
      ['9', '0', '0', 'unknown', '9'],
    ];
    for (const [providerStatus, success, failed, status, reason] of cases) {
      const reports = await of(
        `SMSID=dc712784-9c5f&SendFailed=${failed}&SendStatus=${providerStatus}&SendSuccess=${success}&TotalPrice=0&TotalReceiver=1&TotalSent=1&RequestId=&TypeId=2&telcoid=1&phonenumber=0901555012`,
      );
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null]),
        [['dc712784-9c5f', '+84901555012', status, providerStatus, reason]],
      );
    }
    // An international number; a form body is read too; no SMSID or a Zalo callback gives none.
    const abroad = await of('SMSID=a&SendStatus=5&SendSuccess=1&phonenumber=447700900123');
    assert.equal(abroad[0]?.to, '+447700900123');
    const posted = await sms.report({
      url: '/sms/esms?secret=k',
      headers: {},
      body: 'SMSID=abc&SendStatus=7',
    });
    assert.deepEqual(
      posted.map((r) => [r.messageId, r.to ?? null, r.status]),
      [['abc', null, 'sent']],
    );
    assert.deepEqual(await of('SendStatus=5'), []);
    assert.deepEqual(await of('SMSID=z&SendStatus=5&TypeId=25'), []);
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/sms/esms?secret=x&SMSID=a', headers: {}, body: '' }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const none = SmsEsms.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/esms?SMSID=a', headers: {}, body: '' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

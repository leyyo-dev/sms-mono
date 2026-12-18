import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsOvh } from '@leyyo/sms-ovh';
import { KEYS } from './ovh-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t744] the status of a callback by its DLR id and ptt; a wrong secret is refused', async () => {
    const sms = SmsOvh.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const reportOf = async (query: string) =>
      sms.report({ url: `/sms/ovh?secret=k&${query}`, headers: {}, body: '' });
    const cases: [string, unknown[]][] = [
      [
        'id=27000001&ptt=4&date=2026-12-18T10:00:00Z&description=1&descriptionDlr=Success',
        ['27000001', 'delivered', 'Success', null, '2026-12-18T10:00:00.000Z'],
      ],
      ['id=27000002&ptt=3&description=4', ['27000002', 'sent', '4', null, null]],
      ['id=27000003&ptt=0&description=0', ['27000003', 'queued', '0', null, null]],
      ['id=27000004&ptt=24&description=2', ['27000004', 'failed', '2', '24', null]],
      ['id=27000005&ptt=8&description=2', ['27000005', 'expired', '2', '8', null]],
      ['id=27000006&ptt=23&description=16', ['27000006', 'rejected', '16', '23', null]],
      ['id=27000007&description=99', ['27000007', 'unknown', '99', null, null]],
    ];
    for (const [query, expected] of cases) {
      const reports = await reportOf(query);
      assert.deepEqual(
        reports.map((r) => [
          r.messageId,
          r.status,
          r.providerStatus,
          r.reason ?? null,
          r.at ?? null,
        ]),
        [expected],
        query,
      );
    }
    // A form body, as a POST would bring it.
    const posted = await sms.report({
      url: '/sms/ovh?secret=k',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'id=27000008&ptt=4&description=1',
    });
    assert.equal(posted[0]?.status, 'delivered');
    assert.ok(
      (await testTool.rejectionOf(reportOf('ptt=4&description=1'))) instanceof
        SmsReportSignatureError,
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/ovh?secret=x&id=1&description=1', headers: {}, body: '' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

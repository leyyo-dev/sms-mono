import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSmsglobal } from '@leyyo/sms-smsglobal';
import { KEYS } from './smsglobal-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t970] a post-back in the query, a form or JSON; its status; a wrong secret is refused', async () => {
    const sms = SmsSmsglobal.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const reportOf = async (query: string) =>
      sms.report({ url: `/sms/smsglobal?secret=k&${query}`, headers: {}, body: '' });
    const time = 'update_time=2026-12-18T10%3A00%3A00%2B10%3A00';
    const cases: [string, unknown[]][] = [
      [
        `id=6419785166510955&outgoing_id=5346907663&status=Delivered&${time}`,
        ['5346907663', 'delivered', 'Delivered', '2026-12-18T00:00:00.000Z'],
      ],
      ['id=1&outgoing_id=2&status=Sent', ['2', 'sent', 'Sent', null]],
      ['id=1&outgoing_id=3&status=Scheduled', ['3', 'queued', 'Scheduled', null]],
      ['id=1&outgoing_id=4&status=Undelivered', ['4', 'failed', 'Undelivered', null]],
      ['id=1&outgoing_id=5&status=Expired', ['5', 'expired', 'Expired', null]],
      ['id=1&outgoing_id=6&status=invalidNumber', ['6', 'rejected', 'invalidNumber', null]],
      ['id=7&status=Whatever', ['7', 'unknown', 'Whatever', null]],
    ];
    for (const [query, expected] of cases) {
      const reports = await reportOf(query);
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.status, r.providerStatus, r.at ?? null]),
        [expected],
        query,
      );
    }
    // A form body (`form+` address) and a JSON body (`json+` address).
    const posted = await sms.report({
      url: '/sms/smsglobal?secret=k',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'id=6419785166510955&outgoing_id=5346907663&status=Delivered',
    });
    assert.equal(posted[0]?.status, 'delivered');
    const json = await sms.report({
      url: '/sms/smsglobal?secret=k',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: '6968154134564265',
        outgoing_id: '5347047793',
        status: 'Delivered',
        update_time: '2020-09-16T16:50:33+10:00',
      }),
    });
    assert.deepEqual(
      json.map((r) => [r.messageId, r.status, r.at]),
      [['5347047793', 'delivered', '2020-09-16T06:50:33.000Z']],
    );
    assert.ok(
      (await testTool.rejectionOf(reportOf('status=Delivered'))) instanceof SmsReportSignatureError,
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/smsglobal?secret=x&outgoing_id=1', headers: {}, body: '' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

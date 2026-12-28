import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsLabsmobile } from '@leyyo/sms-labsmobile';
import { KEYS } from './labsmobile-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The address of a report of LabsMobile, with the secret of the address. */
function urlOf(fields: Readonly<Record<string, string>>, secret = 'k'): string {
  const query = new URLSearchParams({
    secret,
    acklevel: 'handset',
    msisdn: '447700900123',
    status: 'ok',
    desc: 'DELIVRD',
    subid: '65f33a88ceb3d',
    timestamp: '2026-05-12 12:23:00',
    ...fields,
  });
  return `/sms/labsmobile?${query.toString()}`;
}

/** The reports of one GET. */
async function reportsOf(fields: Readonly<Record<string, string>>): Promise<readonly SmsReport[]> {
  smses.$testReset();
  const sms = SmsLabsmobile.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms.report({ url: urlOf(fields), headers: {}, body: '' });
}

describe('delivery reports', () => {
  test('[sms-t1231] a GET report from its query: the subid, the number in E.164, the time in GMT', async () => {
    assert.deepEqual(await reportsOf({ type: 'sms' }), [
      {
        messageId: '65f33a88ceb3d',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'handset',
        at: '2026-05-12T12:23:00.000Z',
      },
    ]);
    const [undated] = await reportsOf({ timestamp: 'yesterday', msisdn: '' });
    assert.deepEqual(undated, {
      messageId: '65f33a88ceb3d',
      status: 'delivered',
      providerStatus: 'handset',
    });
  });

  test('[sms-t1232] the levels and the failures map; a failure carries its desc as the reason', async () => {
    const cases: [Record<string, string>, string, string | undefined][] = [
      [{ acklevel: 'operator', desc: '' }, 'sent', undefined],
      [{ acklevel: 'gateway', desc: '' }, 'unknown', 'gateway'],
      [{ acklevel: 'error', status: 'ko', desc: 'REJECTD' }, 'rejected', 'REJECTD'],
      [{ acklevel: 'error', status: 'ko', desc: 'BLOCKED' }, 'rejected', 'BLOCKED'],
      [{ acklevel: 'error', status: 'ko', desc: 'EXPIRED' }, 'expired', 'EXPIRED'],
      [{ acklevel: 'error', status: 'ko', desc: 'UNDELIV' }, 'failed', 'UNDELIV'],
      [{ acklevel: 'error', status: 'ko', desc: 'VELO' }, 'failed', 'VELO'],
      [{ acklevel: 'error', status: 'ko', desc: '' }, 'failed', 'error'],
      // A `ko` is a failure at any level.
      [{ acklevel: 'operator', status: 'ko', desc: 'UNKNOWN' }, 'failed', 'UNKNOWN'],
    ];
    for (const [fields, status, reason] of cases) {
      const [report] = await reportsOf(fields);
      assert.equal(report?.status, status, JSON.stringify(fields));
      assert.equal(report.reason, reason, JSON.stringify(fields));
      assert.equal(report.providerStatus, fields['acklevel']);
    }
  });

  test('[sms-t1233] an RCS report and one without a subid are skipped; a wrong secret is refused', async () => {
    assert.deepEqual(await reportsOf({ type: 'rcs' }), []);
    assert.deepEqual(await reportsOf({ subid: '' }), []);
    smses.$testReset();
    const sms = SmsLabsmobile.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const e = await testTool.rejectionOf(
      sms.report({ url: urlOf({}, 'x'), headers: {}, body: '' }),
    );
    assert.ok(e instanceof SmsReportSignatureError);
  });
});

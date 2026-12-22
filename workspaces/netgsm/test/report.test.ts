import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsNetgsm } from '@leyyo/sms-netgsm';
import { KEYS } from './netgsm-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** An entry of the webhook's `numbers`. */
function entryOf(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    jobid: '179309912974612345062827',
    number: '5550000001',
    status: 1,
    operator: 10,
    msglen: 1,
    deliveredDate: '2026-10-27 14:06:12',
    errorCode: 0,
    referansID: null,
    ...extra,
  };
}

describe('delivery reports', () => {
  test('[sms-t1006] a push is one report per recipient of the job, errorCode the reason of a status 2; a wrong secret is refused', async () => {
    const sms = SmsNetgsm.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify({
      numbers: [
        entryOf({}),
        entryOf({ number: '5550000002', status: 2, errorCode: 115, deliveredDate: '' }),
        entryOf({ number: '5550000003', status: 2, errorCode: null }),
        entryOf({ number: '-447700900001', status: 22 }),
        entryOf({ number: '+447700900001', status: 99 }),
        entryOf({ jobid: '' }),
        'no entry',
      ],
    });
    const reports = await sms.report({ url: '/sms/netgsm?secret=k', headers: {}, body });
    assert.deepEqual(reports, [
      {
        messageId: '179309912974612345062827',
        to: '+905550000001',
        status: 'delivered',
        providerStatus: '1',
        at: '2026-10-27T11:06:12.000Z',
      },
      {
        messageId: '179309912974612345062827',
        to: '+905550000002',
        status: 'failed',
        providerStatus: '2',
        reason: '115',
      },
      {
        messageId: '179309912974612345062827',
        to: '+905550000003',
        status: 'failed',
        providerStatus: '2',
        reason: '2',
        at: '2026-10-27T11:06:12.000Z',
      },
      {
        messageId: '179309912974612345062827',
        status: 'rejected',
        providerStatus: '22',
        reason: '22',
        at: '2026-10-27T11:06:12.000Z',
      },
      {
        messageId: '179309912974612345062827',
        to: '+447700900001',
        status: 'unknown',
        providerStatus: '99',
        reason: '99',
        at: '2026-10-27T11:06:12.000Z',
      },
    ]);
    for (const url of ['/sms/netgsm?secret=x', '/sms/netgsm']) {
      const error = await testTool.rejectionOf(sms.report({ url, headers: {}, body }));
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });

  test('[sms-t1007] a body that is no list of reports is refused; without a reportSecret no report is read', async () => {
    const sms = SmsNetgsm.configure({ ...KEYS, reportSecret: 'k' }).attach();
    for (const body of ['{"numbers":{}}', '[]', 'jobid=1']) {
      const error = await testTool.rejectionOf(
        sms.report({ url: '/sms/netgsm?secret=k', headers: {}, body }),
      );
      assert.ok(error instanceof SmsReportSignatureError, body);
    }
    const open = SmsNetgsm.named('open').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        open.report({ url: '/sms/netgsm?secret=k', headers: {}, body: '{"numbers":[]}' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

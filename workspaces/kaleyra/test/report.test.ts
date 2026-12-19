import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsKaleyra } from '@leyyo/sms-kaleyra';
import { KEYS } from './kaleyra-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A callback of a callback profile, with the fields of Kaleyra's sample. */
function callbackOf(fields: Record<string, string>): Record<string, string> {
  return {
    sender: 'VELOIN',
    type: 'DEFAULT',
    total: '1',
    source: 'API',
    iso_code: 'US',
    units: '1',
    sent_time: '2026-12-18 09:55:50',
    ...fields,
  };
}

describe('delivery reports', () => {
  test('[sms-t812] the callbacks of a JSON profile, one object or a list, by status', async () => {
    const sms = SmsKaleyra.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const one = await sms.report({
      url: '/reports?secret=k',
      headers: {},
      body: JSON.stringify(
        callbackOf({
          message_id: 'req-1:1',
          recipient: '12025550142',
          status: 'Delivered',
          status_trace: 'DELIVRD',
          status_time: '2026-12-18 08:55:50+00:00',
        }),
      ),
    });
    assert.deepEqual(
      one.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null, r.at]),
      [['req-1:1', '+12025550142', 'delivered', 'Delivered', null, '2026-12-18T08:55:50.000Z']],
    );
    const list = [
      callbackOf({ message_id: 'req-2:1', status: 'NOT-SENT', status_trace: 'CON-DND' }),
      callbackOf({ message_id: 'req-2:2', status: 'Undelivered', status_trace: 'ABSENT-SUB' }),
      callbackOf({ message_id: 'req-2:3', status: 'Undelivered', status_trace: 'EXPIRED' }),
      callbackOf({ id: 'req-2:4', status: 'SUBMITTED', status_trace: 'ENROUTE' }),
      callbackOf({ message_id: 'req-2:5', status: 'Sent - No DLR' }),
      callbackOf({ message_id: 'req-2:6', status: 'AWAITED', description: 'waiting' }),
      callbackOf({ status: 'Delivered' }),
    ];
    const many = await sms.report({
      url: '/reports?secret=k',
      headers: {},
      body: JSON.stringify(list),
    });
    assert.deepEqual(
      many.map((r) => [r.messageId, r.status, r.reason ?? null, r.at ?? null]),
      [
        ['req-2:1', 'rejected', 'CON-DND', null],
        ['req-2:2', 'failed', 'ABSENT-SUB', null],
        ['req-2:3', 'expired', 'EXPIRED', null],
        ['req-2:4', 'sent', null, null],
        ['req-2:5', 'sent', null, null],
        ['req-2:6', 'unknown', 'waiting', null],
      ],
    );
  });

  test('[sms-t813] the callbacks of a GET or a form profile; a wrong secret or a body that is no callback is refused', async () => {
    const sms = SmsKaleyra.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const get = await sms.report({
      url: '/reports?secret=k&message_id=req-3%3A1&recipient=447700900123&status=Undelivered&status_trace=REJECTD',
      headers: {},
      body: '',
    });
    assert.deepEqual(
      get.map((r) => [r.messageId, r.to, r.status, r.reason]),
      [['req-3:1', '+447700900123', 'failed', 'REJECTD']],
    );
    const form = await sms.report({
      url: '/reports?secret=k',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'message_id=req-4%3A1&status=Delivered&status_time=2026-12-18+08%3A55%3A50%2B00%3A00',
    });
    assert.deepEqual(
      form.map((r) => [r.messageId, r.status, r.at]),
      [['req-4:1', 'delivered', '2026-12-18T08:55:50.000Z']],
    );
    const body = JSON.stringify(callbackOf({ message_id: 'req-1:1', status: 'Delivered' }));
    const cases = [
      { url: '/reports?secret=x', headers: {}, body },
      { url: '/reports', headers: {}, body },
      { url: '/reports?secret=k', headers: {}, body: '{"status":' },
      { url: '/reports?secret=k', headers: {}, body: '[1]' },
    ];
    for (const notification of cases) {
      const error = await testTool.rejectionOf(sms.report(notification));
      assert.ok(error instanceof SmsReportSignatureError, notification.body);
    }
  });
});

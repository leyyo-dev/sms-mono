import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsMsg91 } from '@leyyo/sms-msg91';
import { KEYS } from './msg91-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A report of the SMS webhook (New), with the fields the driver reads. */
function reportOf(fields: Record<string, string>): Record<string, string> {
  return {
    requestedAt: '2026-03-19T16:57:59+05:30',
    senderId: 'VELOIN',
    route: '4',
    CRQID: '0',
    UUID: '0',
    ...fields,
  };
}

describe('delivery reports', () => {
  test('[sms-t754] the reports of the webhook, one object or a list, by status code', async () => {
    const sms = SmsMsg91.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const delivered = reportOf({
      requestId: 'req-1',
      telNum: '12025550142',
      status: '1',
      deliveryTime: '2026-03-19T16:58:07+05:30',
      failureReason: '',
      upperCaseEventName: 'DELIVERED',
    });
    const one = await sms.report({
      url: '/reports?secret=k',
      headers: {},
      body: JSON.stringify(delivered),
    });
    assert.deepEqual(
      one.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null, r.at]),
      [['req-1', '+12025550142', 'delivered', '1', null, '2026-03-19T11:28:07.000Z']],
    );
    const list = [
      reportOf({
        requestId: 'req-2',
        telNum: '447700900123',
        status: '2',
        deliveryTime: '2025-07-09 11:29:46',
        failureReason: 'Template Id not found on DLT',
      }),
      reportOf({ requestId: 'req-3', telNum: '447700900456', status: '9' }),
      reportOf({ requestId: 'req-4', status: '17', upperCaseEventName: 'REJECTED' }),
      reportOf({ requestId: 'req-5', status: '0' }),
      reportOf({ requestId: 'req-6', status: '42' }),
      reportOf({ status: '1' }),
    ];
    const many = await sms.report({
      url: '/reports?secret=k',
      headers: {},
      body: JSON.stringify(list),
    });
    assert.deepEqual(
      many.map((r) => [r.messageId, r.to ?? null, r.status, r.reason ?? null, r.at ?? null]),
      [
        ['req-2', '+447700900123', 'failed', 'Template Id not found on DLT', null],
        ['req-3', '+447700900456', 'rejected', '9', null],
        ['req-4', null, 'rejected', 'REJECTED', null],
        ['req-5', null, 'sent', null, null],
        ['req-6', null, 'unknown', '42', null],
      ],
    );
  });

  test('[sms-t755] a wrong secret, a body that is no JSON or no report is refused', async () => {
    const sms = SmsMsg91.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify(reportOf({ requestId: 'req-1', status: '1' }));
    const cases = [
      { url: '/reports?secret=x', headers: {}, body },
      { url: '/reports', headers: {}, body },
      { url: '/reports?secret=k', headers: {}, body: 'data=[...]' },
      { url: '/reports?secret=k', headers: {}, body: '"delivered"' },
      { url: '/reports?secret=k', headers: {}, body: '[1]' },
    ];
    for (const notification of cases) {
      const error = await testTool.rejectionOf(sms.report(notification));
      assert.ok(error instanceof SmsReportSignatureError, notification.body);
    }
  });
});

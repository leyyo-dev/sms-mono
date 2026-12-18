import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSmsapi } from '@leyyo/sms-smsapi';
import { KEYS } from './smsapi-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t729] the values of a GET callback, comma separated, by status name; a wrong secret is refused', async () => {
    const sms = SmsSmsapi.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const query = new URLSearchParams({
      MsgId: '613F1B14346335B944450980,613F1B14346335B944450981,613F1B14346335B944450982',
      status: '404,405,409',
      status_name: 'DELIVERED,UNDELIVERED,QUEUE',
      idx: 'R-1001,R-1001,R-1001',
      donedate: '1766052000,1766052060,',
      to: '447700900123,447700900456,447700900789',
      from: 'Velo,Velo,Velo',
    });
    const url = `/reports?secret=k&${query.toString()}`;
    const reports = await sms.report({ url, headers: {}, body: '' });
    assert.deepEqual(
      reports.map((r) => [
        r.messageId,
        r.to,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]),
      [
        [
          '613F1B14346335B944450980',
          '+447700900123',
          'delivered',
          'DELIVERED',
          null,
          '2025-12-18T10:00:00.000Z',
        ],
        [
          '613F1B14346335B944450981',
          '+447700900456',
          'failed',
          'UNDELIVERED',
          'UNDELIVERED',
          '2025-12-18T10:01:00.000Z',
        ],
        ['613F1B14346335B944450982', '+447700900789', 'queued', 'QUEUE', null, null],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: url.replace('secret=k', 'secret=x'), headers: {}, body: '' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });

  test('[sms-t730] a POST callback in a form body; expired, rejected and an unknown status', async () => {
    const sms = SmsSmsapi.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = new URLSearchParams({
      MsgId: 'a1,a2,a3',
      status: '402,407,499',
      status_name: 'EXPIRED,REJECTED,VELO',
      to: '12025550142,12025550143,12025550144',
    }).toString();
    const reports = await sms.report({ url: '/reports?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.status, r.reason ?? null]),
      [
        ['a1', 'expired', 'EXPIRED'],
        ['a2', 'rejected', 'REJECTED'],
        ['a3', 'unknown', 'VELO'],
      ],
    );
  });
});

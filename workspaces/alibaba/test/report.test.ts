import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsAlibaba } from '@leyyo/sms-alibaba';
import { KEYS } from './alibaba-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t286] an SmsReport push is one report per receipt by biz_id; a wrong secret is refused', async () => {
    const sms = SmsAlibaba.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify([
      { phone_number: '13811112222', success: true, err_code: 'DELIVERED', biz_id: 'b-1' },
      { phone_number: '13811113333', success: false, err_code: 'MK:0001', biz_id: 'b-1' },
    ]);
    const reports = await sms.report({ url: '/sms/alibaba?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to, r.status, r.reason ?? null]),
      [
        ['b-1', '+8613811112222', 'delivered', null],
        ['b-1', '+8613811113333', 'failed', 'MK:0001'],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/alibaba', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

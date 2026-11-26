import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsHuawei } from '@leyyo/sms-huawei';
import { CHANNEL, KEYS } from './huawei-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t287] a status report form is one report with its UTC time; any other code fails; a wrong secret is refused', async () => {
    const sms = SmsHuawei.configure({
      ...KEYS,
      baseUrl: 'https://smsapi.ap-southeast-1.myhuaweicloud.com:443',
      channel: CHANNEL,
      reportSecret: 'k',
    }).attach();
    const url = '/sms/huawei?secret=k';
    const delivered = await sms.report({
      url,
      headers: {},
      body: 'sequence=1&total=1&orgCode=000&updateTime=2026-11-26T06%3A31%3A46Z&source=2&smsMsgId=m-1&status=DELIVRD',
    });
    assert.deepEqual(delivered, [
      {
        messageId: 'm-1',
        status: 'delivered',
        providerStatus: 'DELIVRD',
        at: '2026-11-26T06:31:46.000Z',
      },
    ]);
    const failed = await sms.report({ url, headers: {}, body: 'smsMsgId=m-2&status=E200028' });
    assert.deepEqual(
      failed.map((r) => [r.status, r.reason]),
      [['failed', 'E200028']],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/huawei', headers: {}, body: 'smsMsgId=m-1&status=DELIVRD' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

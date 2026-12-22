import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsTencent } from '@leyyo/sms-tencent';
import { KEYS } from './tencent-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A Tencent connection with the secret of the callback address; it opens nothing. */
function withSecret(): SmsTencent {
  return SmsTencent.configure({ ...KEYS, region: 'ap-singapore', reportSecret: 'k' }).attach();
}

describe('delivery reports', () => {
  test('[sms-t1001] a status callback is one report per entry by sid; a wrong secret or none is refused', async () => {
    const sms = withSecret();
    const body = JSON.stringify([
      {
        user_receive_time: '2026-12-16 08:01:03',
        nationcode: '44',
        mobile: '7700900123',
        report_status: 'SUCCESS',
        errmsg: 'DELIVRD',
        description: 'Message is delivered to destination',
        sid: '2645:1',
        sub_error: '000',
        sub_error_desc: 'Message is delivered to destination',
      },
      {
        user_receive_time: '2026-12-16 08:01:04',
        nationcode: '1',
        mobile: '2025550142',
        report_status: 'FAIL',
        errmsg: 'UNDELIV',
        description: 'Message is undeliverable',
        sid: '2645:2',
      },
    ]);
    assert.deepEqual(await sms.report({ url: '/sms/tencent?secret=k', headers: {}, body }), [
      { messageId: '2645:1', to: '+447700900123', status: 'delivered', providerStatus: 'SUCCESS' },
      {
        messageId: '2645:2',
        to: '+12025550142',
        status: 'failed',
        providerStatus: 'FAIL',
        reason: 'UNDELIV',
      },
    ]);
    for (const url of ['/sms/tencent?secret=x', '/sms/tencent']) {
      const error = await testTool.rejectionOf(sms.report({ url, headers: {}, body }));
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });

  test('[sms-t1002] an entry without a sid gives no report, another status is unknown; a body that is no list is refused', async () => {
    const sms = withSecret();
    const url = '/sms/tencent?secret=k';
    const body = JSON.stringify([
      { nationcode: '44', mobile: '7700900123', report_status: 'SUCCESS' },
      { nationcode: '44', mobile: 'x', report_status: 'PENDING', errmsg: '', sid: '2645:3' },
    ]);
    assert.deepEqual(await sms.report({ url, headers: {}, body }), [
      { messageId: '2645:3', status: 'unknown', providerStatus: 'PENDING' },
    ]);
    for (const refused of ['{"sid":"2645:3"}', '[{']) {
      const error = await testTool.rejectionOf(sms.report({ url, headers: {}, body: refused }));
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });
});

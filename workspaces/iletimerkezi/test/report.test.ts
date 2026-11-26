import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsIletimerkezi } from '@leyyo/sms-iletimerkezi';
import { KEYS } from './iletimerkezi-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t288] a webhook report is one report of its order; a wrong secret is refused', async () => {
    const sms = SmsIletimerkezi.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify({
      report: {
        id: 1599558518,
        packet_id: 104525848,
        status: 'undelivered',
        to: '+905057020000',
        body: 'x',
      },
    });
    assert.deepEqual(await sms.report({ url: '/sms/im?secret=k', headers: {}, body }), [
      {
        messageId: '104525848',
        to: '+905057020000',
        status: 'failed',
        providerStatus: 'undelivered',
      },
    ]);
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/im?secret=x', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

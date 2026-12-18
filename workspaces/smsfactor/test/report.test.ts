import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSmsfactor } from '@leyyo/sms-smsfactor';
import { KEYS } from './smsfactor-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t690] a DLR is one report, campaign_id its id, the status by its code; a wrong secret is refused', async () => {
    const sms = SmsSmsfactor.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const delivered = JSON.stringify({
      date: '2026-12-18T12:05:42+01:00',
      status: 3,
      destination: '447700900123',
      message_id: 'R-1001',
      campaign_id: '15948909',
      country_code: 'GB',
    });
    const [report] = await sms.report({
      url: '/sms/smsfactor?secret=k',
      headers: {},
      body: delivered,
    });
    assert.deepEqual(report, {
      messageId: '15948909',
      to: '+447700900123',
      status: 'delivered',
      providerStatus: 'DELIVERED',
      at: '2026-12-18T11:05:42.000Z',
    });
    const failed = JSON.stringify([
      { status: '11', destination: '12025550142', campaign_id: 15948910 },
      { status: 12, destination: '12025550143', campaign_id: '15948911' },
      { status: 42, campaign_id: '15948912' },
      { status: 3 },
    ]);
    const reports = await sms.report({ url: '/sms/smsfactor?secret=k', headers: {}, body: failed });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to ?? null, r.status, r.providerStatus, r.reason ?? null]),
      [
        ['15948910', '+12025550142', 'failed', 'NETWORK_ERROR', 'NETWORK_ERROR'],
        ['15948911', '+12025550143', 'expired', 'EXPIRED', 'EXPIRED'],
        ['15948912', null, 'unknown', '42', null],
      ],
    );
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/sms/smsfactor?secret=x', headers: {}, body: delivered }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const garbage = await testTool.rejectionOf(
      sms.report({ url: '/sms/smsfactor?secret=k', headers: {}, body: 'not json' }),
    );
    assert.ok(garbage instanceof SmsReportSignatureError);
  });
});

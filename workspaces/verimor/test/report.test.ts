import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsVerimor } from '@leyyo/sms-verimor';
import { KEYS } from './verimor-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t289] a push is one report per message of the campaign, gsm_error the reason; a wrong secret is refused', async () => {
    const sms = SmsVerimor.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify([
      {
        type: 'outbound',
        campaign_id: 42,
        message_id: 1,
        dest: '905320000001',
        status: 'DELIVERED',
        gsm_error: '0',
        done_at: '2026-11-26 10:00:00',
      },
      {
        type: 'outbound',
        campaign_id: 42,
        message_id: 2,
        dest: '905320000002',
        status: 'NOT_DELIVERED',
        gsm_error: '27',
        done_at: '2026-11-26 10:00:00',
      },
      { type: 'inbound', campaign_id: 43 },
    ]);
    const reports = await sms.report({ url: '/sms/verimor?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to, r.status, r.reason ?? null]),
      [
        ['42', '+905320000001', 'delivered', null],
        ['42', '+905320000002', 'failed', '27'],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/verimor', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

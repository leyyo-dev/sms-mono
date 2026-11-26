import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsInfobip } from '@leyyo/sms-infobip';
import { KEYS } from './infobip-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t283] the results of a v3 report, by status group; a wrong secret is refused', async () => {
    const sms = SmsInfobip.configure({
      ...KEYS,
      baseUrl: 'https://velo.api.infobip.com',
      reportSecret: 'k',
    }).attach();
    const body = JSON.stringify({
      results: [
        {
          messageId: 'i-1',
          to: '905550000001',
          doneAt: '2026-11-26T10:00:00.000+0000',
          status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
          error: { groupName: 'OK', name: 'NO_ERROR' },
        },
        {
          messageId: 'i-2',
          to: '905550000002',
          status: { groupName: 'UNDELIVERABLE', name: 'UNDELIVERABLE_NOT_DELIVERED' },
          error: { groupName: 'HANDSET_ERRORS', name: 'EC_UNKNOWN_SUBSCRIBER' },
        },
      ],
    });
    const reports = await sms.report({ url: '/reports?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to, r.status, r.reason ?? null, r.at ?? null]),
      [
        ['i-1', '+905550000001', 'delivered', null, '2026-11-26T10:00:00.000Z'],
        ['i-2', '+905550000002', 'failed', 'EC_UNKNOWN_SUBSCRIBER', null],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=x', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

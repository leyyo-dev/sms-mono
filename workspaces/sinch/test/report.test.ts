import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSinch } from '@leyyo/sms-sinch';
import { KEYS } from './sinch-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t284] a recipient report is one report of the batch; a batch report gives none; a wrong secret is refused', async () => {
    const sms = SmsSinch.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const report = {
      type: 'recipient_delivery_report_sms',
      batch_id: 'b-1',
      recipient: '905550000001',
      code: 401,
      status: 'Dispatched',
      at: '2026-11-26T10:00:00.000Z',
    };
    const url = 'https://velo.example/sinch?secret=k';
    assert.deepEqual(await sms.report({ url, headers: {}, body: JSON.stringify(report) }), [
      {
        messageId: 'b-1',
        to: '+905550000001',
        status: 'sent',
        providerStatus: 'Dispatched',
        reason: '401',
        at: '2026-11-26T10:00:00.000Z',
      },
    ]);
    const batch = { type: 'delivery_report_sms', batch_id: 'b-1', statuses: [] };
    assert.deepEqual(await sms.report({ url, headers: {}, body: JSON.stringify(batch) }), []);
    const error = await testTool.rejectionOf(
      sms.report({ url: 'https://velo.example/sinch', headers: {}, body: JSON.stringify(report) }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

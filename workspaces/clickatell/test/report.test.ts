import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsClickatell } from '@leyyo/sms-clickatell';
import { KEYS } from './clickatell-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A status callback of the One API with these updates. */
function callbackOf(updates: readonly Record<string, unknown>[]): string {
  return JSON.stringify({
    integrationId: 'velo-integration',
    integrationName: 'Velo',
    event: { messageStatusUpdate: updates },
  });
}

describe('delivery reports', () => {
  test('[sms-t664] the status updates of a callback, by status; other channels skipped; a wrong secret is refused', async () => {
    const sms = SmsClickatell.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = callbackOf([
      {
        channel: 'sms',
        messageId: 'c-1',
        clientMessageId: 'R-1001',
        status: 'DEVICE_ACK',
        statusCode: 5,
        timestamp: Date.UTC(2026, 10, 26, 10),
      },
      { channel: 'sms', messageId: 'c-2', status: 'SENT_TO_SUPPLIER', statusCode: 4 },
      { channel: 'sms', messageId: 'c-3', status: 'ROUTING_ERROR', statusCode: 100 },
      { channel: 'sms', messageId: 'c-4', status: 'STOPPED_BY_USER', statusCode: 21 },
      { channel: 'sms', messageId: 'c-5', status: 'EXPIRED', statusCode: 20 },
      { channel: 'sms', messageId: 'c-6', status: 'VELO_NEW', statusCode: 900 },
      { channel: 'whatsapp', messageId: 'w-1', status: 'READ', statusCode: 6 },
      { channel: 'sms', status: 'QUEUED' },
    ]);
    const reports = await sms.report({ url: '/reports?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.status, r.providerStatus, r.reason ?? null, r.at ?? null]),
      [
        ['c-1', 'delivered', 'DEVICE_ACK', null, '2026-11-26T10:00:00.000Z'],
        ['c-2', 'sent', 'SENT_TO_SUPPLIER', null, null],
        ['c-3', 'failed', 'ROUTING_ERROR', 'ROUTING_ERROR', null],
        ['c-4', 'rejected', 'STOPPED_BY_USER', 'STOPPED_BY_USER', null],
        ['c-5', 'expired', 'EXPIRED', 'EXPIRED', null],
        ['c-6', 'unknown', 'VELO_NEW', 'VELO_NEW', null],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=x', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });

  test('[sms-t666] another event answers no report; a body without event is refused', async () => {
    const sms = SmsClickatell.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const typing = JSON.stringify({
      integrationId: 'velo-integration',
      event: { statusIsTyping: [{ channel: 'whatsapp', timestamp: 1 }] },
    });
    assert.deepEqual(await sms.report({ url: '/reports?secret=k', headers: {}, body: typing }), []);
    const error = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=k', headers: {}, body: '{"integrationId":"x"}' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

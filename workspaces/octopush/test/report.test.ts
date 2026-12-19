import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsOctopush } from '@leyyo/sms-octopush';
import { KEYS } from './octopush-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t798] a JSON receipt of the SMS channel, by ticket and number; a wrong secret is refused', async () => {
    const sms = SmsOctopush.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const receipt = (number: string, status: string): Record<string, unknown> => ({
      channel: 'sms',
      ticket_number: 'sms_5f3fbce6126a1',
      list_name: 'Velo',
      number,
      status,
      unit_price: 0.05,
      delivery_date: '2026-12-18 10:00:00',
      meta_data: {},
    });
    const one = JSON.stringify(receipt('+447700900123', 'DELIVERED'));
    const reports = await sms.report({ url: '/sms/octopush?secret=k', headers: {}, body: one });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null]),
      [['sms_5f3fbce6126a1', '+447700900123', 'delivered', 'DELIVERED', null]],
    );
    const many = JSON.stringify([
      receipt('+12025550142', 'ACK'),
      receipt('+12025550143', 'NOT_DELIVERED'),
      receipt('+12025550144', 'BLACKLISTED_NUMBER'),
      receipt('+12025550145', 'EXPIRED'),
      receipt('+12025550146', 'VELO'),
      { ...receipt('+12025550147', 'DELIVERED'), channel: 'email' },
    ]);
    const list = await sms.report({ url: '/sms/octopush?secret=k', headers: {}, body: many });
    assert.deepEqual(
      list.map((r) => [r.to, r.status, r.reason ?? null]),
      [
        ['+12025550142', 'sent', null],
        ['+12025550143', 'failed', 'NOT_DELIVERED'],
        ['+12025550144', 'rejected', 'BLACKLISTED_NUMBER'],
        ['+12025550145', 'expired', 'EXPIRED'],
        ['+12025550146', 'unknown', 'VELO'],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/octopush?secret=x', headers: {}, body: one }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });

  test('[sms-t799] a form receipt of the older callbacks; an empty body is refused', async () => {
    const sms = SmsOctopush.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = new URLSearchParams({
      message_id: 'sms_5f3fbce6126a2',
      number: '00447700900456',
      status: 'NOT_ALLOWED',
    }).toString();
    const reports = await sms.report({ url: '/sms/octopush?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.to, r.status, r.reason ?? null]),
      [['sms_5f3fbce6126a2', '+447700900456', 'rejected', 'NOT_ALLOWED']],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/octopush?secret=k', headers: {}, body: ' ' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

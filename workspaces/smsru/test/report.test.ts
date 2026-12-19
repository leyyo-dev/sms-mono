import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSmsru } from '@leyyo/sms-smsru';
import { KEYS } from './smsru-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t881] the data[] entries of a callback, by status code; other kinds skipped; a wrong secret is refused', async () => {
    const sms = SmsSmsru.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const form = new URLSearchParams();
    form.append('data[0]', 'sms_status\n000000-10000000\n103\n1766052000');
    form.append('data[1]', 'sms_status\n000000-10000001\n104\n1766052060');
    form.append('data[2]', 'callcheck_status\n201234-1000\n401\n1766052060');
    form.append('data[3]', 'sms_status\n000000-10000002\n102');
    form.append('data[4]', 'sms_status\n000000-10000003\n999\n0');
    const body = form.toString();
    const reports = await sms.report({ url: '/reports?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [r.messageId, r.status, r.providerStatus, r.reason ?? null, r.at ?? null]),
      [
        ['000000-10000000', 'delivered', '103', null, '2025-12-18T10:00:00.000Z'],
        ['000000-10000001', 'expired', '104', '104', '2025-12-18T10:01:00.000Z'],
        ['000000-10000002', 'sent', '102', null, null],
        ['000000-10000003', 'unknown', '999', '999', null],
      ],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=x', headers: {}, body }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});

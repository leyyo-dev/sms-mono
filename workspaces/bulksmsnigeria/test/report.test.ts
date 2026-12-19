import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsBulksmsnigeria } from '@leyyo/sms-bulksmsnigeria';
import { KEYS } from './bulksmsnigeria-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t915] a JSON callback is one report; the statuses map, the fields of data are read too; a wrong or missing secret is refused', async () => {
    const sms = SmsBulksmsnigeria.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const report = (
      body: unknown,
      url = '/sms/bsng?secret=k',
    ): ReturnType<SmsBulksmsnigeria['report']> =>
      sms.report({
        url,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const delivered = await report({
      message_id: '7f0c2a5e-1b4d-4c8e-9a3f-000000000001',
      recipient: '447700900123',
      delivery_status: 'delivrd',
      customer_reference: 'R-1001',
      callback_url: 'https://velo.example/sms/bsng?secret=k',
      data: {
        message_id: '7f0c2a5e-1b4d-4c8e-9a3f-000000000001',
        recipient: '447700900123',
        delivery_status: 'delivrd',
        customer_reference: 'R-1001',
      },
    });
    assert.deepEqual(delivered, [
      {
        messageId: '7f0c2a5e-1b4d-4c8e-9a3f-000000000001',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'delivrd',
      },
    ]);
    const statuses: [string, string, string | undefined][] = [
      ['delivered', 'delivered', undefined],
      ['success', 'delivered', undefined],
      ['undeliv', 'failed', 'undeliv'],
      ['failed', 'failed', 'failed'],
      ['expired', 'expired', 'expired'],
      ['rejectd', 'rejected', 'rejectd'],
      ['blocked', 'failed', 'blocked'],
    ];
    for (const [given, status, reason] of statuses) {
      // Older integrations: the fields only in data.
      const [r] = await report({
        data: { message_id: 'm-1', recipient: '12025550142', delivery_status: given },
      });
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
      assert.equal(r.to, '+12025550142', given);
    }
    assert.deepEqual(await report({ delivery_status: 'delivrd' }), []);
    for (const url of ['/sms/bsng?secret=x', '/sms/bsng']) {
      const e = await testTool.rejectionOf(report({ message_id: 'm-1' }, url));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsBulksmsnigeria.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/bsng?secret=k', headers: {}, body: '{}' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});

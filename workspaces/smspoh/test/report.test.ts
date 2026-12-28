import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmspoh } from '@leyyo/sms-smspoh';
import { KEYS } from './smspoh-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The reports of a POST to the callback address with `query` and `body`. */
function reportsOf(query: string, body = ''): Promise<readonly SmsReport[]> {
  const sms = SmsSmspoh.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms.report({ url: `/sms/smspoh${query}`, headers: {}, body }).finally(() => {
    smses.$testReset();
  });
}

const FIELDS = {
  messageId: 'A7-1',
  to: '959000000001',
  clientReference: 'R-1001',
  status: 'Delivered',
  updatedAt: '2024-12-23 00:00:00',
  finishedAt: '2024-12-23 00:02:00',
};

describe('delivery reports', () => {
  test('[sms-t1752] the fields of the address, a form or a JSON body; the time is of GMT+6:30', async () => {
    const report = {
      messageId: 'A7-1',
      to: '+959000000001',
      status: 'delivered',
      providerStatus: 'Delivered',
      at: '2024-12-22T17:30:00.000Z',
    };
    const form = new URLSearchParams(FIELDS).toString();
    assert.deepEqual(await reportsOf('?secret=k', form), [report]);
    assert.deepEqual(await reportsOf('?secret=k', JSON.stringify(FIELDS)), [report]);
    assert.deepEqual(await reportsOf(`?secret=k&${form}`), [report]);
    // As its example appends them, to an address that has a query.
    assert.deepEqual(await reportsOf(`?secret=k?${form}`), [report]);
    assert.deepEqual(await reportsOf('?secret=k', 'status=Delivered&to=959000000001'), []);
    const [bare] = await reportsOf('?secret=k', 'messageId=A7-1&status=Sent&updatedAt=today');
    assert.deepEqual(bare, { messageId: 'A7-1', status: 'sent', providerStatus: 'Sent' });
  });

  test('[sms-t1753] every status; the reason of a failure', async () => {
    for (const [providerStatus, status, hasReason] of [
      ['Accepted', 'queued', false],
      ['Sent', 'sent', false],
      ['Pending', 'sent', false],
      ['Delivered', 'delivered', false],
      ['Success', 'delivered', false],
      ['Rejected', 'rejected', true],
      ['Failed', 'failed', true],
      ['Undelivered', 'failed', true],
      ['Error', 'failed', true],
      ['Expired', 'expired', true],
      ['?', 'unknown', false],
      ['constructor', 'unknown', false],
    ] as const) {
      const body = new URLSearchParams({ messageId: 'A7-1', status: providerStatus }).toString();
      assert.deepEqual(await reportsOf('?secret=k', body), [
        {
          messageId: 'A7-1',
          status,
          providerStatus,
          ...(hasReason ? { reason: providerStatus } : {}),
        },
      ]);
    }
  });

  test('[sms-t1754] a wrong or missing secret is refused, also one in the body', async () => {
    for (const [query, body] of [
      ['?secret=x', 'messageId=A7-1'],
      ['', 'messageId=A7-1&secret=k'],
      ['?messageId=A7-1', ''],
    ] as const) {
      const e = await testTool.rejectionOf(reportsOf(query, body));
      assert.ok(e instanceof SmsReportSignatureError, query);
    }
  });
});

import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsCpsms } from '@leyyo/sms-cpsms';
import { KEYS } from './cpsms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The reports of a call of the callback address with `query`. */
function reportsOf(query: string): Promise<readonly SmsReport[]> {
  const sms = SmsCpsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms.report({ url: `/sms/cpsms${query}`, headers: {}, body: '' }).finally(() => {
    smses.$testReset();
  });
}

describe('delivery reports', () => {
  test('[sms-t1170] the status and the number, by the id of the send; also after a second question mark', async () => {
    const reportOf = (code: string, status: SmsReport['status'], reason?: string): SmsReport => ({
      messageId: 'a1',
      to: '+447700900123',
      status,
      providerStatus: code,
      ...(reason === undefined ? {} : { reason }),
    });
    for (const [code, status, reason] of [
      ['1', 'delivered'],
      ['2', 'failed', '2'],
      ['4', 'sent'],
      ['8', 'failed', '8'],
      ['16', 'unknown'],
    ] as const) {
      const report = reportOf(code, status, reason);
      const fields = `status=${code}&receiver=447700900123`;
      assert.deepEqual(await reportsOf(`?secret=k&id=a1&${fields}`), [report]);
      assert.deepEqual(await reportsOf(`?secret=k&id=a1?${fields}`), [report]);
    }
    assert.deepEqual(await reportsOf('?secret=k&status=1&receiver=447700900123'), []);
  });

  test('[sms-t1171] a wrong or missing secret is refused', async () => {
    for (const query of ['?secret=x&id=a1&status=1', '?id=a1&status=1', '']) {
      const error = await testTool.rejectionOf(reportsOf(query));
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });
});

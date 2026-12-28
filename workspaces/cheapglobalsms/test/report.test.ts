import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsCheapglobalsms } from '@leyyo/sms-cheapglobalsms';
import { KEYS } from './cheapglobalsms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The reports of a POST of `result` to the callback address with `query`. */
function reportsOf(query: string, result?: string): Promise<readonly SmsReport[]> {
  const sms = SmsCheapglobalsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms
    .report({
      url: `/sms/cheapglobalsms${query}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(result === undefined ? {} : { result }).toString(),
    })
    .finally(() => {
      smses.$testReset();
    });
}

/** The JSON of one report of the docs with `status`. */
const resultOf = (status: unknown, info = ''): string =>
  JSON.stringify([
    {
      sms_id: '7',
      batch_id: '1_1_1437039374',
      units: '2',
      pages: '1',
      status,
      status_msg: 'MSG',
      info,
      extra_data: '',
    },
  ]);

describe('delivery reports', () => {
  test('[sms-t1579] the status by the id of the address, else by the batch id', async () => {
    for (const [code, status, reason] of [
      ['2', 'delivered'],
      ['1', 'sent'],
      ['0', 'queued'],
      ['-1', 'failed', 'MSG'],
      ['-2', 'rejected', 'MSG'],
      ['-3', 'expired', 'MSG'],
      ['-4', 'failed', 'MSG'],
      ['9', 'unknown', 'MSG'],
    ] as const) {
      const rest = { status, providerStatus: code, ...(reason === undefined ? {} : { reason }) };
      assert.deepEqual(await reportsOf('?secret=k&id=a1', resultOf(code)), [
        { messageId: 'a1', ...rest },
      ]);
      assert.deepEqual(await reportsOf('?secret=k', resultOf(Number(code))), [
        { messageId: '1_1_1437039374', ...rest },
      ]);
    }
    const [report] = await reportsOf('?secret=k&id=a1', resultOf('-1', 'Absent'));
    assert.equal(report?.reason, 'Absent');
  });

  test('[sms-t1580] a wrong or missing secret is refused', async () => {
    for (const query of ['?secret=x&id=a1', '?id=a1', '']) {
      const e = await testTool.rejectionOf(reportsOf(query, resultOf('2')));
      assert.ok(e instanceof SmsReportSignatureError);
    }
  });

  test('[sms-t1581] a body without a JSON list is refused; an entry without an id gives no report', async () => {
    for (const result of [undefined, 'x', '{}']) {
      await assert.rejects(reportsOf('?secret=k&id=a1', result), SmsReportSignatureError);
    }
    assert.deepEqual(await reportsOf('?secret=k', '[{"status":"2"},null]'), []);
  });
});

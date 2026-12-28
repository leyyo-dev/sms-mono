import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmsc } from '@leyyo/sms-smsc';
import { KEYS } from './smsc-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The secret string of the handler address of the tests. */
const SECRET = 'velo-handler_key';

/** A delivery status of SMSC, signed, with `extra` over the usual fields. */
function statusOf(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const fields = {
    id: '1234',
    phone: '447700900123',
    status: '1',
    time: '10.01.27 12:00:04',
    ts: '1799575204',
    type: '0',
    ...extra,
  };
  const signed = `${fields.id}:${fields.phone}:${fields.status}:${SECRET}`;
  return { ...fields, sha1: createHash('sha1').update(signed).digest('hex'), ...extra };
}

/** The connection of the tests. */
function attached(): SmsSmsc {
  return SmsSmsc.configure({ ...KEYS, reportSecret: SECRET }).attach();
}

describe('delivery reports', () => {
  test('[sms-t1392] a form body is one report by the id of the request and the number, its time from ts', async () => {
    const body = new URLSearchParams(statusOf()).toString();
    assert.deepEqual(await attached().report({ headers: {}, body }), [
      {
        messageId: '1234',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: '1',
        at: new Date(1_799_575_204_000).toISOString(),
      },
    ]);
  });

  test('[sms-t1393] a JSON body (fmt=3) with numbers; the statuses, the reasons and no time', async () => {
    const sms = attached();
    const read = (fields: object): Promise<readonly SmsReport[]> =>
      sms.report({ headers: {}, body: JSON.stringify(fields) });
    const numbers = { ...statusOf(), id: 1234, status: 1, ts: 1_799_575_204, type: 0 };
    assert.equal((await read(numbers))[0]?.status, 'delivered');
    const cases: [Record<string, string>, string, string | undefined][] = [
      [{ status: '-2' }, 'queued', undefined],
      [{ status: '-1' }, 'queued', undefined],
      [{ status: '0' }, 'sent', undefined],
      [{ status: '1', err: '200' }, 'delivered', undefined],
      [{ status: '3' }, 'expired', 'status-3'],
      [{ status: '20', err: '13' }, 'failed', 'err-13'],
      [{ status: '20', err: '245' }, 'unknown', 'err-245'],
      [{ status: '23', err: '253' }, 'rejected', 'err-253'],
      [{ status: '25', ts: '' }, 'rejected', 'status-25'],
      [{ status: '-3' }, 'unknown', 'status--3'],
      [{ status: '77' }, 'unknown', 'status-77'],
    ];
    for (const [extra, status, reason] of cases) {
      const [report] = await read(statusOf(extra));
      assert.equal(report?.status, status, JSON.stringify(extra));
      assert.equal(report.reason, reason, JSON.stringify(extra));
      assert.equal(report.at === undefined, extra['ts'] === '');
    }
  });

  test('[sms-t1394] another channel, an incoming message and a call answer no report', async () => {
    const sms = attached();
    for (const fields of [
      statusOf({ type: '4' }),
      statusOf({ type: '10' }),
      { id: '9', phone: '447700900123', mes: 'STOP', to: '447700900456' },
      { waitcall: '1', phone: '447700900123', ts: '1799575204' },
    ]) {
      const body = new URLSearchParams(fields).toString();
      assert.deepEqual(await sms.report({ headers: {}, body }), []);
    }
  });

  test('[sms-t1395] a wrong, a foreign or no hash is refused; no secret is a developer error', async () => {
    const sms = attached();
    const { sha1, ...unsigned } = statusOf();
    assert.ok(sha1 !== undefined);
    for (const body of [
      JSON.stringify(unsigned),
      JSON.stringify({ ...unsigned, sha1: 'velo' }),
      // The hash of another status, of another number.
      JSON.stringify({ ...unsigned, sha1, status: '20' }),
      JSON.stringify({ ...unsigned, sha1, phone: '447700900456' }),
      JSON.stringify({ sha1 }),
      '{',
      '',
    ]) {
      const e = await testTool.rejectionOf(sms.report({ headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, `${body}: ${String(e)}`);
    }
    const bare = SmsSmsc.named('bare').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        bare.report({ headers: {}, body: JSON.stringify(statusOf()) }),
      ),
      'leyyo.sms.smsc.no-report-secret',
    );
  });
});

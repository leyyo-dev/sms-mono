import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSendsms } from '@leyyo/sms-sendsms';
import { KEYS } from './sendsms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The signing secret of the webhook endpoint of the tests. */
const SECRET = 'whsec_velo-made-up';

/** The id of the message of the tests. */
const ID = 'b867e5ee-23d7-4ce3-ad8d-4f7a1affde7d';

/** The time now, in Unix seconds. */
function now(): number {
  return Math.floor(Date.now() / 1000);
}

/** One `v1` of a signature. */
function v1Of(body: string | Uint8Array, time: number, secret = SECRET): string {
  return `v1=${createHmac('sha256', secret)
    .update(`${String(time)}.`)
    .update(body)
    .digest('hex')}`;
}

/** The body of a `message.status` event, with `data` over the usual one. */
function bodyOf(data: object = {}, event = 'message.status'): string {
  return JSON.stringify({
    id: '01a04448-5bb1-714b-b576-5e532fabb50e',
    event,
    created_at: 1787851987,
    data: {
      id: ID,
      channel: 'sms',
      sender_id: '1898',
      recipient: '40700000001',
      status: 'delivered',
      error_code: null,
      error_message: null,
      parts: 1,
      created_at: 1787851920,
      sent_at: 1787851930,
      dlr_received_at: 1787851985,
      ...data,
    },
  });
}

/** A connection that knows the secret. */
function attached(): SmsSendsms {
  return SmsSendsms.configure({ ...KEYS, reportSecret: SECRET }).attach();
}

/** Reads a body signed now. */
function read(sms: SmsSendsms, body: string): Promise<readonly SmsReport[]> {
  const time = now();
  const signature = `t=${String(time)},${v1Of(body, time)}`;
  return sms.report({ headers: { 'X-SendSMS-Signature': signature }, body });
}

describe('delivery reports', () => {
  test('[sms-t1383] a signed message.status answers one report; the statuses, reasons and times', async () => {
    const sms = attached();
    assert.deepEqual(await read(sms, bodyOf()), [
      {
        messageId: ID,
        to: '+40700000001',
        status: 'delivered',
        providerStatus: 'delivered',
        at: new Date(1787851985 * 1000).toISOString(),
      },
    ]);
    const refused = { status: 'failed', error_code: 'carrier_rejected', dlr_received_at: null };
    const cases: [object, SmsReport['status'], string | undefined][] = [
      [{ status: 'undelivered' }, 'failed', 'undelivered'],
      [refused, 'failed', 'carrier_rejected'],
      [{ status: 'sent' }, 'sent', undefined],
      [{ status: 'queued' }, 'queued', undefined],
      [{ status: 'lost' }, 'unknown', 'lost'],
    ];
    for (const [data, status, reason] of cases) {
      const [report] = await read(sms, bodyOf(data));
      assert.equal(report?.status, status);
      assert.equal(report.reason, reason);
    }
    // Refused at once, without a receipt: the time of the event.
    const [failed] = await read(sms, bodyOf(refused));
    assert.equal(failed?.at, new Date(1787851987 * 1000).toISOString());
  });

  test('[sms-t1384] another event or another channel is checked and answers none', async () => {
    const sms = attached();
    assert.deepEqual(await read(sms, bodyOf({}, 'ping')), []);
    assert.deepEqual(await read(sms, bodyOf({}, 'message.received')), []);
    assert.deepEqual(await read(sms, bodyOf({ channel: 'whatsapp' })), []);
    assert.deepEqual(await read(sms, bodyOf({ id: null })), []);
    assert.deepEqual(await read(sms, '{"event":"ping"}'), []);
    const e = await testTool.rejectionOf(sms.report({ headers: {}, body: bodyOf({}, 'ping') }));
    assert.ok(e instanceof SmsReportSignatureError);
  });

  test('[sms-t1385] either signature of a rotated secret is enough, over the exact bytes', async () => {
    const sms = attached();
    const body = Buffer.from(`${bodyOf()}\n`);
    const time = now();
    const both = [v1Of(body, time, 'whsec_other'), v1Of(body, time)];
    for (const list of [both, [...both].reverse()]) {
      const headers = { 'x-sendsms-signature': `t=${String(time)}, ${list.join(', ')}` };
      assert.equal((await sms.report({ headers, body })).length, 1);
    }
  });

  test('[sms-t1386] a wrong, old, early or missing signature is refused, and so is a changed body', async () => {
    const sms = attached();
    const body = bodyOf();
    const time = now();
    const signed = (t: number, secret?: string): string =>
      `t=${String(t)},${v1Of(body, t, secret)}`;
    const cases: [string, string | undefined, string][] = [
      ['none', undefined, body],
      ['empty', '', body],
      ['no time', v1Of(body, time), body],
      ['a time that is no number', `t=now,${v1Of(body, time)}`, body],
      ['no v1', `t=${String(time)}`, body],
      ['an empty v1', `t=${String(time)},v1=`, body],
      ['a v1 that is no hex', `t=${String(time)},v1=${'z'.repeat(64)}`, body],
      ['another secret', signed(time, 'whsec_other'), body],
      ['old', signed(time - 310), body],
      ['early', signed(time + 310), body],
      ['another time', `t=${String(time - 1)},${v1Of(body, time)}`, body],
      ['a changed body', signed(time), body.replace('delivered', 'failed')],
    ];
    for (const [what, signature, given] of cases) {
      const headers = { 'x-sendsms-signature': signature };
      const e = await testTool.rejectionOf(sms.report({ headers, body: given }));
      assert.ok(e instanceof SmsReportSignatureError, `${what}: ${String(e)}`);
    }
    // Within the 5 minutes.
    const late = { 'x-sendsms-signature': signed(time - 280) };
    assert.equal((await sms.report({ headers: late, body })).length, 1);
  });

  test('[sms-t1387] a connection without the secret says so', async () => {
    const sms = SmsSendsms.configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: bodyOf() })),
      'leyyo.sms.sendsms.no-report-secret',
    );
  });
});

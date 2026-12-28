import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsTurbosms } from '@leyyo/sms-turbosms';
import { KEYS } from './turbosms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The secret key of the webhook of the tests. */
const SECRET = 'velo-webhook-key';

/** The signature of an event: the SHA1 of the key and the id. */
function signatureOf(id: string): string {
  return createHash('sha1').update(`${SECRET}${id}`).digest('hex');
}

/** A delivery event of an SMS, signed, with `data` over the usual one. */
function eventOf(data: object = {}, extra: object = {}): Record<string, unknown> {
  return {
    id: '1001',
    signature: signatureOf('1001'),
    type: 'DLR_SMS_API',
    date: '2027-01-10 12:00:05',
    try: 1,
    data: {
      message_id: 'f83f8868-5e46-c6cf-e4fb-615e5a293754',
      status: 'DELIVRD',
      sent_date: '2027-01-10 12:00:00',
      dlr_date: '2027-01-10 12:00:04',
      error_code: '000',
      ...data,
    },
    ...extra,
  };
}

describe('delivery reports', () => {
  test('[sms-t1295] a JSON event, its time from the clock of Kyiv; the statuses and reasons', async () => {
    const sms = SmsTurbosms.configure({ ...KEYS, reportSecret: SECRET }).attach();
    const read = (event: object): Promise<readonly SmsReport[]> =>
      sms.report({ headers: {}, body: JSON.stringify(event) });
    assert.deepEqual(await read(eventOf()), [
      {
        messageId: 'f83f8868-5e46-c6cf-e4fb-615e5a293754',
        status: 'delivered',
        providerStatus: 'DELIVRD',
        at: '2027-01-10T10:00:04.000Z',
      },
    ]);
    const cases: [object, string, string | null, string | null][] = [
      [
        { status: 'EXPIRED', dlr_date: '2027-07-10 12:00:04' },
        'expired',
        'EXPIRED',
        '2027-07-10T09:00:04.000Z',
      ],
      // The hour that comes twice, and the one that never comes.
      [
        { status: 'UNDELIV', error_code: 27, dlr_date: '2027-10-31 03:30:00' },
        'failed',
        '27',
        null,
      ],
      [{ status: 'REJECTD', dlr_date: '2027-03-28 03:30:00' }, 'rejected', 'REJECTD', null],
      [{ status: 'VELO', dlr_date: null }, 'unknown', 'VELO', null],
    ];
    for (const [data, status, reason, at] of cases) {
      const [report] = await read(eventOf(data));
      assert.deepEqual(
        [report?.status, report?.reason ?? null, report?.at ?? null],
        [status, reason, at],
      );
    }
    for (const type of ['DLR_VIBER_API', 'INBOX_VIBER_SESSION', 'DLR_SMS_SMPP']) {
      assert.deepEqual(await read(eventOf({}, { type })), []);
    }
    assert.deepEqual(await read(eventOf({ message_id: '' })), []);
  });

  test('[sms-t1298] a form event with data[...] fields', async () => {
    const sms = SmsTurbosms.configure({ ...KEYS, reportSecret: SECRET }).attach();
    const body = new URLSearchParams({
      id: '1002',
      signature: signatureOf('1002').toUpperCase(),
      type: 'DLR_SMS_API',
      'data[message_id]': 'id-2',
      'data[status]': 'UNDELIV',
      'data[error_code]': '1',
    }).toString();
    const reports = await sms.report({ headers: {}, body });
    assert.deepEqual(reports, [
      { messageId: 'id-2', status: 'failed', providerStatus: 'UNDELIV', reason: '1' },
    ]);
  });

  test('[sms-t1299] a wrong, a foreign or no signature is refused; no secret key is a developer error', async () => {
    const sms = SmsTurbosms.configure({ ...KEYS, reportSecret: SECRET }).attach();
    for (const body of [
      JSON.stringify(eventOf({}, { signature: signatureOf('1002') })),
      JSON.stringify(eventOf({}, { signature: 'velo' })),
      JSON.stringify(eventOf({}, { signature: undefined })),
      JSON.stringify(eventOf({}, { id: undefined })),
      '{',
      '',
    ]) {
      const e = await testTool.rejectionOf(sms.report({ headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, `${body}: ${String(e)}`);
    }
    const bare = SmsTurbosms.named('bare').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(bare.report({ headers: {}, body: JSON.stringify(eventOf()) })),
      'leyyo.sms.turbosms.no-report-secret',
    );
  });
});

import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsUnisender } from '@leyyo/sms-unisender';
import { KEYS } from './unisender-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The data of the documented event of a delivered SMS, with `extra` over it. */
function dataOf(extra: object = {}): object {
  return {
    phone: '447700900123',
    sms_id: 142_460_906,
    status: 'ok_delivered',
    status_group: 'success_pending_group',
    tariff: 'RU_MTS',
    sender: 'MyCompany',
    parts_count: 1,
    price: '6.5200',
    currency: 'RUB',
    ...extra,
  };
}

/** An event `sms_status` of a list. */
function eventOf(extra: object = {}, time = '2026-12-10 09:15:42'): object {
  return { event_name: 'sms_status', event_time: time, event_data: dataOf(extra) };
}

/**
 * The body Unisender posts, signed as it documents: the text with the key in the place of `auth`,
 * its MD5 written there instead. `print` makes the text.
 */
function signedOf(
  fields: object,
  print: (value: object) => string = JSON.stringify,
  key = KEYS.apiKey,
): string {
  const text = print({ auth: key, ...fields });
  const auth = createHash('md5').update(text).digest('hex');
  return text.replace(key, () => auth);
}

/** A notification with a list of events of one user. */
function listOf(...events: object[]): object {
  return { events_by_user: [{ login: 'velo', events }] };
}

describe('delivery reports', () => {
  test('[sms-t1665] the events of a list, its auth checked; every status, new ones by their start', async () => {
    const sms = SmsUnisender.configure(KEYS).attach();
    const read = (body: string): Promise<readonly SmsReport[]> => sms.report({ headers: {}, body });
    assert.deepEqual(await read(signedOf(listOf(eventOf()))), [
      {
        messageId: '142460906',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'ok_delivered',
        at: '2026-12-10T09:15:42.000Z',
      },
    ]);
    const cases: [string, string][] = [
      ['not_sent', 'queued'],
      ['ok_sent', 'sent'],
      ['ok_delivered', 'delivered'],
      ['err_src_invalid', 'rejected'],
      ['err_dest_invalid', 'rejected'],
      ['err_not_allowed', 'rejected'],
      ['err_skip_letter', 'failed'],
      ['err_delivery_failed', 'failed'],
      ['err_expired', 'expired'],
      ['err_lost', 'failed'],
      ['err_internal', 'failed'],
      ['ok_velo', 'sent'],
      ['err_velo', 'failed'],
      ['velo', 'unknown'],
    ];
    const reports = await read(signedOf(listOf(...cases.map(([status]) => eventOf({ status })))));
    assert.deepEqual(
      reports.map((r) => [r.providerStatus, r.status, r.reason ?? null]),
      cases.map(([status, own]) => [status, own, status.startsWith('err_') ? status : null]),
    );
  });

  test('[sms-t1666] one event at the top (single_event), several users; other events and campaigns answer none', async () => {
    const sms = SmsUnisender.configure(KEYS).attach();
    const read = (fields: object): Promise<readonly SmsReport[]> =>
      sms.report({ headers: {}, body: signedOf(fields) });
    const single = { event_name: 'sms_status', event_time: 'soon', login: 'velo' };
    assert.deepEqual(await read({ ...single, ...dataOf({ phone: null }) }), [
      { messageId: '142460906', status: 'delivered', providerStatus: 'ok_delivered' },
    ]);
    const users = [
      { login: 'velo', events: [eventOf({ sms_id: '1' })] },
      { login: 'velo-2', events: [eventOf({ sms_id: '2' })] },
    ];
    assert.deepEqual(
      (await read({ events_by_user: users })).map((r) => r.messageId),
      ['1', '2'],
    );
    const others = listOf(
      eventOf({ sms_id: undefined, campaign_id: 312_345_678 }),
      { event_name: 'email_status', event_time: '2026-12-10 09:15:42', event_data: dataOf() },
      { event_name: 'user_payment' },
    );
    assert.deepEqual(await read(others), []);
    assert.deepEqual(await read({ events_by_user: [null, { login: 'velo' }] }), []);
  });

  test('[sms-t1667] auth is the MD5 of the body as it came: spaces, escapes, bytes, a key with $', async () => {
    const key = '$&velo$1';
    const sms = SmsUnisender.configure({ apiKey: key }).attach();
    const fields = listOf(eventOf({ metadata: { note: 'Велосипед / Şube' } }));
    const pretty = signedOf(fields, (v) => JSON.stringify(v, null, 4), key);
    // As PHP prints JSON: the slashes and the letters beyond ASCII escaped.
    const php = signedOf(
      fields,
      (v) =>
        JSON.stringify(v)
          .replace(/\//g, '\\/')
          .replace(
            /[\u0080-\uffff]/g,
            (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
          ),
      key,
    );
    for (const body of [pretty, php, new TextEncoder().encode(pretty)]) {
      assert.equal((await sms.report({ headers: {}, body })).length, 1);
    }
  });

  test('[sms-t1668] a changed body, a foreign or no auth is refused; no key is a developer error', async () => {
    const sms = SmsUnisender.configure(KEYS).attach();
    const good = signedOf(listOf(eventOf({ status: 'err_expired' })));
    const nested = { ...listOf(eventOf()), auth: undefined, data: { auth: 'a'.repeat(32) } };
    for (const body of [
      good.replace('err_expired', 'ok_delivered'),
      `${good} `,
      signedOf(listOf(eventOf()), JSON.stringify, 'another-key'),
      JSON.stringify({ auth: KEYS.apiKey, ...listOf(eventOf()) }),
      JSON.stringify(listOf(eventOf())),
      JSON.stringify(nested),
      '[]',
      '{',
      '',
    ]) {
      const e = await testTool.rejectionOf(sms.report({ headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, `${body}: ${String(e)}`);
    }
    const bare = SmsUnisender.named('bare').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(bare.report({ headers: {}, body: good })),
      'leyyo.sms.unisender.missing-api-key',
    );
  });
});

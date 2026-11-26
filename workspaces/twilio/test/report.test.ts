import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsTwilio } from '@leyyo/sms-twilio';
import { KEYS } from './twilio-api.ts';

const CALLBACK = 'https://velo.example/sms/status?tenant=1';

afterEach(() => {
  smses.$testReset();
});

/** A status callback as Twilio posts it, signed with the Auth Token over the address. */
const callbackOf = (
  fields: Record<string, string>,
  token = KEYS.authToken,
): {
  headers: Record<string, string>;
  body: string;
} => {
  const signed =
    CALLBACK +
    Object.keys(fields)
      .sort()
      .map((k) => `${k}${fields[k] ?? ''}`)
      .join('');
  return {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Twilio-Signature': createHmac('sha1', token).update(signed).digest('base64'),
    },
    body: new URLSearchParams(fields).toString(),
  };
};

describe('delivery reports', () => {
  test('[sms-t276] a signed status callback is one report; undelivered is failed with its code', async () => {
    const sms = SmsTwilio.configure({ ...KEYS, statusCallback: CALLBACK }).attach();
    const fields = {
      MessageSid: 'SM0000000000000000000000000000000a',
      MessageStatus: 'undelivered',
      To: '+905550000001',
      ErrorCode: '30003',
      AccountSid: KEYS.accountSid,
    };
    assert.deepEqual(await sms.report(callbackOf(fields)), [
      {
        messageId: fields.MessageSid,
        to: '+905550000001',
        status: 'failed',
        providerStatus: 'undelivered',
        reason: '30003',
      },
    ]);
    const delivered = await sms.report(
      callbackOf({ MessageSid: 'SM1', MessageStatus: 'delivered', To: '+905550000001' }),
    );
    assert.equal(delivered[0]?.status, 'delivered');
    const inbound = await sms.report(callbackOf({ MessageSid: 'SM2', SmsStatus: 'received' }));
    assert.deepEqual(inbound, []);
  });

  test('[sms-t277] a changed field, another token or no signature is refused; no token is a developer error', async () => {
    const sms = SmsTwilio.configure({ ...KEYS, statusCallback: CALLBACK }).attach();
    const good = callbackOf({ MessageSid: 'SM3', MessageStatus: 'sent' });
    const refused = [
      { ...good, body: good.body.replace('sent', 'delivered') },
      callbackOf({ MessageSid: 'SM3', MessageStatus: 'sent' }, 'other-token'),
      { ...good, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    ];
    for (const notification of refused) {
      assert.ok(
        (await testTool.rejectionOf(sms.report(notification))) instanceof SmsReportSignatureError,
      );
    }
    const keyOnly = SmsTwilio.named('key')
      .configure({ accountSid: KEYS.accountSid, apiKeySid: 'SK1', apiKeySecret: 's' })
      .attach();
    const error = (await testTool.rejectionOf(keyOnly.report(good))) as DeveloperError;
    assert.equal(error.code, 'leyyo.sms.twilio.report-setup');
  });
});

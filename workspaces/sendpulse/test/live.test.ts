import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SENDPULSE_CONFIG, SmsSendpulse } from '@leyyo/sms-sendpulse';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SendPulse when the client credentials, the sender and the recipient
// are set: SMS_SENDPULSE_CLIENT_ID, SMS_SENDPULSE_CLIENT_SECRET, SMS_SENDPULSE_FROM and
// SMS_SENDPULSE_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_SENDPULSE');
const isSet = ['clientId', 'clientSecret', 'from', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-sendpulse',
    target: 'SendPulse SMS API',
    kind: 'account',
  });
  test('[sms-t1335] sends one real SMS through SendPulse and answers the id of its campaign', async () => {
    attachFetch();
    const sms = SmsSendpulse.configure(SMS_SENDPULSE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-sendpulse live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

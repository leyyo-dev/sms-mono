import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_JUSIBE_CONFIG, SmsJusibe } from '@leyyo/sms-jusibe';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Jusibe when the keys, the sender and the recipient (a Nigerian number)
// are set: SMS_JUSIBE_PUBLIC_KEY, SMS_JUSIBE_ACCESS_TOKEN, SMS_JUSIBE_FROM and SMS_JUSIBE_TEST_TO.
// Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_JUSIBE');
const isSet = ['publicKey', 'accessToken', 'from', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-jusibe',
    target: 'Jusibe HTTP API',
    kind: 'account',
  });
  test('[sms-t1513] sends one real SMS through Jusibe and answers its id', async () => {
    attachFetch();
    const sms = SmsJusibe.configure(SMS_JUSIBE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-jusibe live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

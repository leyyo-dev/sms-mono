import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ASANAK_CONFIG, SmsAsanak } from '@leyyo/sms-asanak';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Asanak when the account and the recipient are set:
// SMS_ASANAK_USERNAME, SMS_ASANAK_PASSWORD, SMS_ASANAK_FROM and SMS_ASANAK_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ASANAK');
const isSet = ['username', 'password', 'from', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-asanak',
    target: 'Asanak web service v2',
    kind: 'account',
  });
  test('[sms-t1715] sends one real SMS through Asanak and answers its id', async () => {
    attachFetch();
    const sms = SmsAsanak.configure(SMS_ASANAK_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-asanak live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

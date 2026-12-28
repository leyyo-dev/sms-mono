import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_FIRETEXT_CONFIG, SmsFiretext } from '@leyyo/sms-firetext';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through FireText when the account and the recipient are set:
// SMS_FIRETEXT_API_KEY, SMS_FIRETEXT_FROM and SMS_FIRETEXT_TEST_TO. Skipped otherwise; it waits
// for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_FIRETEXT');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-firetext',
    target: 'FireText SMS API',
    kind: 'account',
  });
  test('[sms-t1192] sends one real SMS through FireText and answers its reference', async () => {
    attachFetch();
    const sms = SmsFiretext.configure(SMS_FIRETEXT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-firetext live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

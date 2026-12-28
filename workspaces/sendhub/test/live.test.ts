import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SENDHUB_CONFIG, SmsSendhub } from '@leyyo/sms-sendhub';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SendHub when the account and the recipient are set:
// SMS_SENDHUB_USERNAME, SMS_SENDHUB_API_KEY and
// SMS_SENDHUB_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_SENDHUB');
const isSet = ['username', 'apiKey', 'testTo'].every((i) => env[i] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-sendhub',
    target: 'SendHub API',
    kind: 'account',
  });
  test('[sms-t1630] sends one real SMS through SendHub and answers its message_id', async () => {
    attachFetch();
    const sms = SmsSendhub.configure(SMS_SENDHUB_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-sendhub live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

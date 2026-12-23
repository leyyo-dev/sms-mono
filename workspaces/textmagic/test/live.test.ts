import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_TEXTMAGIC_CONFIG, SmsTextmagic } from '@leyyo/sms-textmagic';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Textmagic when the keys and the recipient are set:
// SMS_TEXTMAGIC_USERNAME, SMS_TEXTMAGIC_API_KEY and SMS_TEXTMAGIC_TEST_TO (SMS_TEXTMAGIC_FROM
// optional, the account's default sender without it). Skipped otherwise; it waits for an
// account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_TEXTMAGIC');
const isSet =
  env['username'] !== undefined && env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-textmagic',
    target: 'Textmagic REST API v2',
    kind: 'account',
  });
  test('[sms-t869] sends one real SMS through Textmagic and answers its message id', async () => {
    attachFetch();
    const sms = SmsTextmagic.configure(SMS_TEXTMAGIC_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-textmagic live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

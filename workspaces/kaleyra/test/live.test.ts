import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_KALEYRA_CONFIG, SmsKaleyra } from '@leyyo/sms-kaleyra';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Kaleyra when the account, the sender and the recipient are set:
// SMS_KALEYRA_SID, SMS_KALEYRA_API_KEY, SMS_KALEYRA_FROM and SMS_KALEYRA_TEST_TO
// (SMS_KALEYRA_REGION and SMS_KALEYRA_MESSAGE_TYPE are optional). Skipped otherwise; it waits for
// an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_KALEYRA');
const isSet =
  env['sid'] !== undefined &&
  env['apiKey'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-kaleyra',
    target: 'Kaleyra SMS API v1',
    kind: 'account',
  });
  test('[sms-t816] sends one real SMS through Kaleyra and answers its message id', async () => {
    attachFetch();
    const sms = SmsKaleyra.configure(SMS_KALEYRA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: 'A test message of the Leyyo Kaleyra driver.',
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

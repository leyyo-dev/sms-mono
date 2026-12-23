import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_AWS_CONFIG, SmsAws } from '@leyyo/sms-aws';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through AWS End User Messaging SMS when the region, a sender and the
// recipient are all set: SMS_AWS_REGION, SMS_AWS_FROM or SMS_AWS_ORIGINATION_IDENTITY, and
// SMS_AWS_TEST_TO; the credentials are SMS_AWS_ACCESS_KEY_ID with SMS_AWS_SECRET_ACCESS_KEY, else
// the SDK's credential chain (AWS_PROFILE, AWS_ACCESS_KEY_ID, a role). Skipped otherwise. It prints
// nothing: no secret, no number.
const env = testTool.envOf('SMS_AWS');
const isSet =
  env['region'] !== undefined &&
  (env['from'] !== undefined || env['originationIdentity'] !== undefined) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-aws',
    target: 'AWS End User Messaging SMS',
    kind: 'account',
  });
  test('[sms-t78] sends one SMS through AWS and answers its MessageId', async () => {
    const sms = SmsAws.configure(SMS_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-aws live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

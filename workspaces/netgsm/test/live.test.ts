import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_NETGSM_CONFIG, SmsNetgsm } from '@leyyo/sms-netgsm';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Netgsm when the user, its password, a sender and the recipient are
// all set: SMS_NETGSM_USERNAME, SMS_NETGSM_PASSWORD, SMS_NETGSM_FROM and SMS_NETGSM_TEST_TO
// (SMS_NETGSM_BASE_URL may point to the sandbox). Skipped otherwise. It prints nothing: no
// secret, no number.
const env = testTool.envOf('SMS_NETGSM');
const isSet =
  env['username'] !== undefined &&
  env['password'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-netgsm',
    target: 'Netgsm SMS API v3',
    kind: 'account',
  });
  test('[sms-t179] sends one SMS through Netgsm and answers its job id', async () => {
    attachFetch();
    const sms = SmsNetgsm.configure(SMS_NETGSM_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-netgsm live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

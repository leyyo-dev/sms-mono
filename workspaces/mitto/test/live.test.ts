import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MITTO_CONFIG, SmsMitto } from '@leyyo/sms-mitto';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Mitto when the key, the sender and the recipient are set:
// SMS_MITTO_API_KEY, SMS_MITTO_FROM and SMS_MITTO_TEST_TO (the machine's address must be on the
// account's IP whitelist). Skipped otherwise; it waits for an account. It prints nothing: no
// secret, no number.
const env = testTool.envOf('SMS_MITTO');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({ package: '@leyyo/sms-mitto', target: 'Mitto SMS API', kind: 'account' });
  test('[sms-t789] sends one real SMS through Mitto and answers its message id', async () => {
    attachFetch();
    const sms = SmsMitto.configure(SMS_MITTO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-mitto live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

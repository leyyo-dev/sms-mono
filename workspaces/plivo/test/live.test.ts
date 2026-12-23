import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_PLIVO_CONFIG, SmsPlivo } from '@leyyo/sms-plivo';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Plivo when the account, a sender and the recipient are all set:
// SMS_PLIVO_AUTH_ID, SMS_PLIVO_AUTH_TOKEN, SMS_PLIVO_FROM (or
// SMS_PLIVO_POWERPACK_UUID) and SMS_PLIVO_TEST_TO. Skipped
// otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_PLIVO');
const isSet =
  env['authId'] !== undefined &&
  env['authToken'] !== undefined &&
  (env['from'] !== undefined || env['powerpackUuid'] !== undefined) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-plivo',
    target: 'Plivo Message API v1',
    kind: 'account',
  });
  test('[sms-t191] sends one SMS through Plivo and answers its message uuid', async () => {
    attachFetch();
    const sms = SmsPlivo.configure(SMS_PLIVO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-plivo live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_PRIMOTEXTO_CONFIG, SmsPrimotexto } from '@leyyo/sms-primotexto';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Primotexto when the API key and the recipient are set:
// SMS_PRIMOTEXTO_API_KEY and SMS_PRIMOTEXTO_TEST_TO (SMS_PRIMOTEXTO_FROM optional: a short code of
// Primotexto without it). Skipped otherwise; it waits for an account. It prints nothing: no
// secret, no number.
const env = testTool.envOf('SMS_PRIMOTEXTO');
const isSet = env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-primotexto',
    target: 'Primotexto REST API v2',
    kind: 'account',
  });
  test('[sms-t1315] sends one real SMS through Primotexto and answers its message id', async () => {
    attachFetch();
    const sms = SmsPrimotexto.configure(SMS_PRIMOTEXTO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-primotexto live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

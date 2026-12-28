import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ALTIRIA_CONFIG, SmsAltiria } from '@leyyo/sms-altiria';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Altiria when the account, the sender and the recipient are set:
// SMS_ALTIRIA_API_KEY (or SMS_ALTIRIA_USERNAME and SMS_ALTIRIA_API_PASSWORD), SMS_ALTIRIA_FROM and
// SMS_ALTIRIA_TEST_TO (the machine's address must be allowed in the account). Skipped otherwise;
// it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ALTIRIA');
const hasAccount =
  env['apiKey'] !== undefined ||
  (env['username'] !== undefined && env['apiPassword'] !== undefined);
const isSet = hasAccount && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-altiria',
    target: 'Altiria REST API',
    kind: 'account',
  });
  test('[sms-t1257] sends one real SMS through Altiria and answers the id of its message', async () => {
    attachFetch();
    const sms = SmsAltiria.configure(SMS_ALTIRIA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-altiria live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.results[0]?.messageId ?? '', '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});

import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsHost, smses } from '@leyyo/sms';

/** The SDK modules loaded so far. */
const loaded = vi.hoisted(() => new Set<string>());

// A stand-in of the SDK module that tells when it is loaded and answers every send.
vi.mock('@aws-sdk/client-pinpoint-sms-voice-v2', () => {
  loaded.add('pinpoint');
  class SendTextMessageCommand {
    constructor(readonly input: unknown) {}
  }
  class PinpointSMSVoiceV2Client {
    readonly config = { credentials: () => Promise.resolve({}) };
    send(): Promise<{ MessageId: string }> {
      return Promise.resolve({ MessageId: 'velo-aws-1' });
    }
    destroy(): void {
      // Nothing to close.
    }
  }
  return { PinpointSMSVoiceV2Client, SendTextMessageCommand };
});

afterEach(async () => {
  connections.$testReset();
  smses.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('the SDK of the AWS driver', () => {
  test('[sms-t294] importing and starting load no SDK; the first send does, SMS_AWS_EAGER at start', async () => {
    const { SmsAws, SMS_AWS_CONFIG } = await import('@leyyo/sms-aws');
    config.load({
      sources: [
        testTool.source({
          SMS_AWS_REGION: 'eu-west-1',
          SMS_AWS_ACCESS_KEY_ID: 'AKIDVELOEXAMPLE',
          SMS_AWS_SECRET_ACCESS_KEY: 'velo-secret',
          SMS_AWS_FROM: '+12025550100',
          SMS_AWS_ALERTS_REGION: 'eu-west-1',
          SMS_AWS_ALERTS_ACCESS_KEY_ID: 'AKIDVELOEXAMPLE',
          SMS_AWS_ALERTS_SECRET_ACCESS_KEY: 'velo-secret',
          SMS_AWS_ALERTS_EAGER: 'true',
        }),
      ],
    });
    const sms = SmsAws.configure(SMS_AWS_CONFIG).attach();
    const host = new SmsHost();
    await host.connect();
    try {
      assert.equal(sms.isConnected, false);
      assert.deepEqual([...loaded], []);
      const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
      assert.equal(sent.messageId, 'velo-aws-1');
      assert.deepEqual([...loaded], ['pinpoint']);
    } finally {
      await host.close();
    }
    connections.$testReset();
    smses.$testReset();

    // SMS_AWS_<NAME>_EAGER opens the connection at start.
    const alerts = SmsAws.named('alerts').configure(SMS_AWS_CONFIG).attach();
    const eagerHost = new SmsHost();
    await eagerHost.connect();
    assert.equal(alerts.isConnected, true);
    await eagerHost.close();
  });
});

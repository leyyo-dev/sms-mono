import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSendhub } from '@leyyo/sms-sendhub';

describe('transport policy (common-1660)', () => {
  test('[sms-t1629] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'sendhub',
      attach: (name, address, insecure) =>
        SmsSendhub.named(name)
          .configure({ username: 'l', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

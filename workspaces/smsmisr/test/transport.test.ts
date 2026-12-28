import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsmisr } from '@leyyo/sms-smsmisr';

describe('transport policy (common-1660)', () => {
  test('[sms-t1540] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsmisr',
      attach: (name, address, insecure) =>
        SmsSmsmisr.named(name)
          .configure({ clientId: 'c', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

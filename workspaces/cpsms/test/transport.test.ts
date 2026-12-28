import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsCpsms } from '@leyyo/sms-cpsms';

describe('transport policy (common-1660)', () => {
  test('[sms-t1173] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'cpsms',
      attach: (name, address, insecure) =>
        SmsCpsms.named(name)
          .configure({ username: 'u', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

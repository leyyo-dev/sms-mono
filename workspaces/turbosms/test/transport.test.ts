import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsTurbosms } from '@leyyo/sms-turbosms';

describe('transport policy (common-1660)', () => {
  test('[sms-t1296] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'turbosms',
      attach: (name, address, insecure) =>
        SmsTurbosms.named(name).configure({ token: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

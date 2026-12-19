import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsDexatel } from '@leyyo/sms-dexatel';

describe('transport policy (common-1660)', () => {
  test('[sms-t943] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'dexatel',
      attach: (name, address, insecure) =>
        SmsDexatel.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

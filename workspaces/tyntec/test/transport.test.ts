import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsTyntec } from '@leyyo/sms-tyntec';

describe('transport policy (common-1660)', () => {
  test('[sms-t982] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'tyntec',
      attach: (name, address, insecure) =>
        SmsTyntec.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

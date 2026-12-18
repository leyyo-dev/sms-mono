import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsMocean } from '@leyyo/sms-mocean';

describe('transport policy (common-1660)', () => {
  test('[sms-t704] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'mocean',
      attach: (name, address, insecure) =>
        SmsMocean.named(name).configure({ apiToken: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsCm } from '@leyyo/sms-cm';

describe('transport policy (common-1660)', () => {
  test('[sms-t718] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'cm',
      attach: (name, address, insecure) =>
        SmsCm.named(name).configure({ productToken: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

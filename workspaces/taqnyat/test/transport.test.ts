import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsTaqnyat } from '@leyyo/sms-taqnyat';

describe('transport policy (common-1660)', () => {
  test('[sms-t1274] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'taqnyat',
      attach: (name, address, insecure) =>
        SmsTaqnyat.named(name).configure({ token: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

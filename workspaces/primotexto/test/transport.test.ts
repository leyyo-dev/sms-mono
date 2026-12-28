import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsPrimotexto } from '@leyyo/sms-primotexto';

describe('transport policy (common-1660)', () => {
  test('[sms-t1314] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'primotexto',
      attach: (name, address, insecure) =>
        SmsPrimotexto.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

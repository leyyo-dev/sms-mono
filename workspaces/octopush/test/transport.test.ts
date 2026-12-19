import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsOctopush } from '@leyyo/sms-octopush';

describe('transport policy (common-1660)', () => {
  test('[sms-t800] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'octopush',
      attach: (name, address, insecure) =>
        SmsOctopush.named(name)
          .configure({ login: 'l', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

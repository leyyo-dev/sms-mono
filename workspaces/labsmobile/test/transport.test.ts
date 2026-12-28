import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsLabsmobile } from '@leyyo/sms-labsmobile';

describe('transport policy (common-1660)', () => {
  test('[sms-t1234] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'labsmobile',
      attach: (name, address, insecure) =>
        SmsLabsmobile.named(name)
          .configure({ username: 'u', apiToken: 't', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

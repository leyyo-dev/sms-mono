import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsClicksend } from '@leyyo/sms-clicksend';

describe('transport policy (common-1660)', () => {
  test('[sms-t309] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'clicksend',
      attach: (name, address, insecure) =>
        SmsClicksend.named(name)
          .configure({ username: 'u', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

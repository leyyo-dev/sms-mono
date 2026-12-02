import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsTelnyx } from '@leyyo/sms-telnyx';

describe('transport policy (common-1660)', () => {
  test('[sms-t318] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'telnyx',
      attach: (name, address, insecure) =>
        SmsTelnyx.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});

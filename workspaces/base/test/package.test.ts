import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';

describe('[1.1] package', () => {
  test('[1.1.1] loads', async () => {
    const sms = await import('@leyyo/sms');
    assert.equal(typeof sms.SmsBase, 'function');
  });

  test('[1.1.2] loads its testing entry', async () => {
    const testing = await import('@leyyo/sms/testing');
    assert.equal(typeof testing.SmsMemory.create, 'function');
    assert.equal(typeof testing.smsSuite, 'function');
  });
});

import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';

describe('package', () => {
  test('[sms-t105] loads', async () => {
    const sms = await import('@leyyo/sms');
    assert.equal(typeof sms.SmsBase, 'function');
  });

  test('[sms-t106] loads its testing entry', async () => {
    const testing = await import('@leyyo/sms/testing');
    assert.equal(typeof testing.SmsMemory.create, 'function');
    assert.equal('smsSuite' in testing, false, 'the testing entry loads without Vitest');
    const suite = await import('@leyyo/sms/testing/suite');
    assert.equal(typeof suite.smsSuite, 'function');
  });
});

import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { sourceHooks, type SourceOpened } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';

// The hooks of the area and of one connection are in the contract suite (contract.test.ts);
// this is what an SMS connection reports.

afterEach(() => {
  smses.$testReset();
  sourceHooks.$testReset();
});

describe('hooks (docs/hooks.md)', () => {
  test('[sms-t99] a hook object and a transport get opened and closed', async () => {
    const opened: SourceOpened[] = [];
    const transport = testTool.transport();
    smses.hook({ opened: (e) => void opened.push(e) });
    smses.hook(transport);
    const sms = SmsMemory.create('alerts').configure({ from: 'Velo', callTimeoutMs: 500 }).attach();
    await sms.connect();
    await sms.close();
    await testTool.settle();
    assert.equal(opened.length, 1);
    testMatch.like(opened[0], {
      area: 'sms',
      tech: 'memory',
      name: 'alerts',
      driver: 'SmsMemory',
      given: 'options',
      fields: { from: 'Velo', callTimeoutMs: 500 },
      hasNative: false,
    });
    testMatch.same(
      transport.sent.map((s) => s.channel),
      ['sms.opened', 'sms.closed'],
    );
  });
});

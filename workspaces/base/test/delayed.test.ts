import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { delayedJobs } from '@leyyo/delayed';
import { memoryDelayedStore } from '@leyyo/delayed/testing';
import { smses } from '@leyyo/sms';
import { smsSchedule } from '@leyyo/sms/delayed';
import { SmsMemory } from '@leyyo/sms/testing';

const HOUR = 3_600_000;
const later = (ms: number): Date => new Date(Date.now() + ms);
let sms: SmsMemory;

beforeEach(async () => {
  delayedJobs.use(memoryDelayedStore());
  sms = SmsMemory.create('main').configure({ from: 'Velo' }).attach();
  await sms.connect();
});

afterEach(() => {
  delayedJobs.$testReset();
  smses.$testReset();
});

describe('scheduled SMS', () => {
  test('[sms-t273] sends at its time through the connection of its name, not before', async () => {
    await smsSchedule.send(
      'main',
      { to: '+12025550142', text: 'Your bike is ready' },
      { delayMs: HOUR },
    );
    await delayedJobs.runDue(later(HOUR / 2));
    assert.equal(sms.sent.length, 0);
    const round = await delayedJobs.runDue(later(2 * HOUR));
    assert.equal(round.ran, 1);
    assert.equal(sms.sent.length, 1);
    assert.equal(sms.sent[0]?.text, 'Your bike is ready');
  });

  test('[sms-t274] parks at once a message the connection refuses as invalid', async () => {
    const scheduled = await smsSchedule.send(
      'main',
      { to: 'not a number', text: 'x' },
      { delayMs: 0 },
    );
    const round = await delayedJobs.runDue(later(1000));
    assert.equal(round.parked, 1);
    assert.equal((await delayedJobs.find(scheduled.id))?.attempt, 1);
  });

  test('[sms-t275] refuses an unknown connection and a message with its own sendAt', async () => {
    const unknown = await testTool.rejectionOf(
      Promise.resolve().then(() =>
        smsSchedule.send('nope', { to: '+12025550142', text: 'x' }, { delayMs: 0 }),
      ),
    );
    assert.equal((unknown as DeveloperError).code, 'leyyo.sms.not-found');
    const withSendAt = await testTool.rejectionOf(
      Promise.resolve().then(() =>
        smsSchedule.send(
          'main',
          { to: '+12025550142', text: 'x', sendAt: later(HOUR) },
          { delayMs: 0 },
        ),
      ),
    );
    assert.equal((withSendAt as DeveloperError).code, 'leyyo.sms.delayed.send-at');
  });
});

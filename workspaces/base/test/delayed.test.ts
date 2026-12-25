import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { type DeveloperError, ServiceUnavailableError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { delayedJobs } from '@leyyo/delayed';
import { smses } from '@leyyo/sms';
import { SMS_RESEND_DELAY_MS, smsSchedule } from '@leyyo/sms/delayed';
import { SmsMemory } from '@leyyo/sms/testing';
import { FakeSms, fakeLibraryError } from './fake.ts';

const HOUR = 3_600_000;
const later = (ms: number): Date => new Date(Date.now() + ms);
let sms: SmsMemory;

beforeEach(async () => {
  delayedJobs.attachMemory();
  sms = SmsMemory.create('main').configure({ from: 'Velo' }).attach();
  await sms.connect();
});

afterEach(() => {
  vi.restoreAllMocks();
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
      smsSchedule.send('nope', { to: '+12025550142', text: 'x' }, { delayMs: 0 }),
    );
    assert.equal((unknown as DeveloperError).code, 'leyyo.sms.not-found');
    const withSendAt = await testTool.rejectionOf(
      smsSchedule.send(
        'main',
        { to: '+12025550142', text: 'x', sendAt: later(HOUR) },
        { delayMs: 0 },
      ),
    );
    assert.equal((withSendAt as DeveloperError).code, 'leyyo.sms.delayed.send-at');
  });

  test('[sms-t303] a send stopped halfway: the rest goes in a job of its own, the uncertain ones park it', async () => {
    const each = FakeSms.create('each').configure({}).attach();
    await each.connect();
    each.native.isEach = true;
    const to = [
      '+12025550101',
      '+12025550102',
      '+12025550103',
      '+12025550104',
      '+12025550105',
      '+12025550106',
    ];
    // The first may have gone (a 500), three went, the last two never started.
    each.native.failFor = new Map([[to[0] ?? '', fakeLibraryError({ status: 500 })]]);
    const scheduled = await smsSchedule.send(
      'each',
      { to, text: 'Your bike is ready' },
      { delayMs: 0 },
    );
    const round = await delayedJobs.runDue(later(1000));
    assert.equal(round.parked, 1);
    const parked = await delayedJobs.find(scheduled.id);
    assert.equal(parked?.lastError?.name, 'SmsUncertainSendError');
    assert.equal(parked.attempt, 1);
    // The rest goes after a while, to those never sent only; nobody gets it twice.
    each.native.failFor = new Map();
    assert.equal((await delayedJobs.runDue(later(1000))).ran, 0);
    const rest = await delayedJobs.runDue(later(SMS_RESEND_DELAY_MS + 1000));
    assert.equal(rest.ran, 1);
    assert.deepEqual(each.native.wires.at(-1)?.to, to.slice(4));
    assert.equal(each.native.wires.length, 2);
  });

  test('[sms-t1116] a halfway send whose rest cannot be written is parked, not sent to everybody again', async () => {
    const each = FakeSms.create('each').configure({}).attach();
    await each.connect();
    each.native.isEach = true;
    const to = ['+12025550101', '+12025550102', '+12025550103', '+12025550104', '+12025550105'];
    each.native.failFor = new Map([[to[4] ?? '', fakeLibraryError({ status: 429 })]]);
    const scheduled = await smsSchedule.send('each', { to, text: 'x' }, { delayMs: 0 });
    vi.spyOn(delayedJobs, 'schedule').mockRejectedValueOnce(new ServiceUnavailableError());
    const round = await delayedJobs.runDue(later(1000));
    assert.equal(round.parked, 1);
    assert.equal((await delayedJobs.find(scheduled.id))?.lastError?.name, 'SmsUncertainSendError');
    const sends = each.native.wires.length;
    await delayedJobs.runDue(later(SMS_RESEND_DELAY_MS * 60));
    assert.equal(each.native.wires.length, sends);
  });

  test('[sms-t304] a send that may have gone is parked at once; one that never went is tried again', async () => {
    const one = FakeSms.create('one').configure({}).attach();
    await one.connect();
    one.native.next = fakeLibraryError({ status: 503 });
    const uncertain = await smsSchedule.send(
      'one',
      { to: '+12025550101', text: 'x' },
      { delayMs: 0 },
    );
    assert.equal((await delayedJobs.runDue(later(1000))).parked, 1);
    assert.equal((await delayedJobs.find(uncertain.id))?.lastError?.name, 'SmsUncertainSendError');
    one.native.next = fakeLibraryError({ code: 'ECONNREFUSED' });
    const refused = await smsSchedule.send(
      'one',
      { to: '+12025550102', text: 'x' },
      { delayMs: 0 },
    );
    assert.equal((await delayedJobs.runDue(later(1000))).failed, 1);
    const record = await delayedJobs.find(refused.id);
    assert.equal(record?.parkedAt, undefined);
    assert.equal(record?.attempt, 1);
  });
});

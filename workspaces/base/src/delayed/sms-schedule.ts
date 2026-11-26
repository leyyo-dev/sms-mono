import { DeveloperError } from '@leyyo/core';
import {
  delayedJobs,
  type DelayedTime,
  type ExistsPolicy,
  type ScheduledJob,
} from '@leyyo/delayed';
import type { RecordTie, SkipWhen } from '@leyyo/delayed-entity';
import type { SmsMessage } from '../message.ts';
import { smses } from '../pool.ts';
import { SmsSendJob } from './sms-send.job.ts';

/** When and how a scheduled SMS goes. */
export type SmsScheduleOptions = DelayedTime & {
  /** One scheduled message per key (a reminder per invoice); see `delayedJobs.schedule`. */
  readonly key?: string;
  readonly onExists?: ExistsPolicy;
  /** Records the message is about, from `recordTies.of(...)` of `@leyyo/delayed-entity`. */
  readonly records?: readonly RecordTie[];
  readonly skipWhen?: SkipWhen;
};

/** Sends SMS at a time through delayed jobs, whatever driver the connection has. */
export interface SmsSchedule {
  /**
   * Schedules the message on the connection of the name: at its time a delayed job sends it
   * through whatever driver the connection has then. Cancel or move it with `delayedJobs`
   * (`cancel(id)`, `reschedule(id, ...)`).
   * @throws {DeveloperError} `leyyo.sms.not-found` for an unknown connection,
   * `leyyo.sms.delayed.send-at` for a message with `sendAt` (the time is `runAt` or `delayMs`), and
   * those of `delayedJobs.schedule`.
   */
  send(connection: string, message: SmsMessage, options: SmsScheduleOptions): Promise<ScheduledJob>;
}

class SmsScheduleImpl implements SmsSchedule {
  async send(
    connection: string,
    message: SmsMessage,
    options: SmsScheduleOptions,
  ): Promise<ScheduledJob> {
    smses.get(connection);
    if (message.sendAt !== undefined) {
      throw new DeveloperError(
        'leyyo.sms.delayed.send-at',
        'A scheduled SMS takes its time from runAt or delayMs, not sendAt',
        {
          connection,
          hint: 'sendAt asks the provider to schedule the message; a scheduled SMS waits in delayed jobs and goes out as a plain send at its time.',
          fix: "smsSchedule.send('main', { to, text }, { runAt: '2026-11-26T09:00:00Z' })",
        },
      );
    }
    const { key, onExists, records, skipWhen, ...when } = options;
    return await delayedJobs.schedule(SmsSendJob, {
      ...when,
      data: {
        connection,
        message,
        ...(records === undefined ? {} : { records }),
        ...(skipWhen === undefined ? {} : { skipWhen }),
      },
      ...(key === undefined ? {} : { key }),
      ...(onExists === undefined ? {} : { onExists }),
    });
  }
}

/** Sends SMS at a time: `smsSchedule.send('main', { to, text }, { runAt })`. */
export const smsSchedule: SmsSchedule = new SmsScheduleImpl();

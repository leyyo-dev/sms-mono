import { Fqn } from '@leyyo/core';
import { BaseDelayedJob, DelayedJob, type DelayedJobContext } from '@leyyo/delayed';
import type { RecordTie, SkipWhen } from '@leyyo/delayed-entity';
import type { SmsMessage } from '../message.ts';
import { smses } from '../pool.ts';

/** The data of a scheduled SMS: the connection by its name, the message and its records. */
export interface SmsSendData {
  /** The name of the connection in `smses`, resolved when the job runs. */
  readonly connection: string;
  /** The message as JSON keeps it, without `sendAt`. */
  readonly message: Omit<SmsMessage, 'sendAt'>;
  /** Records the message is about: it is not sent once they are gone (`@leyyo/delayed-entity`). */
  readonly records?: readonly RecordTie[];
  readonly skipWhen?: SkipWhen;
}

/**
 * Sends a scheduled SMS through the connection of its name, whatever driver is attached to it
 * when the job runs (`smsSchedule.send`). Delivery is at least once: a pod that dies after the
 * send and before the job is removed sends it again.
 */
@Fqn('leyyo.sms.SmsSendJob')
@DelayedJob()
export class SmsSendJob extends BaseDelayedJob<SmsSendData> {
  /** Skips the message when its records are gone; asks `@leyyo/delayed-entity` only when it has some. */
  override async findSkipReason(ctx: DelayedJobContext<SmsSendData>): Promise<string | undefined> {
    const records = ctx.data.records ?? [];
    if (records.length === 0) {
      return undefined;
    }
    const { recordTies } = await import('@leyyo/delayed-entity');
    return recordTies.check({
      records,
      ...(ctx.data.skipWhen === undefined ? {} : { skipWhen: ctx.data.skipWhen }),
    });
  }

  /** Sends the message now; a refused message fails the try (a 4xx parks the job at once). */
  override async run(ctx: DelayedJobContext<SmsSendData>): Promise<void> {
    await smses.get(ctx.data.connection).send(ctx.data.message);
  }
}

import { BaseError, Fqn } from '@leyyo/core';
import { BaseDelayedJob, DelayedJob, delayedJobs, type DelayedJobContext } from '@leyyo/delayed';
import type { RecordTie, SkipWhen } from '@leyyo/delayed-entity';
import type { SmsBase } from '../base.ts';
import type { SmsMessage, SmsRecipientOutcomes } from '../message.ts';
import { smses } from '../pool.ts';
import { SmsUncertainSendError } from './sms-uncertain-send.error.ts';
import { FQN } from '../leyyo/namespace.ts';

/** How long the rest of a scheduled SMS waits after a send that failed halfway: 1 minute. */
export const SMS_RESEND_DELAY_MS = 60_000;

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
 * when the job runs (`smsSchedule.send`). A send that may have gone is never tried again blindly
 * (see `run`); only a pod that dies after the send and before the job is removed sends it again.
 */
@Fqn(FQN)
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

  /**
   * Sends the message now; a refused message fails the try (a 4xx parks the job at once). A send
   * that failed before anything may have gone is tried again as it is. One that failed halfway
   * (`SmsRecipientOutcomes` of its error) is never tried again as it is, which would send twice:
   * its `unsent` recipients go in a job of their own after `SMS_RESEND_DELAY_MS` (keyed by this
   * job, so a try again schedules it once), and when some are `unknown`, or that job cannot be
   * written, the job is parked with `SmsUncertainSendError`.
   * @throws {SmsUncertainSendError} when the message may have gone to some recipients.
   */
  override async run(ctx: DelayedJobContext<SmsSendData>): Promise<void> {
    const { connection, message } = ctx.data;
    const sms = smses.get(connection);
    try {
      await sms.send(message);
    } catch (e) {
      const outcomes =
        e instanceof BaseError
          ? (e.sensitive['recipients'] as SmsRecipientOutcomes | undefined)
          : undefined;
      if (outcomes === undefined || outcomes.accepted.length + outcomes.unknown.length === 0) {
        // Nothing may have gone: a try again sends nothing twice.
        throw e;
      }
      if (outcomes.unsent.length > 0) {
        try {
          await delayedJobs.schedule(SmsSendJob, {
            delayMs: SMS_RESEND_DELAY_MS,
            data: { ...ctx.data, message: { ...message, to: outcomes.unsent } },
            key: `${ctx.jobId}.unsent`,
            onExists: 'keep',
          });
        } catch (storeError) {
          // Tried again as it is, this job would send to the accepted ones once more: it is parked,
          // with who got the message and who did not in its error.
          throw this._uncertain(storeError, sms, outcomes);
        }
      }
      if (outcomes.unknown.length > 0) {
        throw this._uncertain(e, sms, outcomes);
      }
    }
  }

  /** The error that parks the job: some recipients have the message, or may have it. */
  private _uncertain(
    cause: unknown,
    sms: SmsBase,
    outcomes: SmsRecipientOutcomes,
  ): SmsUncertainSendError {
    return SmsUncertainSendError.from(cause, {
      connection: sms.name,
      driver: sms.tech,
      op: 'send',
      recipients: { unknown: outcomes.unknown.length, unsent: outcomes.unsent.length },
      $sensitive: { recipients: outcomes },
    });
  }
}

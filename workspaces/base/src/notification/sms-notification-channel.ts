import { DeveloperError } from '@leyyo/core';
import type { NotificationChannel, NotificationDelivery } from '@leyyo/entity';
import type { SmsMessage, SmsTemplate } from '../message.ts';
import { SMS_DEFAULT_NAME } from '../base.ts';
import { smses } from '../pool.ts';

/** The name of the channel when the options give none: `sms`. */
export const SMS_NOTIFICATION_CHANNEL = 'sms';

/** Which channel it is and which SMS connection sends it. */
export interface SmsNotificationChannelOptions {
  /** Its name, which notifications and recipients choose it by; `sms` by default. */
  readonly name?: string;
  /** The SMS connection in `smses`, by name, resolved on every send; `main` by default. */
  readonly connection?: string;
}

/**
 * What an SMS notification sends, the content of its delivery (`render('sms', recipient)` of the
 * notification): a `text` or a `template` of the provider, never both, and optionally its sender.
 */
export interface SmsNotificationContent {
  /** The text of the SMS. */
  readonly text?: string;
  /** A template of the provider and its values, instead of a text. */
  readonly template?: SmsTemplate;
  /** The sender; the connection's own when missing. */
  readonly from?: string;
}

/**
 * The SMS channel of the entity notifications (`NotificationChannel` of `@leyyo/entity`, an
 * optional peer; entity-970): every delivery goes as one SMS to the recipient's address of the
 * channel (`addresses.sms`, a number in E.164) through the SMS connection of its name, whatever
 * driver is attached to it. Its content is a `text` or a `template` (`SmsNotificationContent`),
 * which the notification renders for the channel.
 *
 * ```ts
 * notifier.use(new SmsNotificationChannel()); // `sms`, through the connection `main`
 * ```
 *
 * A send that fails rejects, so the delivery stays in the outbox and is tried again (parked after
 * its tries, as every delivery). The id of the delivery goes as the message's `reference`, which
 * the drivers that keep one send to the provider; an SMS cannot be taken back, so a delivery that
 * comes twice (the outbox delivers at least once) may go twice.
 */
export class SmsNotificationChannel implements NotificationChannel {
  readonly name: string;
  private readonly _connection: string;

  constructor(options: SmsNotificationChannelOptions = {}) {
    this.name = options.name ?? SMS_NOTIFICATION_CHANNEL;
    this._connection = options.connection ?? SMS_DEFAULT_NAME;
  }

  /**
   * Sends one delivery as an SMS.
   * @throws {DeveloperError} `leyyo.sms.notification.no-address` for a recipient without a number of
   * the channel, `leyyo.sms.notification.no-content` for a content without a text or a template,
   * `leyyo.sms.not-found` for an unknown connection; the errors of `send` of the connection.
   */
  async send(delivery: NotificationDelivery): Promise<void> {
    const to = delivery.address;
    if (to === undefined || to === '') {
      throw new DeveloperError(
        'leyyo.sms.notification.no-address',
        'An SMS notification needs the number of its recipient',
        {
          channel: this.name,
          notification: delivery.notification,
          delivery: delivery.id,
          hint: 'The channel sends to the address of the recipient for its name; the recipient of ctx.notify gave none.',
          fix: `Give the recipient its number: ctx.notify({ id, addresses: { ${this.name}: '+12025550142' } }, notification).`,
        },
      );
    }
    await smses.get(this._connection).send({
      ...this._contentOf(delivery),
      to,
      reference: delivery.id,
    });
  }

  /**
   * The text or template and the sender of a delivery.
   * @throws {DeveloperError} `leyyo.sms.notification.no-content`.
   */
  private _contentOf(delivery: NotificationDelivery): Omit<SmsMessage, 'to'> {
    const { text, template, from } = delivery.content;
    const sender = typeof from === 'string' && from !== '' ? { from } : {};
    if (typeof text === 'string' && text !== '' && template === undefined) {
      return { ...sender, text };
    }
    if (text === undefined && this._isTemplate(template)) {
      return { ...sender, template };
    }
    throw new DeveloperError(
      'leyyo.sms.notification.no-content',
      'An SMS notification needs a text or a template, not both',
      {
        channel: this.name,
        notification: delivery.notification,
        delivery: delivery.id,
        hint: 'The content of an SMS delivery is what the notification renders for the channel: { text } or { template: { id, data } }; toData alone gives other fields.',
        fix: `Override render in the notification: render(channel) { return channel === '${this.name}' ? { text: '...' } : this.toData(); }`,
      },
    );
  }

  /** Whether a value is a template: an `id` and string values in `data`. */
  private _isTemplate(value: unknown): value is SmsTemplate {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const { id, data } = value as Record<string, unknown>;
    if (typeof id !== 'string' || id === '') {
      return false;
    }
    return (
      data === undefined ||
      (typeof data === 'object' &&
        data !== null &&
        Object.values(data).every((v) => typeof v === 'string'))
    );
  }
}

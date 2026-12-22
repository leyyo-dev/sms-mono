import type { SmsReport, SmsReportStatus } from '@leyyo/sms';

/** An event of a delivery of Event Grid, as its JSON gave it. */
type EventGridEvent = Readonly<Record<string, unknown>>;

/** The Event Grid event of a delivery report of ACS. */
const DELIVERY_REPORT = 'Microsoft.Communication.SMSDeliveryReportReceived';

/** The Event Grid event that validates a new subscription of a webhook. */
const SUBSCRIPTION_VALIDATION = 'Microsoft.EventGrid.SubscriptionValidationEvent';

/** `deliveryStatus` of a delivery report: Microsoft documents `Delivered` and `Failed` only. */
const STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  Delivered: 'delivered',
  Failed: 'failed',
};

/** Reads the deliveries of an Event Grid subscription of a Communication Services resource. */
export interface EventGridReader {
  /**
   * The events of a delivery: the array of the Event Grid schema, or the object (or the array of
   * them) of the CloudEvents 1.0 schema; `undefined` for a body that is neither.
   */
  eventsOf(body: string): readonly EventGridEvent[] | undefined;
  /** Whether an event is the validation event of a new subscription. */
  isValidation(event: EventGridEvent): boolean;
  /** `data.validationUrl` of a validation event, when it is an address. */
  validationUrlOf(event: EventGridEvent): URL | undefined;
  /**
   * The report of a `Microsoft.Communication.SMSDeliveryReportReceived` event; `undefined` for
   * another event, or one without a `messageId`.
   */
  reportOf(event: EventGridEvent): SmsReport | undefined;
}

/**
 * @see https://learn.microsoft.com/azure/event-grid/communication-services-telephony-sms-events
 * @see https://learn.microsoft.com/azure/event-grid/cloud-event-schema
 */
class EventGridReaderImpl implements EventGridReader {
  eventsOf(body: string): readonly EventGridEvent[] | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return undefined;
    }
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const events: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return events.map((e) => this._objectOf(e));
  }

  isValidation(event: EventGridEvent): boolean {
    return this._typeOf(event) === SUBSCRIPTION_VALIDATION;
  }

  validationUrlOf(event: EventGridEvent): URL | undefined {
    const url = this._objectOf(event['data'])['validationUrl'];
    return typeof url === 'string' && URL.canParse(url) ? new URL(url) : undefined;
  }

  reportOf(event: EventGridEvent): SmsReport | undefined {
    const data = this._objectOf(event['data']);
    const messageId = data['messageId'];
    if (
      this._typeOf(event) !== DELIVERY_REPORT ||
      typeof messageId !== 'string' ||
      messageId === ''
    ) {
      return undefined;
    }
    const to = this._textOf(data['to']);
    const providerStatus = this._textOf(data['deliveryStatus']) ?? '';
    const status = STATUSES[providerStatus] ?? 'unknown';
    const details = this._textOf(data['deliveryStatusDetails']);
    const at = new Date(this._textOf(data['receivedTimestamp']) ?? '');
    return {
      messageId,
      ...(to === undefined ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
      status,
      providerStatus,
      ...(status === 'delivered' || details === undefined ? {} : { reason: details }),
      ...(Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
    };
  }

  /** The type of an event: `eventType` of the Event Grid schema, `type` of a CloudEvent. */
  private _typeOf(event: EventGridEvent): unknown {
    return event['eventType'] ?? event['type'];
  }

  /** A value as an object; an empty one for anything else. */
  private _objectOf(value: unknown): EventGridEvent {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as EventGridEvent)
      : {};
  }

  /** A text that is not empty. */
  private _textOf(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
  }
}

/** The reader of the Event Grid deliveries of ACS. */
export const eventGridReader: EventGridReader = new EventGridReaderImpl();

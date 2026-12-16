import type { SmsEncoding } from './sms-encoding.ts';
import type { SmsSenderKind } from './sms-sender-kind.ts';
import type { SmsShiftTable } from './sms-shift-table.ts';

/**
 * A message template the provider keeps (Alibaba Cloud's `TemplateCode`, Tencent Cloud's
 * `TemplateId`): its id and the values of its variables. The provider fills the text in.
 */
export interface SmsTemplate {
  /** The id of the template at the provider: `SMS_154950909`, `1234567`. */
  readonly id: string;
  /** The values of the template's variables, by name (`{ code: '4821' }`); none when missing. */
  readonly data?: Readonly<Record<string, string>>;
}

/**
 * A message to send: one or more recipients and either a `text` or a `template`, never both.
 * `from` falls back to the connection's own sender, and without either the provider's default
 * sender is used (a messaging service, a pool, the account's sender id).
 */
export interface SmsMessage {
  /**
   * The sender: an alphanumeric sender id (`Velo`, at most 11 letters, digits, spaces and the
   * `senderChars` of the driver, with a letter), a phone number in E.164 (`+15550100`) or a short
   * code (`12345`, 3 to 8 digits). The connection's `from` when missing.
   */
  readonly from?: string;
  /**
   * The recipients, phone numbers in E.164 (`+905321234567`); spaces, `-`, `.` and parentheses are
   * removed first. A number given twice is sent once.
   */
  readonly to: string | readonly string[];
  /** The text; never empty. Not together with `template`. */
  readonly text?: string;
  /** A template of the provider and its values. Not together with `text`. */
  readonly template?: SmsTemplate;
  /**
   * The caller's own reference of the message (an order id), which the provider keeps and sends
   * back in its delivery reports; drivers without one drop it.
   */
  readonly reference?: string;
  /** When the provider sends the message; now when missing. Must be in the future. */
  readonly sendAt?: Date;
  /**
   * How long the provider and the networks try to deliver the message before they drop it; the
   * provider's default when missing.
   */
  readonly validityMs?: number;
  /** Tags the provider keeps with the message, for its reports; drivers without tags drop them. */
  readonly tags?: readonly string[];
}

/** What the provider answered for one recipient. */
export interface SmsRecipientResult {
  /** The recipient, in E.164. */
  readonly to: string;
  /** Whether the provider took the message for this recipient. */
  readonly isAccepted: boolean;
  /** The id the provider gave the message of this recipient, when it gives one per recipient. */
  readonly messageId?: string;
  /**
   * The parts the provider bills for this recipient, as the provider counts them; else the count
   * of the base (`SmsSegments`) for a text.
   */
  readonly segments?: number;
  /** Why the provider refused this recipient: its own code or text. */
  readonly reason?: string;
}

/**
 * What became of each recipient of a send that failed, in E.164: in `sensitive['recipients']` of
 * the error `send` throws (numbers are personal data, so never in its params or its log line).
 * Send again only to `unsent`; never to `accepted`, and never blindly to `unknown`.
 */
export interface SmsRecipientOutcomes {
  /** The provider took the message for them: sending it again sends it twice. */
  readonly accepted: readonly string[];
  /** The provider refused them (a number that cannot get an SMS, an opt-out): again fails again. */
  readonly refused: readonly string[];
  /**
   * The call for them failed after it may have reached the provider (a timeout, a connection that
   * broke once made, a 5xx): the message may have gone. Their delivery reports say; a send again
   * may send it twice.
   */
  readonly unknown: readonly string[];
  /** Their message never reached the provider (refused at once, or never tried): safe to send. */
  readonly unsent: readonly string[];
}

/** What the provider answered for a sent message. */
export interface SmsSent {
  /**
   * The id of the whole sending, when the provider gives one (a batch, an order); else the id of
   * the first accepted recipient.
   */
  readonly messageId: string;
  /** The result of every recipient, in the order of `to`. */
  readonly results: readonly SmsRecipientResult[];
  /** The recipients the provider took. */
  readonly accepted: readonly string[];
  /** The recipients the provider refused. */
  readonly refused: readonly string[];
}

/** What a driver answers from `deliver`: the results; the base fills in the lists. */
export interface SmsDelivery {
  /** The id of the whole sending, when the provider gives one. */
  readonly batchId?: string;
  /** The result of every recipient. */
  readonly results: readonly SmsRecipientResult[];
}

/** The sender of a message as drivers get it: checked, with its kind. */
export interface WireSender {
  /** The sender as it was given, `+` kept for a phone number. */
  readonly value: string;
  /** What it is: `alphanumeric`, `phone` or `short-code`. */
  readonly kind: SmsSenderKind;
}

/** How the base counts the parts of a text. */
export interface SmsSegments {
  /** The encoding the text needs: `gsm-7` when every character is in its tables, else `ucs-2`. */
  readonly encoding: SmsEncoding;
  /** The parts of the text: 1 up to 160 GSM-7 characters (70 UCS-2), else parts of 153 (67). */
  readonly segments: number;
  /** The length in the units of the encoding: septets for GSM-7, UTF-16 code units for UCS-2. */
  readonly units: number;
  /**
   * The national single shift table the GSM-7 count used, when it was asked for and the default
   * alphabet was not enough; its header makes a part shorter (155 septets, parts of 149).
   */
  readonly shift?: SmsShiftTable;
}

/** How `smsSegmentTool` counts. */
export interface SmsSegmentOptions {
  /**
   * The national shift table the provider sends with: a text the default alphabet can't take is
   * counted as GSM-7 with it before it falls back to UCS-2.
   */
  readonly shift?: SmsShiftTable | undefined;
}

/**
 * A message as every driver gets it from `SmsBase.send`: checked, its sender resolved, every
 * recipient in E.164 and once, its text counted.
 */
export interface WireSms {
  /** The sender: the message's or the connection's; none for the provider's default. */
  readonly from?: WireSender;
  /** The recipients in E.164, once each, in the order given. */
  readonly to: readonly string[];
  /** The text, when the message has one. */
  readonly text?: string;
  /** How the text is encoded and how many parts it takes, when the message has a text. */
  readonly counted?: SmsSegments;
  /** The template, when the message has one. */
  readonly template?: SmsTemplate;
  /** The caller's reference, when given. */
  readonly reference?: string;
  /** When the provider sends it, when given. */
  readonly sendAt?: Date;
  /** How long it may be delivered, when given. */
  readonly validityMs?: number;
  /** The tags. */
  readonly tags: readonly string[];
}

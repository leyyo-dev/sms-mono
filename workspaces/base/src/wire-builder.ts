import { SmsInvalidError } from './sms-invalid.error.ts';
import type { SmsMessage, SmsTemplate, WireSender, WireSms } from './message.ts';
import { smsSegmentTool } from './sms-segment.tool.ts';
import type { SmsShiftTable } from './sms-shift-table.ts';

/**
 * A phone number in E.164: `+`, a country code that does not start with 0, at most 15 digits.
 * @see ITU-T E.164 6.1
 */
const E164 = /^\+[1-9]\d{6,14}$/;

/** What is removed from a number before it is checked: spaces, `-`, `.`, parentheses. */
const SEPARATORS = /[\s\-.()]/g;

/** The signs of a regular expression's character class that are escaped in it. */
const CLASS_SIGNS = /[\\\]^-]/g;

/** A short code: 3 to 8 digits. */
const SHORT_CODE = /^\d{3,8}$/;

/** A line break or another control character, which no tag, reference or template id holds. */
const CONTROL = /\p{Cc}/u;

/** What `build` takes from the connection a message is sent through. */
interface WireConnection {
  /** The connection's name, for the error. */
  readonly name: string;
  /** The driver's technology (`tech` of the base), for the error. */
  readonly driver: string;
  /** The connection's own sender, checked when it opened. */
  readonly from: WireSender | undefined;
  /** The driver's extra characters of a sender id. */
  readonly senderChars: readonly string[];
  /** The national shift table the driver sends with, for the count of the parts. */
  readonly shiftTable: SmsShiftTable | undefined;
}

/** The part of a message `SmsInvalidError` names. */
type WireField =
  'from' | 'to' | 'text' | 'template' | 'reference' | 'send-at' | 'validity' | 'tags';

/**
 * Turns a message into the `WireSms` every driver gets, checking it on the way, so every driver
 * gets the same input and no invalid message reaches a provider.
 * @see ITU-T E.164
 */
class WireBuilder {
  /** The pattern of an alphanumeric sender id per list of extra characters. */
  private readonly _senderPatterns = new Map<string, RegExp>();

  /**
   * The pattern of an alphanumeric sender id: 1 to 11 characters, at least one a letter, each a
   * letter `A-Z` / `a-z`, a digit, a space or one of `chars`, the driver's extra characters.
   */
  senderPattern(chars: readonly string[]): RegExp {
    const key = chars.join('');
    let pattern = this._senderPatterns.get(key);
    if (pattern === undefined) {
      const extra = chars.map((c) => c.replace(CLASS_SIGNS, '\\$&')).join('');
      pattern = new RegExp(`^(?=.*\\p{L})[A-Za-z0-9 ${extra}]{1,11}$`, 'u');
      this._senderPatterns.set(key, pattern);
    }
    return pattern;
  }

  /**
   * The sender of a string, with its kind; `undefined` when it is none of the kinds. `chars` are
   * the characters the driver takes in a sender id beyond letters, digits and spaces.
   */
  sender(given: string, chars: readonly string[] = []): WireSender | undefined {
    const value = given.trim();
    const phone = value.replace(SEPARATORS, '');
    if (E164.test(phone)) {
      return { value: phone, kind: 'phone' };
    }
    if (SHORT_CODE.test(value)) {
      return { value, kind: 'short-code' };
    }
    return this.senderPattern(chars).test(value) ? { value, kind: 'alphanumeric' } : undefined;
  }

  /** A phone number in E.164, its separators removed; `undefined` when it is not one. */
  phone(given: string): string | undefined {
    const phone = given.replace(SEPARATORS, '');
    return E164.test(phone) ? phone : undefined;
  }

  /**
   * The message as drivers get it, its sender the message's or the connection's `from`; the
   * connection's `senderChars` are the extra characters of a sender id, as in `sender`.
   * @throws {SmsInvalidError} for the first part of the message that is wrong.
   */
  build(message: SmsMessage, connection: WireConnection, now = Date.now()): WireSms {
    const { name, driver, from, senderChars, shiftTable } = connection;
    const fail = (field: WireField): never => {
      throw new SmsInvalidError({ connection: name, driver, field });
    };
    const sender =
      message.from === undefined ? from : (this.sender(message.from, senderChars) ?? fail('from'));
    const list = typeof message.to === 'string' ? [message.to] : message.to;
    const to = list.map((n) => this.phone(n) ?? fail('to'));
    if (to.length === 0) {
      return fail('to');
    }
    const { text, template } = this._content(message, fail);
    this._checkExtras(message, now, fail);
    const { reference, sendAt, validityMs } = message;
    return {
      ...(sender === undefined ? {} : { from: sender }),
      to: [...new Set(to)],
      ...(text === undefined
        ? {}
        : { text, counted: smsSegmentTool.of(text, { shift: shiftTable }) }),
      ...(template === undefined ? {} : { template }),
      ...(reference === undefined ? {} : { reference }),
      ...(sendAt === undefined ? {} : { sendAt: new Date(sendAt.getTime()) }),
      ...(validityMs === undefined ? {} : { validityMs }),
      tags: [...(message.tags ?? [])],
    };
  }

  /** The reference, the send time, the validity and the tags. */
  private _checkExtras(message: SmsMessage, now: number, fail: (field: WireField) => never): void {
    const { reference, sendAt, validityMs, tags = [] } = message;
    if (reference !== undefined && (reference.trim() === '' || CONTROL.test(reference))) {
      fail('reference');
    }
    if (sendAt !== undefined && !(sendAt.getTime() > now)) {
      fail('send-at');
    }
    if (validityMs !== undefined && !(Number.isInteger(validityMs) && validityMs > 0)) {
      fail('validity');
    }
    if (tags.some((t) => t.trim() === '' || CONTROL.test(t))) {
      fail('tags');
    }
  }

  /** The text or the template, exactly one of them. */
  private _content(
    message: SmsMessage,
    fail: (field: WireField) => never,
  ): { text?: string; template?: SmsTemplate } {
    const { text, template } = message;
    if (text !== undefined && template !== undefined) {
      return fail('template');
    }
    if (template !== undefined) {
      const id = template.id.trim();
      const data = template.data ?? {};
      if (
        id === '' ||
        CONTROL.test(id) ||
        Object.entries(data).some(([k, v]) => k.trim() === '' || typeof v !== 'string')
      ) {
        return fail('template');
      }
      return { template: { id, ...(template.data === undefined ? {} : { data: { ...data } }) } };
    }
    if (text === undefined || text.trim() === '') {
      return fail('text');
    }
    return { text };
  }
}

/** Builds the `WireSms` of a message; not exported from the package. */
export const wireBuilder = new WireBuilder();

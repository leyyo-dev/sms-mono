import type { SmsSegments } from './message.ts';

/**
 * The GSM 7-bit default alphabet, one septet each (without the escape `\x1B`, which starts a
 * character of the extension table).
 */
const BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
    '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
);

/** The extension table of the default alphabet: two septets each (the escape and the character). */
const EXTENSION = new Set('\f^{}\\[~]|€');

/** The septets of one GSM-7 message, and of one part of a longer one (its header takes 7). */
const GSM_SINGLE = 160;
const GSM_PART = 153;

/** The UTF-16 code units of one UCS-2 message, and of one part of a longer one. */
const UCS_SINGLE = 70;
const UCS_PART = 67;

/** Counts the parts an SMS text takes. */
export interface SmsSegmentTool {
  /**
   * The encoding a text needs and the parts it takes: GSM-7 when every character is in the
   * default alphabet or its extension table (an extension character takes two septets), else
   * UCS-2. A part never splits an extension character or a surrogate pair. National language
   * shift tables (Turkish, Spanish, Portuguese, the Indian languages) are not used: a text with
   * `ş` is UCS-2 here, though a provider that uses the Turkish table may bill it as GSM-7.
   * @see 3GPP TS 23.038 6.2.1
   * @see 3GPP TS 23.040 9.2.3.24.1
   */
  of(text: string): SmsSegments;
}

class SmsSegmentToolImpl implements SmsSegmentTool {
  of(text: string): SmsSegments {
    const septets = this._septets(text);
    if (septets !== undefined) {
      const units = septets.reduce((sum, s) => sum + s, 0);
      return { encoding: 'gsm-7', units, segments: this._parts(septets, GSM_SINGLE, GSM_PART) };
    }
    // UTF-16 code units: a character outside the BMP is a surrogate pair, two units.
    const pairs = Array.from(text, (c) => c.length);
    const units = pairs.reduce((sum, s) => sum + s, 0);
    return { encoding: 'ucs-2', units, segments: this._parts(pairs, UCS_SINGLE, UCS_PART) };
  }

  /** The septets of each character; `undefined` when one is not in the GSM-7 tables. */
  private _septets(text: string): number[] | undefined {
    const septets: number[] = [];
    for (const c of text) {
      if (BASIC.has(c)) {
        septets.push(1);
      } else if (EXTENSION.has(c)) {
        septets.push(2);
      } else {
        return undefined;
      }
    }
    return septets;
  }

  /** The parts of characters of these sizes: one up to `single`, else parts of `part` each. */
  private _parts(sizes: readonly number[], single: number, part: number): number {
    const total = sizes.reduce((sum, s) => sum + s, 0);
    if (total <= single) {
      return 1;
    }
    let parts = 1;
    let used = 0;
    for (const size of sizes) {
      if (used + size > part) {
        parts++;
        used = 0;
      }
      used += size;
    }
    return parts;
  }
}

/** Counts the parts of SMS texts: `smsSegmentTool.of('Your code is 4821')`. */
export const smsSegmentTool: SmsSegmentTool = new SmsSegmentToolImpl();

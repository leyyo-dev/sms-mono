import type { SmsSegmentOptions, SmsSegments } from './message.ts';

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

/**
 * The Turkish single shift table: two septets each (the escape and the character); it keeps the
 * characters of the default extension table.
 * @see 3GPP TS 23.038 A.2.1
 */
const TURKISH_SINGLE = new Set('\f^{}\\[~]|€ĞİŞçğış');

/**
 * The septets of one GSM-7 message, and of one part of a longer one, by the header the part
 * carries: none or the concatenation (6 octets, 7 septets), and 3 octets more for the single shift
 * table (rounded up to whole septets).
 * @see 3GPP TS 23.040 9.2.3.24
 */
const GSM_SINGLE = 160;
const GSM_PART = 153;
const SHIFTED_SINGLE = 155;
const SHIFTED_PART = 149;

/** The UTF-16 code units of one UCS-2 message, and of one part of a longer one. */
const UCS_SINGLE = 70;
const UCS_PART = 67;

/** Counts the parts an SMS text takes. */
export interface SmsSegmentTool {
  /**
   * The encoding a text needs and the parts it takes: GSM-7 when every character is in the
   * default alphabet or its extension table (an extension character takes two septets), else
   * UCS-2. A part never splits an extension character or a surrogate pair. With `shift: 'turkish'`
   * (a provider that sends Turkish texts with the national shift tables) a text the default
   * alphabet can't take is counted with the Turkish single shift table (`ç ğ ı ş Ğ İ Ş` two septets
   * each; 155 septets, parts of 149) before it is UCS-2; the locking shift table is not counted,
   * since it takes no character the single one doesn't. Without it,
   * a text with `ş` is UCS-2.
   * @see 3GPP TS 23.038 6.2.1
   * @see 3GPP TS 23.040 9.2.3.24.1
   */
  of(text: string, options?: SmsSegmentOptions): SmsSegments;
}

class SmsSegmentToolImpl implements SmsSegmentTool {
  of(text: string, options?: SmsSegmentOptions): SmsSegments {
    const septets = this._septets(text, BASIC, EXTENSION);
    if (septets !== undefined) {
      return this._gsm(septets, GSM_SINGLE, GSM_PART);
    }
    if (options?.shift === 'turkish') {
      const turkish = this._turkish(text);
      if (turkish !== undefined) {
        return turkish;
      }
    }
    // UTF-16 code units: a character outside the BMP is a surrogate pair, two units.
    const pairs = Array.from(text, (c) => c.length);
    const units = pairs.reduce((sum, s) => sum + s, 0);
    return { encoding: 'ucs-2', units, segments: this._parts(pairs, UCS_SINGLE, UCS_PART) };
  }

  /** The Turkish count: the default alphabet and the Turkish single shift table. */
  private _turkish(text: string): SmsSegments | undefined {
    const septets = this._septets(text, BASIC, TURKISH_SINGLE);
    return septets === undefined
      ? undefined
      : { ...this._gsm(septets, SHIFTED_SINGLE, SHIFTED_PART), shift: 'turkish' };
  }

  /** A GSM-7 count of characters of these septets, with the part sizes of its header. */
  private _gsm(septets: readonly number[], single: number, part: number): SmsSegments {
    const units = septets.reduce((sum, s) => sum + s, 0);
    return { encoding: 'gsm-7', units, segments: this._parts(septets, single, part) };
  }

  /**
   * The septets of each character in an alphabet and its extension (two septets each);
   * `undefined` when one is in neither.
   */
  private _septets(
    text: string,
    basic: ReadonlySet<string>,
    extension: ReadonlySet<string>,
  ): number[] | undefined {
    const septets: number[] = [];
    for (const c of text) {
      if (basic.has(c)) {
        septets.push(1);
      } else if (extension.has(c)) {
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

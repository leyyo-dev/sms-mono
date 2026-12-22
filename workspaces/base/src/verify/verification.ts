import type { SmsVerifyChannel } from './sms-verify-channel.ts';
import type { SmsVerifyStatus } from './sms-verify-status.ts';

/** What `sendCode` takes: whom to verify, and how the code reaches them. */
export interface SmsVerifyRequest {
  /**
   * The owner of the code: a phone number in E.164 for `sms` and `voice` (spaces, `-`, `.` and
   * parentheses are removed), an e-mail address for `email`.
   */
  readonly to: string;
  /** How the code is sent; `sms` when missing. */
  readonly channel?: SmsVerifyChannel | undefined;
  /**
   * The language of the message or the call, a BCP 47 tag (`tr`, `en-GB`), for a provider that
   * writes the message itself; the provider's default when missing.
   */
  readonly locale?: string | undefined;
}

/** A request as drivers get it from `sendCode`: checked, the number in E.164. */
export interface WireVerify {
  /** The number in E.164, or the e-mail address. */
  readonly to: string;
  /** The channel, one the driver lists in `channels`. */
  readonly channel: SmsVerifyChannel;
  /** The language, when given. */
  readonly locale?: string;
}

/** What a driver answers from `start`: the provider's id of the verification. */
export interface SmsVerifyStarted {
  /** The provider's id: what `checkCode` takes. */
  readonly verificationId: string;
}

/** The answer of `sendCode`: the verification the provider started. */
export interface SmsVerifySent {
  /** The provider's id of the verification; give it to `checkCode` with the code. */
  readonly verificationId: string;
  /** The owner of the code, as it was sent to the provider. */
  readonly to: string;
  /** The channel the code went through. */
  readonly channel: SmsVerifyChannel;
  /** Always `pending`: the code is on its way. */
  readonly status: SmsVerifyStatus;
}

/** What `checkCode` takes: the verification and the code its owner typed. */
export interface SmsVerifyCheck {
  /** `verificationId` of the answer of `sendCode`. */
  readonly verificationId: string;
  /** The code as the user typed it; spaces around it are removed. */
  readonly code: string;
}

/** The answer of `checkCode`. A wrong code is an answer, never an error. */
export interface SmsVerifyChecked {
  /** The verification that was checked. */
  readonly verificationId: string;
  /**
   * Where it stands now: `approved` for the right code; `pending` for a wrong one that may be
   * tried again; `expired` or `failed` when it is over.
   */
  readonly status: SmsVerifyStatus;
  /** Whether the code was right: `status` is `approved`. */
  readonly isApproved: boolean;
}

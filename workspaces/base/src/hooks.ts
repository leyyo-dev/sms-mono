import { HookSet, type SourceHook } from '@leyyo/core';

/**
 * The hook of the SMS connections (`docs/hooks.md` of leyyo/common-mono): `opened` when a
 * connection opens, `closed` when it closes. Attached with `smses.hook(...)`.
 */
export type SmsHook = SourceHook;

/** The hooks attached with `smses.hook(...)`; the base sends them its events. */
export const smsHooks = new HookSet<SmsHook>('sms', '@leyyo/sms');

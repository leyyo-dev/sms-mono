import { HookSet, type SourceHook } from '@leyyo/core';

/**
 * The hook of the verification connections (`docs/hooks.md` of leyyo/common-mono): `opened` when
 * a connection opens, `closed` when it closes. Attached with `smsVerifies.hook(...)`.
 */
export type SmsVerifyHook = SourceHook;

/** The hooks attached with `smsVerifies.hook(...)`; the base sends them its events. */
export const smsVerifyHooks = new HookSet<SmsVerifyHook>('smsverify', '@leyyo/sms');

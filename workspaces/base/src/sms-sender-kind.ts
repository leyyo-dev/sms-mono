// leyyo-define:literal
const ITEMS = ['alphanumeric', 'phone', 'short-code'] as const;
/**
 * What the sender of an SMS is: an `alphanumeric` sender id (`Velo`), a `phone` number in E.164,
 * or a `short-code` (3 to 8 digits).
 */
export type SmsSenderKind = (typeof ITEMS)[number];
/** The kinds of the sender of an SMS. */
export const SmsSenderKindItems: readonly [SmsSenderKind, ...SmsSenderKind[]] = ITEMS;

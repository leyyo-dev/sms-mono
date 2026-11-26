// leyyo-define:literal
const ITEMS = ['queued', 'sent', 'delivered', 'failed', 'expired', 'rejected', 'unknown'] as const;
/**
 * Where a message stands in a delivery report: `queued` at the provider, `sent` to the operator,
 * `delivered` to the handset, `failed` (not delivered), `expired` (its validity ended before
 * delivery), `rejected` (refused by the provider or the operator), `unknown` (no receipt that
 * tells).
 */
export type SmsReportStatus = (typeof ITEMS)[number];
/** The statuses of a delivery report. */
export const SmsReportStatusItems: readonly [SmsReportStatus, ...SmsReportStatus[]] = ITEMS;

import type { SmsReport, SmsReportStatus } from '@leyyo/sms';

/** The statuses of Sinch's recipient delivery reports. */
const SINCH_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  Queued: 'queued',
  Dispatched: 'sent',
  Aborted: 'failed',
  Cancelled: 'failed',
  Failed: 'failed',
  Deleted: 'failed',
  Delivered: 'delivered',
  Expired: 'expired',
  Rejected: 'rejected',
  Unknown: 'unknown',
};

/** Reads the delivery reports of the batches of Sinch's SMS REST API. */
export interface SinchBatchReport {
  /**
   * The report of a recipient delivery report (`recipient_delivery_report_sms`), by its batch;
   * none for a batch report or another body.
   */
  reportsOf(body: Readonly<Record<string, unknown>>): readonly SmsReport[];
}

/**
 * @see https://developers.sinch.com/docs/sms/api-reference/sms/delivery-reports/deliveryreport.md
 */
class SinchBatchReportImpl implements SinchBatchReport {
  reportsOf(body: Readonly<Record<string, unknown>>): readonly SmsReport[] {
    const batchId = body['batch_id'];
    const providerStatus = typeof body['status'] === 'string' ? body['status'] : '';
    if (body['type'] !== 'recipient_delivery_report_sms' || typeof batchId !== 'string') {
      return [];
    }
    const to = body['recipient'];
    const code = body['code'];
    const at = body['operator_status_at'] ?? body['at'];
    const when = typeof at === 'string' ? new Date(at) : undefined;
    return [
      {
        messageId: batchId,
        ...(typeof to === 'string' && to !== '' ? { to: to.startsWith('+') ? to : `+${to}` } : {}),
        status: SINCH_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
        ...(providerStatus !== 'Delivered' && (typeof code === 'number' || typeof code === 'string')
          ? { reason: String(code) }
          : {}),
        ...(when === undefined || Number.isNaN(when.getTime()) ? {} : { at: when.toISOString() }),
      },
    ];
  }
}

/** Reads the delivery reports of the batches of Sinch's SMS REST API. */
export const sinchBatchReport: SinchBatchReport = new SinchBatchReportImpl();

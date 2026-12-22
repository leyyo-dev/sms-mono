import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsBird } from '@leyyo/sms-bird';
import { eventOf, KEYS } from './bird-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The `data` of an outbound SMS event. */
const DATA = {
  sms_id: 'sms_01krdgeqcxet5s7t44vh8rt9mg',
  workspace_id: 'ws_01krdgeqcxet5s7t44vh8rt9mg',
  to: '+447700900123',
  from: 'Velo',
  content_type: 'sms',
  segments: { count: 1, encoding: 'GSM_7BIT', characters: 30 },
  reference: 'R-1001',
  tags: null,
  metadata: null,
  cost: null,
};

/** The error of a failure event. */
const ERROR = {
  code: 'unreachable',
  description: 'fake',
  carrier_error_code: '27',
  occurred_at: '2026-12-19T10:00:04Z',
  permanent: false,
};

describe('delivery reports', () => {
  test('[sms-t1044] a signed lifecycle event is one report by its type, with the code of its error; another event gives none', async () => {
    const sms = SmsBird.configure(KEYS).attach();
    const read = async (
      type: string,
      data: Record<string, unknown> = DATA,
      secret = KEYS.webhookSecret,
    ): Promise<unknown[]> =>
      (await sms.report(eventOf(type, data, secret))).map((r) => [
        r.messageId,
        r.to ?? null,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]);
    const id = DATA.sms_id;
    const at = '2026-12-19T10:00:05.000Z';
    const to = '+447700900123';
    assert.deepEqual(await read('sms.accepted'), [[id, to, 'queued', 'sms.accepted', null, at]]);
    assert.deepEqual(await read('sms.sent'), [[id, to, 'sent', 'sms.sent', null, at]]);
    assert.deepEqual(await read('sms.delivered'), [
      [id, to, 'delivered', 'sms.delivered', null, at],
    ]);
    const failed = { ...DATA, error: ERROR };
    assert.deepEqual(await read('sms.undelivered', failed), [
      [id, to, 'failed', 'sms.undelivered', 'unreachable', at],
    ]);
    assert.deepEqual(await read('sms.failed', failed), [
      [id, to, 'failed', 'sms.failed', 'unreachable', at],
    ]);
    assert.deepEqual(await read('sms.rejected', failed), [
      [id, to, 'rejected', 'sms.rejected', 'unreachable', at],
    ]);
    assert.deepEqual(await read('sms.expired', failed), [
      [id, to, 'expired', 'sms.expired', 'unreachable', at],
    ]);
    // An event posted to a callback URL is signed with the callback secret of the workspace.
    assert.deepEqual(await read('sms.delivered', DATA, KEYS.callbackSecret), [
      [id, to, 'delivered', 'sms.delivered', null, at],
    ]);
    assert.deepEqual(await read('sms.received'), []);
    assert.deepEqual(await read('sms_suppression.created', { suppression_id: 'ssu_1' }), []);
    assert.deepEqual(await read('sms.delivered', { ...DATA, sms_id: null }), []);
    // The test event of an endpoint: `{ type, test: true }` without data.
    const test = eventOf('sms.delivered', {});
    assert.deepEqual(await sms.report(test), []);
  });

  test('[sms-t1045] a wrong, missing, stale or rotated signature; a body that is no JSON; no secret', async () => {
    const sms = SmsBird.configure(KEYS).attach();
    const other = `whsec_${Buffer.from('another-secret-00000000000000003').toString('base64')}`;
    const wrong = await testTool.rejectionOf(sms.report(eventOf('sms.delivered', DATA, other)));
    assert.ok(wrong instanceof SmsReportSignatureError);
    const signed = eventOf('sms.delivered', DATA);
    const none = await testTool.rejectionOf(sms.report({ ...signed, headers: {} }));
    assert.ok(none instanceof SmsReportSignatureError);
    const changed = await testTool.rejectionOf(sms.report({ ...signed, body: `${signed.body} ` }));
    assert.ok(changed instanceof SmsReportSignatureError);
    const old = Math.floor(Date.now() / 1000) - 301;
    const stale = await testTool.rejectionOf(
      sms.report(eventOf('sms.delivered', DATA, KEYS.webhookSecret, old)),
    );
    assert.ok(stale instanceof SmsReportSignatureError);
    // During a rotation the header holds a signature per secret; any may match.
    const foreign = eventOf('sms.delivered', DATA, other);
    const both = `${foreign.headers['webhook-signature'] ?? ''} ${signed.headers['webhook-signature'] ?? ''}`;
    const rotated = await sms.report({
      ...signed,
      headers: { ...signed.headers, 'webhook-signature': both },
    });
    assert.equal(rotated.length, 1);

    const noSecret = SmsBird.named('no-secret').configure({ apiKey: KEYS.apiKey }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(noSecret.report(signed)),
      'leyyo.sms.bird.no-webhook-secret',
    );
  });
});

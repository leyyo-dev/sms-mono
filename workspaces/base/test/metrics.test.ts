import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, testResets } from '@leyyo/core';
import { testTool, type RecordingInfra } from '@leyyo/core/testing';
import { SmsQuotaError, smsMetrics, smses } from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';

afterEach(async () => {
  smsMetrics.$testReset();
  smses.$testReset();
  config.$testReset();
  // Unplugs the recorder of the core contracts (healthChecks, metricFactory, drainNeeds).
  await testResets.$testRun();
});

/**
 * The measurements of the recorder as lines of the Prometheus text format, `name{labels} value`;
 * a histogram counts its observations as `name_count`.
 */
function render(infra: RecordingInfra): string {
  const values = new Map<string, number>();
  for (const metric of infra.metrics.values()) {
    const name = metric.kind === 'histogram' ? `${metric.spec.name}_count` : metric.spec.name;
    for (const call of metric.calls) {
      const text = Object.entries(call.labels)
        .map(([k, v]) => `${k}="${v}"`)
        .join(',');
      const key = `${name}{${text}}`;
      values.set(key, (values.get(key) ?? 0) + (call.op === 'observe' ? 1 : call.value));
    }
  }
  return [...values].map(([key, value]) => `${key} ${String(value)}`).join('\n');
}

describe('[11.1] metrics', () => {
  test('[11.1.1] sends are counted by outcome and timed, labelled by connection only', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
    await sms.connect();
    const message = { to: '+12025550142', text: 'secret text', tags: ['secret-tag'] };
    await sms.send(message);
    await sms.send({ ...message, text: 'x'.repeat(161) });
    await assert.rejects(sms.send({ ...message, to: [] }));
    sms.failNext(new SmsQuotaError({ connection: 'main', op: 'send' }));
    await assert.rejects(sms.send(message));
    sms.failNext(new Error('boom'));
    await assert.rejects(sms.send(message));
    sms.refuseNumbers(['+15145550142']);
    await sms.send({ ...message, to: ['+12025550142', '+15145550142'] });
    const text = render(infra);
    for (const [outcome, count] of [
      ['ok', 2],
      ['partial', 1],
      ['invalid', 1],
      ['quota', 1],
      ['error', 1],
    ] as const) {
      assert.ok(
        text.includes(`sms_sent_total{connection="main",outcome="${outcome}"} ${String(count)}`),
        text,
      );
    }
    assert.ok(text.includes('sms_send_duration_seconds_count{connection="main",outcome="ok"} 2'));
    // 1 + 2 parts, then 1 for the accepted recipient of the partial send.
    assert.ok(text.includes('sms_segments_total{connection="main"} 4'), text);
    // Never a number, a text or a tag (inf.4.3).
    assert.ok(!text.includes('secret') && !text.includes('+1'));
    await sms.close();
  });
});

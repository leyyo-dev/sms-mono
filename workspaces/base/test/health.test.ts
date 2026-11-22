import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, ServiceUnavailableError, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsHost,
  SmsInvalidError,
  SmsQuotaError,
  SmsUnavailableError,
  smses,
} from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';

afterEach(async () => {
  connections.$testReset();
  smses.$testReset();
  config.$testReset();
  // Unplugs the recorder of the core contracts (healthChecks, metricFactory, drainNeeds).
  await testResets.$testRun();
});

const MESSAGE = { to: '+12025550142', text: 'Hi' };

/** An optional memory connection opened by a host. */
async function opened(): Promise<{ sms: SmsMemory; host: SmsHost }> {
  config.load({ sources: [testTool.source()] });
  const sms = SmsMemory.create('alerts').configure({ from: 'Velo' }).optional().attach();
  const host = new SmsHost();
  await host.connect();
  return { sms, host };
}

describe('health checks', () => {
  test('[sms-t96] every connection gets a non-critical check in healthChecks of the core', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    SmsMemory.create().configure({}).attach();
    const host = new SmsHost();
    await host.connect();
    const check = infra.checks.get('sms-main');
    assert.ok(check !== undefined);
    assert.equal(check.critical, false);
    await check.check(new AbortController().signal);
    await host.close();
  });

  test('[sms-t97] a refused credential, a quota or an invalid message leaves the connection up', async () => {
    const { sms, host } = await opened();
    sms.failNext(new SmsAuthenticationError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(sms.send(MESSAGE), SmsAuthenticationError);
    sms.failNext(new SmsQuotaError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(sms.send(MESSAGE), SmsQuotaError);
    await assert.rejects(sms.send({ ...MESSAGE, to: [] }), SmsInvalidError);
    assert.equal(connections.find('sms', 'alerts')?.isUp, true);
    await host.close();
  });

  test('[sms-t98] an unavailable provider marks it down; one of another service does not', async () => {
    const { sms, host } = await opened();
    const foreign = new ServiceUnavailableError();
    sms.failNext(foreign);
    assert.equal(await testTool.rejectionOf(sms.send(MESSAGE)), foreign);
    assert.equal(connections.find('sms', 'alerts')?.isUp, true);
    sms.failNext(new SmsUnavailableError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(sms.send(MESSAGE), SmsUnavailableError);
    assert.equal(connections.find('sms', 'alerts')?.isUp, false);
    // Down: the next send fails at once, without reaching the driver.
    await assert.rejects(sms.send(MESSAGE), SmsUnavailableError);
    assert.equal(sms.sent.length, 0);
    await host.close();
  });
});

import { afterAll, beforeAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, Input, Output, provider, testResets, type HandlerContext } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { HttpApi, Post, Status } from '@leyyo/common-http';
import type { SmsReport } from '@leyyo/sms';
import { SMS_REPORTS, SmsReports } from '@leyyo/sms-http';
import { SmsVonage } from '@leyyo/sms-vonage';
import { Controller, httpServer } from '@leyyo/server';
import { NodeHttpProvider } from '@leyyo/server-node';

/** The reports each call of the handler got. */
const seen: (readonly SmsReport[])[] = [];

@HttpApi('/sms')
class ReportApi {
  @Post('/vonage/reports')
  @SmsReports('vonage')
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  vonage(_input: unknown, ctx?: HandlerContext): Promise<void> {
    seen.push(ctx?.get(SMS_REPORTS) ?? []);
    return Promise.resolve();
  }
}

@Controller()
class ReportController extends ReportApi {}

let base = '';

const DLR = JSON.stringify({
  messageId: 'v-1',
  msisdn: '905550000001',
  status: 'delivered',
  'err-code': '0',
});

/** Posts a receipt to the route, with the secret of the address. */
const post = (secret: string): Promise<Response> =>
  fetch(`${base}/sms/vonage/reports?secret=${secret}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: DLR,
  });

beforeAll(async () => {
  config.load({ sources: [testTool.source({})] });
  SmsVonage.named('vonage')
    .configure({ apiKey: 'k', apiSecret: 's', reportSecret: 'k3y' })
    .attach();
  const server = NodeHttpProvider.create().http({ port: 0, host: '127.0.0.1' }).attach();
  httpServer.mount({ controllers: [ReportController] });
  const address = await server.listen();
  base = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  await httpServer.close();
  httpServer.$testReset();
  provider.$testClear('http-server');
  await testResets.$testRun();
  config.$testReset();
});

describe('@SmsReports', () => {
  test('[sms-t285] a verified report reaches the handler; a wrong secret is refused before it', async () => {
    assert.equal((await post('k3y')).status, 204);
    assert.equal(seen.at(-1)?.[0]?.status, 'delivered');
    const count = seen.length;
    assert.equal((await post('other')).status, 401);
    assert.equal(seen.length, count);
  });
});

import { afterAll, beforeAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  config,
  defineCheck,
  ForbiddenError,
  Input,
  Output,
  pipeline,
  provider,
  registry,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Post, Status } from '@leyyo/common-http';
import { SmsReports } from '@leyyo/sms-http';
import { SmsVonage } from '@leyyo/sms-vonage';
import { Controller, httpServer, MemoryHttpProvider, type HttpReply } from '@leyyo/server';

/**
 * A rule that asks for a caller and finds none, as `@Authenticate` of `@leyyo/security` on a call
 * without a credential: tagged `security` only. 403, so it is told apart from the 401 of a
 * signature.
 */
const signedInDef = defineCheck({
  fqn: 'sms-test.opener.SignedIn',
  contexts: ['http'],
  tags: ['security'],
  failure: ForbiddenError,
  defaultCallback: () => false,
});
const SignedIn = signedInDef.factory(() => signedInDef.decorate(undefined));

/** A decorator tagged `opens-security`, as `@Public` of `@leyyo/security` is. */
const openDef = registry.define({
  fqn: 'sms-test.opener.Open',
  targets: ['class', 'method'],
  tags: ['security', 'opens-security'],
});
const Open = openDef.factory(() => openDef.decorate());

/** The routes whose handlers ran, in order. */
const seen: string[] = [];

/** The rule on the controller: every route of it takes the provider's reports only. */
@Controller({ path: '/provider-reports' })
@SmsReports('vonage')
@SignedIn()
class ProviderReportController {
  @Post('/opened')
  @Open()
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  opened(): void {
    seen.push('opened');
  }

  @Post('/closed')
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  closed(): void {
    seen.push('closed');
  }
}

/** The rule on the route, the opener beside it. */
@Controller({ path: '/route-reports' })
class RouteReportController {
  @Post('/opened')
  @Open()
  @SmsReports('vonage')
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  opened(): void {
    seen.push('route-opened');
  }

  @Post('/closed')
  @SmsReports('vonage')
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  closed(): void {
    seen.push('route-closed');
  }
}

let server: MemoryHttpProvider;

const DLR = JSON.stringify({
  messageId: 'v-1',
  msisdn: '905550000001',
  status: 'delivered',
  'err-code': '0',
});

/** Posts a receipt to a route, with the secret of the address or without one. */
const post = (path: string, secret?: string): Promise<HttpReply> =>
  server.inject({
    method: 'POST',
    path: secret === undefined ? path : `${path}?secret=${secret}`,
    headers: { 'content-type': 'application/json' },
    rawBody: Buffer.from(DLR),
  });

beforeAll(() => {
  config.load({ sources: [testTool.source({})] });
  SmsVonage.named('vonage')
    .configure({ apiKey: 'k', apiSecret: 's', reportSecret: 'k3y' })
    .attach();
  // Every route of the application asks for a caller.
  pipeline.use(signedInDef);
  server = MemoryHttpProvider.create().attach();
  httpServer.mount({ controllers: [ProviderReportController, RouteReportController] });
});

afterAll(async () => {
  httpServer.$testReset();
  provider.$testClear('http-server');
  await testResets.$testRun();
  config.$testReset();
});

describe('@SmsReports under an opener (@Public of @leyyo/security)', () => {
  test("[sms-t1111] @SmsReports on the controller stays under a method's @Public(): a report without the secret or with a wrong one is 401 and never reaches the handler, a verified one passes without a user; a route without @Public() is asked for a user", async () => {
    testMatch.like(await post('/provider-reports/opened'), {
      status: 401,
      body: { name: 'leyyo.sms.SmsReportSignatureError' },
    });
    testMatch.like(await post('/provider-reports/opened', 'other'), {
      status: 401,
      body: { name: 'leyyo.sms.SmsReportSignatureError' },
    });
    assert.deepEqual(seen, []);
    // The caller rules of the application and of the class are gone, the signature check is not.
    testMatch.like(await post('/provider-reports/opened', 'k3y'), { status: 204 });
    assert.deepEqual(seen, ['opened']);
    // The control: without `@Public()` a verified report is asked for a user.
    testMatch.like(await post('/provider-reports/closed', 'k3y'), {
      status: 403,
      body: { name: 'leyyo.core.ForbiddenError' },
    });
    assert.deepEqual(seen, ['opened']);
  });

  test('[sms-t1112] @Public() beside @SmsReports on the route drops the caller rule of the application and never the signature check; without it the route asks for a user too', async () => {
    seen.length = 0;
    testMatch.like(await post('/route-reports/opened', 'other'), {
      status: 401,
      body: { name: 'leyyo.sms.SmsReportSignatureError' },
    });
    testMatch.like(await post('/route-reports/opened', 'k3y'), { status: 204 });
    testMatch.like(await post('/route-reports/closed', 'k3y'), {
      status: 403,
      body: { name: 'leyyo.core.ForbiddenError' },
    });
    assert.deepEqual(seen, ['route-opened']);
  });
});

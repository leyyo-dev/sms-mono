import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider, type HookSet } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsHook, type SmsSettings } from '@leyyo/sms';
import { SmsAcs, SmsAcsConfig, SmsAcsSetup, type SmsAcsOptions } from '@leyyo/sms-acs';
import { attachFetch, useFakeApi } from './fake-api.ts';

// Stands in for the resource provider of Event Grid: the `GET` of a `validationUrl`.
const api = useFakeApi(() => ({ status: 200, body: 'validated' }));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/**
 * The driver with the fake as its Event Grid host and no waits between the `GET`s; the host check
 * of the driver itself is asked through `isAllowed`.
 */
class LocalAcs extends SmsAcs {
  /** The connection made last. */
  static last: LocalAcs | undefined;

  static override create(name?: string): SmsAcsSetup {
    return new SmsAcsSetup(
      name,
      (settings, n, _library, hooks) => new LocalAcs(n, settings, hooks),
      SmsAcsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAcsOptions, SmsAcsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super(name, settings, hooks);
    this.validationDelaysMs = [0, 0];
    LocalAcs.last = this;
  }

  protected override isValidationUrl(url: URL): boolean {
    return url.origin === api.url() || super.isValidationUrl(url);
  }

  /** What the driver's own check says of an address. */
  isAllowed(url: string): boolean {
    return super.isValidationUrl(new URL(url));
  }
}

const OPTIONS: SmsAcsOptions = {
  connectionString: 'endpoint=https://velo.communication.azure.com/;accesskey=dmVsbw==',
  from: '+12025550100',
  reportSecret: 'k',
};

/** An event of the Event Grid schema. */
function eventOf(eventType: string, data: object): object {
  return {
    id: '8813a09b-0cbf-4304-9b03-1546683bb910',
    topic:
      '/subscriptions/s/resourceGroups/g/providers/microsoft.communication/communicationservices/velo',
    subject: '/phonenumber/12025550100',
    data,
    eventType,
    dataVersion: '1.0',
    metadataVersion: '1',
    eventTime: '2026-12-19T10:00:00Z',
  };
}

/** The validation event of a new subscription, as Event Grid posts it. */
function validationOf(validationUrl?: string): string {
  return JSON.stringify([
    eventOf('Microsoft.EventGrid.SubscriptionValidationEvent', {
      validationCode: '512d38b6-c7b8-40c8-89fe-f46f9e9622b6',
      ...(validationUrl === undefined ? {} : { validationUrl }),
    }),
  ]);
}

const REPORT = 'Microsoft.Communication.SMSDeliveryReportReceived';

describe('delivery reports', () => {
  test('[sms-t987] the delivery reports of an Event Grid delivery, in both schemas; a wrong secret is refused', async () => {
    const sms = SmsAcs.configure(OPTIONS).attach();
    const body = JSON.stringify([
      eventOf(REPORT, {
        messageId: 'a-1',
        from: '12025550100',
        to: '+12025550101',
        deliveryStatus: 'Delivered',
        deliveryStatusDetails: 'No error.',
        receivedTimestamp: '2026-12-19T10:00:20.2855749Z',
        deliveryAttempts: [
          { timestamp: '2026-12-19T10:00:14Z', segmentsSucceeded: 1, segmentsFailed: 0 },
        ],
        Tag: 'order-1',
      }),
      eventOf(REPORT, {
        messageId: 'a-2',
        from: '12025550100',
        to: '12025550102',
        deliveryStatus: 'Failed',
        deliveryStatusDetails: 'Destination unreachable.',
      }),
      // An incoming message is no delivery report.
      eventOf('Microsoft.Communication.SMSReceived', { messageId: 'a-3', message: 'hello' }),
    ]);
    const reports = await sms.report({ url: '/reports?secret=k', headers: {}, body });
    assert.deepEqual(
      reports.map((r) => [
        r.messageId,
        r.to,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]),
      [
        ['a-1', '+12025550101', 'delivered', 'Delivered', null, '2026-12-19T10:00:20.285Z'],
        ['a-2', '+12025550102', 'failed', 'Failed', 'Destination unreachable.', null],
      ],
    );
    // The CloudEvents 1.0 schema: one event as an object, its type in `type`.
    const cloud = JSON.stringify({
      specversion: '1.0',
      type: REPORT,
      source: '/subscriptions/s/resourceGroups/g/providers/microsoft.communication/x/velo',
      id: 'e-1',
      time: '2026-12-19T10:00:20Z',
      data: { messageId: 'a-4', to: '+12025550103', deliveryStatus: 'Expired' },
    });
    const [one] = await sms.report({ url: '/reports?secret=k', headers: {}, body: cloud });
    // A status Microsoft does not document says nothing.
    assert.deepEqual(one, {
      messageId: 'a-4',
      to: '+12025550103',
      status: 'unknown',
      providerStatus: 'Expired',
    });
    for (const bad of [
      { url: '/reports?secret=x', body },
      { url: '/reports', body },
      { url: '/reports?secret=k', body: 'no json' },
      { url: '/reports?secret=k', body: '"text"' },
    ]) {
      const error = await testTool.rejectionOf(sms.report({ ...bad, headers: {} }));
      assert.ok(error instanceof SmsReportSignatureError, bad.url + bad.body.slice(0, 10));
    }
    // Event Grid signs nothing: without a secret no report is read.
    smses.$testReset();
    const open = SmsAcs.configure({ ...OPTIONS, reportSecret: undefined }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(open.report({ url: '/reports', headers: {}, body })),
      'leyyo.sms.report.no-secret',
    );
  });

  test('[sms-t988] a subscription validation gives no report and its validationUrl is called afterwards, again after a failure', async () => {
    attachFetch();
    const sms = LocalAcs.configure(OPTIONS).attach();
    const before = api.requests().length;
    // The first GET fails; the next one validates.
    api.next.push({ status: 503, body: 'busy' });
    const validationUrl = `${api.url()}/eventsubscriptions/velo-reports/validate?id=0000&t=2026-12-19T10:00:00.1981776Z&apiVersion=2018-05-01-preview&token=1A1A%2B1A`;
    const reports = await sms.report({
      url: '/reports?secret=k',
      headers: { 'aeg-event-type': 'SubscriptionValidation' },
      body: validationOf(validationUrl),
    });
    assert.deepEqual(reports, []);
    // Nothing went out before the answer: Event Grid takes the GET after the endpoint's 200.
    assert.equal(api.requests().length, before);
    const calls = await testTool.until(() => {
      const made = api.requests().slice(before);
      return made.length === 2 ? made : undefined;
    });
    for (const call of calls) {
      assert.equal(call.method, 'GET');
      assert.equal(call.path, '/eventsubscriptions/velo-reports/validate');
      assert.deepEqual(Object.fromEntries(call.query), {
        id: '0000',
        t: '2026-12-19T10:00:00.1981776Z',
        apiVersion: '2018-05-01-preview',
        token: '1A1A+1A',
      });
      // A third party: nothing of the call's context, no credentials of the resource.
      assert.equal(call.headers['correlation-id'], undefined);
      assert.equal(call.headers.authorization, undefined);
    }
    // After a successful GET no other follows.
    await testTool.settle(30);
    assert.equal(api.requests().length, before + 2);
  });

  test('[sms-t989] a validationUrl off Event Grid is refused and never called', async () => {
    attachFetch();
    const sms = LocalAcs.configure(OPTIONS).attach();
    const before = api.requests().length;
    for (const url of [
      undefined,
      'not an address',
      // Plain HTTP, another host, a host that only starts or ends like Event Grid's.
      'http://rp-eastus2.eventgrid.azure.net:553/eventsubscriptions/x/validate?token=1',
      'https://velo.example/eventsubscriptions/x/validate?token=1',
      'https://rp-eastus2.eventgrid.azure.net.velo.example/validate?token=1',
      'https://velo-eventgrid.azure.net/validate?token=1',
      'https://eventgrid.azure.net/validate?token=1',
      'https://169.254.169.254/metadata/instance',
      // Credentials in the address.
      'https://user:password@rp-eastus2.eventgrid.azure.net/validate?token=1',
    ]) {
      const error = await testTool.rejectionOf(
        sms.report({ url: '/reports?secret=k', headers: {}, body: validationOf(url) }),
      );
      assert.ok(error instanceof SmsReportSignatureError, String(url));
    }
    // A wrong secret is refused before the address is looked at.
    const forged = await testTool.rejectionOf(
      sms.report({
        url: '/reports?secret=x',
        headers: {},
        body: validationOf(`${api.url()}/validate?token=1`),
      }),
    );
    assert.ok(forged instanceof SmsReportSignatureError);
    await testTool.settle(30);
    assert.equal(api.requests().length, before);
    // The address of Microsoft's example passes the driver's own check, on Event Grid's port 553.
    const probe = LocalAcs.last;
    assert.ok(probe !== undefined);
    assert.equal(
      probe.isAllowed(
        'https://rp-eastus2.eventgrid.azure.net:553/eventsubscriptions/myeventsub/validate?id=0000&t=2022-10-28T04:23:35.1981776Z&apiVersion=2018-05-01-preview&token=1A1A1A1A',
      ),
      true,
    );
    assert.equal(probe.isAllowed('https://rp-eastus2.eventgrid.azure.net.velo.example/x'), false);
  });
});

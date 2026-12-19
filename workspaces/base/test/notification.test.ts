import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import {
  EntityNotification,
  notifier,
  type NotificationContent,
  type NotificationDelivery,
} from '@leyyo/entity';
import { SmsInvalidError, SmsRejectedError, smses } from '@leyyo/sms';
import { SMS_NOTIFICATION_CHANNEL, SmsNotificationChannel } from '@leyyo/sms/notification';
import { SmsMemory } from '@leyyo/sms/testing';

/** A notification with a text of its own for the SMS channel. */
class BikeReady extends EntityNotification {
  readonly name = 'velo.rental.BikeReady';
  override readonly channels = ['inbox', 'sms'];

  override render(channel: string): NotificationContent {
    return channel === 'sms' ? { text: 'Your bike is ready.' } : this.toData();
  }

  toData(): NotificationContent {
    return { bike: 'B-7' };
  }
}

/** A delivery of the SMS channel, as the notifier hands it. */
function deliveryOf(content: NotificationContent, address?: string): NotificationDelivery {
  return {
    id: 'd-1',
    notification: 'velo.rental.BikeReady',
    channel: 'sms',
    recipient: { id: 'c-1' },
    ...(address === undefined ? {} : { address }),
    content,
    entity: 'velo.rental.Rental',
    createdAt: new Date().toISOString(),
  };
}

let sms: SmsMemory;

beforeEach(async () => {
  sms = SmsMemory.create('main').configure({ from: 'Velo' }).attach();
  await sms.connect();
});

afterEach(() => {
  notifier.$testReset();
  smses.$testReset();
});

describe('the SMS channel of entity notifications (entity-970)', () => {
  test("[sms-t773] a notification of a hook goes as one SMS to the recipient's number, through the notifier", async () => {
    notifier.use(new SmsNotificationChannel());
    const events = notifier.eventsOf(
      'velo.rental.Rental',
      [{ id: 'c-1', channels: ['sms'], addresses: { sms: '+12025550142' } }],
      new BikeReady(),
    );
    assert.equal(events.length, 1);
    for (const event of events) {
      await notifier.handle(event.topic, event.data);
    }
    assert.equal(sms.sent.length, 1);
    const [sent] = sms.sent;
    assert.deepEqual(sent?.to, ['+12025550142']);
    assert.equal(sent.text, 'Your bike is ready.');
    assert.equal(sent.from?.value, 'Velo');
    // The delivery's id is the reference, for the providers that keep one.
    assert.equal(sent.reference, events[0]?.id);
  });

  test('[sms-t774] a template, a sender of its own, another name and connection', async () => {
    const alerts = SmsMemory.create('alerts').configure({}).attach();
    await alerts.connect();
    const channel = new SmsNotificationChannel({ name: 'text', connection: 'alerts' });
    assert.equal(channel.name, 'text');
    assert.equal(new SmsNotificationChannel().name, SMS_NOTIFICATION_CHANNEL);
    await channel.send(
      deliveryOf(
        { template: { id: 'T-9', data: { code: '4821' } }, from: 'VeloOps' },
        '+447700900123',
      ),
    );
    assert.equal(sms.sent.length, 0);
    const [sent] = alerts.sent;
    assert.deepEqual(sent?.template, { id: 'T-9', data: { code: '4821' } });
    assert.equal(sent.from?.value, 'VeloOps');
  });

  test('[sms-t775] no number, or no text nor template, is a developer error; nothing is sent', async () => {
    const channel = new SmsNotificationChannel();
    assert.equal(
      await testTool.rejectionCodeOf(channel.send(deliveryOf({ text: 'Hi' }))),
      'leyyo.sms.notification.no-address',
    );
    const contents: NotificationContent[] = [
      { bike: 'B-7' },
      { text: '' },
      { text: 'Hi', template: { id: 'T-9' } },
      { template: { id: '' } },
      { template: { id: 'T-9', data: { code: 4821 } } },
    ];
    for (const content of contents) {
      assert.equal(
        await testTool.rejectionCodeOf(channel.send(deliveryOf(content, '+12025550142'))),
        'leyyo.sms.notification.no-content',
        JSON.stringify(content),
      );
    }
    assert.equal(sms.sent.length, 0);
  });

  test('[sms-t776] a send that fails rejects, so the delivery stays in the outbox', async () => {
    const channel = new SmsNotificationChannel();
    await assert.rejects(channel.send(deliveryOf({ text: 'Hi' }, '12')), SmsInvalidError);
    sms.refuseNumbers(['+12025550142']);
    await assert.rejects(
      channel.send(deliveryOf({ text: 'Hi' }, '+12025550142')),
      SmsRejectedError,
    );
    assert.equal(
      await testTool.rejectionCodeOf(
        new SmsNotificationChannel({ connection: 'none' }).send(
          deliveryOf({ text: 'Hi' }, '+12025550142'),
        ),
      ),
      'leyyo.sms.not-found',
    );
  });
});

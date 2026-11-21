# Use cases

The reasons behind features, written down when they were decided, so the examples, the tutorials
and the getting-started guide (Phase 6 of `common-mono/docs/todo.md`) can tell the story behind
each API. One section per feature: the situation, what NestJS does, what Leyyo offers, what it
brings.

## SMS providers as named connections (2026-11-21)

**Situation.** A rental service sends one-time codes and rental reminders. Turkish numbers go
through Netgsm, whose approved sender header the customers know; numbers abroad go through Twilio.
Each SDK has its own client, message shape and errors; neither shows up in health checks or
metrics, and the code picks the SDK by hand.

**In NestJS.** There is no SMS module; each provider's SDK is wrapped in a provider written by
hand, with its own error handling.

**What Leyyo offers.** `@leyyo/sms` and its drivers, set up and injected like every Leyyo data
source, with one message shape:

```ts
SmsNetgsm.configure(SMS_NETGSM_CONFIG); // `main`, SMS_NETGSM_*
SmsTwilio.named('abroad').configure(SMS_TWILIO_ABROAD_CONFIG); // SMS_TWILIO_ABROAD_*

class ReminderService {
  @InjectSms() accessor local!: SmsBase;
  @InjectSms('abroad') accessor abroad!: SmsBase;
}
```

**What it brings.**

- A provider changes in the setup, never in the code that sends.
- Every connection has a health check, `sms_sent_total`, `sms_send_duration_seconds` and
  `sms_segments_total`, hooks on open and close, config from the environment.

## Numbers and texts checked before they cost money (2026-11-21)

**Situation.** A form saves a phone number as `0532 123 45 67`; a template change makes a reminder
one character longer, so it goes out as two billed parts; a test run sends to an empty list.

**In NestJS.** Each SDK passes the request on; the provider answers with its own error code, or
bills the message.

**What Leyyo offers.** `send` checks every message the same way before any driver sees it and
fails with `SmsInvalidError` (400) naming the field: numbers in E.164, a sender id of 11
characters at most, a text or a template, a send time in the future. `smsSegmentTool.of(text)`
tells the encoding and the parts of a text before it is sent, and every result carries the parts
the provider bills.

**What it brings.**

- The same answer for the same mistake, whatever the provider; nothing invalid reaches it.
- The cost of a text is known in a test (`counted.segments`), not on the invoice.

## Some recipients refused, the rest sent (2026-11-21)

**Situation.** A reminder goes to three customers; one number was ported to a landline and one
customer answered STOP last week. The provider takes one and refuses two.

**In NestJS.** One SDK throws for the whole batch, another returns an array of statuses in its
own shape, a third needs one call per number in a loop written by hand.

**What Leyyo offers.** `send` answers a result per recipient (`isAccepted`, the provider's id,
the parts, the reason of a refusal) and the `accepted` and `refused` lists, whether the provider
takes a batch or one number per call; it fails only when no recipient was accepted.

```ts
const sent = await this.sms.send({ to: customers.map((c) => c.phone), text, reference: rentalId });
for (const number of sent.refused) {
  await this.customers.markUnreachable(number);
}
```

**What it brings.**

- One partial failure never hides the messages that went out.
- `sms_sent_total{outcome="partial"}` shows how often it happens, per connection.

## Testing code that sends SMS (2026-11-21)

**Situation.** A test of the rental flow must check that the customer got the code, without an
account, a network or money spent.

**In NestJS.** The SMS service is mocked with `jest.fn()` in every test.

**What Leyyo offers.** `SmsMemory` of `@leyyo/sms/testing`: attached in place of the real
connection, it keeps every message as a driver gets it, can refuse numbers and fail the next send
with any error of the area.

```ts
const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
// ... run the rental flow
assert.equal(sms.last?.to[0], '+12025550142');
sms.refuseNumbers(['+15145550142']);
```

**What it brings.**

- Tests check what was sent, with the same checks as production.
- Every driver passes the same `smsSuite`, so the memory connection behaves like them.

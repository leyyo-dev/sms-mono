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
  @InjectSms()
  accessor local!: SmsBase;
  @InjectSms('abroad')
  accessor abroad!: SmsBase;
}
```

**What it brings.**

- A provider changes in the setup, never in the code that sends.
- Every connection has a health check, `sms_sent_total`, `sms_send_duration_seconds` and
  `sms_segments_total`, hooks on open and close, config from the environment.

**sms-u23** sms-t94, sms-t96, sms-t104, sms-t99

**sms-e257** sms-t97, sms-t98

**sms-d258** sms-t92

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

**sms-u24** sms-t110, sms-t114, sms-t116, sms-t117

**sms-e259** sms-t115, sms-t111, sms-t118

**sms-d260** sms-t113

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

**sms-u25** sms-t95, sms-t234, sms-t182, sms-t150

**sms-e261** sms-t151, sms-t134, sms-t121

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

**sms-u26** sms-t100, sms-t101, sms-t103

**sms-d262** sms-t102

## Providers that send only approved templates (2026-11-21)

**Situation.** A service sends its one-time codes to China and Southeast Asia through Alibaba
Cloud, Tencent Cloud or Huawei Cloud. There, a text must be a template approved by the provider,
filled with variables; Tencent numbers its variables, and mainland numbers take no sender id.

**In NestJS.** Each vendor's SDK with its own template fields and number forms, called by hand.

**What Leyyo offers.** `template: { id, data }` on `SmsMessage`, exclusive with `text`. The
drivers of the template-only providers map it to the provider's call, send it to every number in
one request, and refuse a plain text before the call; Alibaba sends a text abroad through its
other API.

```ts
await sms.send({ to: ['+8613800138000'], template: { id: 'SMS_123', data: { code: '4821' } } });
```

**What it brings.**

- The caller writes one message shape; the provider's template rules stay in the driver.
- A template with a text, or a text to a provider that takes none, fails with `SmsInvalidError`
  before money is spent.

**sms-u27** sms-t112, sms-t221, sms-t54, sms-t55, sms-t129

**sms-e263** sms-t222, sms-t57, sms-t130

**sms-d264** sms-t223, sms-t56

## Turkish operators and İYS (2026-11-21)

**Situation.** A Turkish rental service sends through Netgsm, İletimerkezi, Verimor, Mutlucell or
Mobildev with the sender header the customers know. Each wants the number in its own form (`90...`,
without `+90`), Turkish characters in its own encoding, and commercial messages flagged for İYS,
the national consent register, with the recipient type (individual or merchant).

**In NestJS.** Each operator's XML or JSON API called by hand; the İYS flags and the number forms
written into every call.

**What Leyyo offers.** One driver per operator: E.164 in, the operator's form out; the encoding
from the text; the İYS options in the config (`isCommercial` with its list or recipient type), so
the code that sends never sees them. Netgsm logs in once and logs in again after a 401.

**What it brings.**

- Switching between Turkish operators, or to Twilio for numbers abroad, is a line of the setup.
- Commercial messages without the İYS recipient type stop the connect, not the campaign.

**sms-u28** sms-t180, sms-t183, sms-t139, sms-t140, sms-t241, sms-t171, sms-t160, sms-t161

**sms-e265** sms-t181, sms-t186, sms-t242

**sms-d266** sms-t145, sms-t167, sms-t162, sms-t246, sms-t173

## A schedule or a validity the provider cannot keep (2026-11-21)

**Situation.** A reminder is sent with `sendAt` for tomorrow morning and a one-time code with a
validity of five minutes. One provider schedules only through a messaging service, another has
no validity, a third ignores the field it does not know and sends the reminder now.

**In NestJS.** The SDK passes the field on, or drops it; the customer gets the reminder at
midnight.

**What Leyyo offers.** What changes what the recipient gets or when (`sendAt`, `validityMs`,
`template`, the sender) is refused by a driver that cannot keep it, with `SmsInvalidError`
naming the field, before the call. What only helps the caller's bookkeeping (a `reference`, tags)
is dropped where the provider has no room for it.

**What it brings.**

- A message is sent as written or not at all.
- The README of each driver lists what it refuses and drops; `smsSuite` checks each refusal.

**sms-u29** sms-t233, sms-t213, sms-t251, sms-t69, sms-t194

**sms-e267** sms-t68, sms-t250, sms-t204

## Sending from the provider's number pool (2026-11-21)

**Situation.** A service abroad sends from a Twilio Messaging Service, a Telnyx messaging profile
or a Plivo Powerpack, which pick a number of the pool per recipient; the code should not name a
sender at all.

**In NestJS.** The SDK call carries the service id instead of `from`, written by hand per
provider.

**What Leyyo offers.** A message without `from`, on a connection without one, goes from the
provider's default where it has one (the service, the profile, the plan's originator, AWS's
origination identity); a driver whose provider needs a sender refuses it.

**What it brings.**

- The pool lives in the provider's console and the config, not in the code.

**sms-u30** sms-t232, sms-t212, sms-t193, sms-t202, sms-t67

## A provider that hangs, and no paid retries (2026-11-21)

**Situation.** The SMS gateway takes the request and never answers; the sign-in page waits for
its one-time code until the load balancer cuts it. A retry would send, and bill, the code twice.

**In NestJS.** Each SDK has its own timeout and its own retries, some on by default.

**What Leyyo offers.** `callTimeoutMs` (a minute by default, `0` off) on every connection: the
base fails the send with `SmsTimeoutError` and aborts the driver's request. No driver retries; the
SDKs run one attempt.

**What it brings.**

- A hanging gateway costs at most the limit, the same for every driver.
- No message is paid for twice by a retry the caller did not ask for.

**sms-u31** sms-t89, sms-t90

**sms-e268** sms-t91, sms-t72

## A wrong account found at the start (2026-11-21)

**Situation.** A deploy carries a malformed Twilio account SID, a Sinch region that does not
exist, or no password for Netgsm. Nothing fails until the first customer asks for a code.

**In NestJS.** The SDK client is built without a check; the first send finds the problem.

**What Leyyo offers.** The config and the sender of every connection are read and checked at
start. Every driver checks its credentials and options when the connection opens and stops the
open when one is missing or malformed. A connection opens on its first send; with
`SMS_EAGER=true` every SMS connection opens at start, so these checks stop the start too. Once a
connection is open, the health check of the Turkish operators reads the balance or the credits, so
an emptied account shows on the dashboard.

**What it brings.**

- With `SMS_EAGER=true` a broken setup fails the deploy, not a customer's sign-in.

**sms-u32** sms-t142, sms-t163, sms-t174, sms-t206

**sms-d269** sms-t237, sms-t198, sms-t255, sms-t208, sms-t155, sms-t189, sms-t217, sms-t126

## Cloud APIs that sign every request, without the vendor's SDK (2026-11-22)

**Situation.** Tencent Cloud, Alibaba Cloud, Huawei Cloud and Azure Communication Services sign
each request with their own schemes (TC3, ACS3, X-WSSE, Azure's HMAC). Their SDKs bring their own
HTTP stacks and retries.

**In NestJS.** The vendor SDK of each.

**What Leyyo offers.** The drivers send through `HttpClient` with the signers of
`@leyyo/http-signers`; the tests hold a signature that equals the one of each vendor's official
SDK. ACS signs with its access key or takes an Entra ID token of `@leyyo/cloud-azure`.

**What it brings.**

- One HTTP stack, one timeout and one error mapping; no retries that bill twice.

**sms-u33** sms-t220, sms-t53, sms-t51, sms-t35, sms-t37

**sms-e270** sms-t36, sms-t39

**sms-d271** sms-t45, sms-t46

## Amazon SMS with the AWS credential chain (2026-11-21)

**Situation.** A service on EKS sends SMS through AWS End User Messaging with the role of its
Kubernetes service account; locally the developer uses a profile.

**In NestJS.** The AWS SDK set up by hand, its retries on by default.

**What Leyyo offers.** `@leyyo/sms-aws` takes its region and credential fields from
`@leyyo/cloud-aws` (keys, a profile, a role, a web identity token file) under `SMS_AWS_*`, one
attempt per send, one `SendTextMessage` per recipient.

**What it brings.**

- The same credential options as every other AWS data source; options that do not fit together
  fail at connect, before AWS.

**sms-u34** sms-t66, sms-t76

**sms-d272** sms-t77

## SMS connections that open when first used (2026-11-27)

**Situation.** A rental service sets up Netgsm, Twilio and AWS End User Messaging, but a worker
sends only reminders through Netgsm and a test pod sends nothing. Every provider's client is still
made at start, the AWS SDK is loaded into every process, and readiness waits for providers the
process never calls.

**In NestJS.** A provider written by hand builds its client in `onModuleInit` or in a factory;
deferring it, and loading the SDK only then, is the application's own code, with its own guard
against two first sends at once.

**What Leyyo offers.** An SMS connection reads its config and checks its sender at start and opens
on its first send or ping; concurrent first sends share one open, and a message that fails its
checks never opens it. Its health check is `UP` with `{ connection: 'idle' }` until then.
`@leyyo/sms-aws` loads the AWS SDK only when it opens. `.configure({ eager: true })` or
`SMS_<DRIVER>_EAGER=true` opens one at start; `SMS_EAGER` decides for all of them.

```ts
SmsNetgsm.configure(SMS_NETGSM_CONFIG); // opens on its first send
SmsAws.named('alerts').configure(SMS_AWS_CONFIG); // SMS_AWS_ALERTS_EAGER=true: opens at start
// SMS_EAGER=true: every SMS connection opens at start, whatever the code says
```

**What it brings.**

- A provider that a process never calls makes no client, loads no SDK and delays no start.
- A wrong config or sender still stops the start; only the open waits.
- One key opens every provider at start for a deploy that wants them all checked there.
- The memory connection of the tests (`SmsMemory`) opens at start, as it loads nothing: a test
  reads its `native` right after the start. `eager: false` or `SMS_EAGER=false` leaves it for its
  first send, to test the lazy path.

**sms-u295** sms-t291, sms-t292, sms-t293, sms-t294, sms-t296

- `connectionScope` (`process`, `request`) is in the options already, so a driver that opens a
  client per request on an edge runtime comes later without changing the API; the open on the
  first send stays as it is.

**sms-d299** sms-t297 — `connectionScope: 'request'` on a driver that runs `process` only:
refused at attach, or at start when the options come from a config, never ignored.

**sms-e300** sms-t298 — A driver that lists `request` in its `connectionScopes` runs per request;
a connection of that scope never opens at start: `eager: true` and `SMS_EAGER=true` are refused
(`leyyo.sms.eager-request`), and a driver's default eagerness is ignored.

## Netgsm templates (2026-12-18)

**Situation.** A bike rental in Istanbul sends its one-time codes through Netgsm with a template
approved in Netgsm's panel (`Kodunuz: ${code}`), so the text cannot drift from what was approved.

**In NestJS.** Netgsm's SDK has its own `sendTemplate` call with its own body; the code that sends
a text and the code that sends a template are two different integrations.

**What Leyyo offers.** The same `send` with a `template`: the Netgsm driver posts it to
`/sms/v3/send/template`, one entry per recipient with the template's id and its values, and
refuses an id that is not a number or more than 20 recipients before the call.

```ts
await sms.send({ to: '+905551234567', template: { id: '1234567', data: { code: '4821' } } });
```

**What it brings.**

- Switching from a text to an approved template is one field, not a new integration.
- The same template message works with Alibaba Cloud, Tencent Cloud, Huawei Cloud and Netgsm.

**sms-u642** sms-t634

## Ten more SMS gateways (2026-12-18)

**Situation.** A rental service grows into Poland, France, India, Austria and Malaysia. Each
market has its own gateway that local customers trust and that prices local numbers well:
SMSAPI, OVHcloud or SMSFactor, MSG91, websms, MoceanSMS; and the sales team signed Clickatell,
CM.com, Cellsynt or SMS.to for the rest of the world.

**In NestJS.** Each gateway is one more client written by hand (or one more SDK), with its own
message shape, its own errors and no health check.

**What Leyyo offers.** One driver per gateway, each a named connection with the same `send`, the
same errors and the same delivery reports (`report`), read from `SMS_<DRIVER>_*`:

```ts
SmsSmsapi.named('pl').configure(SMS_SMSAPI_CONFIG); // SMS_SMSAPI_PL_TOKEN, ...
SmsOvh.named('fr').configure(SMS_OVH_CONFIG); // signs every request with X-Ovh-*
SmsMsg91.named('in').configure(SMS_MSG91_CONFIG); // DLT templates only
SmsClickatell.configure(SMS_CLICKATELL_CONFIG); // `main`
```

**What it brings.**

- A new market is a new connection in the setup; the code that sends stays as it is.
- What a gateway cannot take (a template, a schedule, a validity, a numeric sender) fails with
  `SmsInvalidError` before the call, the same way for every gateway, instead of an error code of
  each provider.

**sms-u770** sms-t655, sms-t669, sms-t720, sms-t693, sms-t746, sms-t734, sms-t680, sms-t758,
sms-t643, sms-t707

**sms-e771** sms-t748 — MSG91's SMS API sends only approved (DLT) templates: a message with a text
is refused (`field: 'text'`) before the call, not sent by a route that India's operators would
drop.

**sms-e772** sms-t708 — CM.com answers no id of its own: the driver gives every send a fresh
reference as its `messageId`, so delivery reports still match their send.

## Entity notifications by SMS (2026-12-18)

**Situation.** A bike rental tells a customer that the bike is ready when the rental record moves
to `ready`: in the app's inbox, and by SMS for the customers who chose it.

**In NestJS.** The hook that changes the record calls the SMS client itself, inside or after the
transaction; a failed send is lost or blocks the write, and each channel is wired by hand.

**What Leyyo offers.** The record hook sends one notification with `ctx.notify`; the outbox of
`@leyyo/entity` delivers it per recipient and channel, and `SmsNotificationChannel` of
`@leyyo/sms/notification` sends the SMS through the connection of its name, whatever driver is
attached to it:

```ts
notifier.use(new SmsNotificationChannel()); // `sms`, through the connection `main`
await ctx.notify({ id: customer.id, addresses: { sms: customer.phone } }, new BikeReady(rental));
```

**What it brings.**

- The SMS goes only when the write commits, and a failed send stays in the outbox and is tried
  again, without holding the write back.
- One notification class says what each channel sends; changing the SMS provider changes no hook.

**sms-u777** sms-t773, sms-t774, sms-t775, sms-t776

## Sixteen more SMS gateways, signed reports checked (2026-12-19)

**Situation.** A rental service sends in more markets: Textmagic and Bandwidth in North America,
Messente, Spirius, Skebby, Octopush, Mitto, seven.io, GatewayAPI and tyntec in Europe, SMS.ru in
Russia, Kaleyra and Dexatel for India and Armenia, eSMS in Vietnam, BulkSMSNigeria in Nigeria and
SMSGlobal in Australia. Several of them sign their delivery reports.

**In NestJS.** Each gateway is one more client and one more webhook handler written by hand; a
handler that forgets to check the signature takes forged reports.

**What Leyyo offers.** One driver per gateway with the same `send` and `report`. A gateway that
signs its reports has them checked by its own signature (Messente, seven.io with its timestamp
and nonce, GatewayAPI, Dexatel); the others by the secret of the report address. Bandwidth uses
the OAuth 2.0 client it now requires, SMSGlobal its MAC signature on every request.

```ts
SmsSeven.named('de').configure(SMS_SEVEN_CONFIG); // SMS_SEVEN_DE_API_KEY, _SIGNING_KEY
SmsBandwidth.named('us').configure(SMS_BANDWIDTH_CONFIG); // client id and secret, OAuth 2.0
const reports = await smses.get('de').report({ url, headers, body }); // signature checked
```

**What it brings.**

- A new market is one more connection; the code that sends and the route of the reports stay.
- A forged or replayed report is refused with `SmsReportSignatureError` before it changes a
  message's status, whatever the gateway.

**sms-u985** sms-t856, sms-t830, sms-t817, sms-t870, sms-t802, sms-t790, sms-t778, sms-t841,
sms-t894, sms-t883, sms-t906, sms-t932, sms-t972, sms-t960, sms-t918, sms-t945, sms-t827,
sms-t852, sms-t955

## Segment counts for Spanish and Portuguese, and only the tables in use (2026-12-19)

**Situation.** A service sends in Turkish, Spanish and Portuguese and shows the price of a text
before it is sent. A provider that sends with a national shift table carries `ç`, `á` or `õ` in
GSM-7 at two septets each; counted as UCS-2 the same text looks more than twice as expensive.

**In NestJS.** A segment library is added per need, or the count is left to the provider's answer,
which comes after the send.

**What Leyyo offers.** The national single shift tables as sub-entries of the base, one per
language, attached once:

```ts
import { smsSegmentTool, smsShiftTables } from '@leyyo/sms';
import { portugueseShiftTable } from '@leyyo/sms/shift/portuguese';

smsShiftTables.attach(portugueseShiftTable);
smsSegmentTool.of('Código de confirmação: 4821', { shift: 'portuguese' });
```

**What it brings.**

- Turkish, Spanish and Portuguese texts counted as the handset gets them (155 septets in one
  part, 149 in each of more).
- A process loads only the tables it uses; a driver that sends with one (Netgsm, Verimor,
  Mutlucell) attaches its own.
- A count with a table nobody attached stops with its fix, not with a wrong price.

**sms-u1099** sms-t628, sms-t629, sms-t1021, sms-t1022, sms-t1023

## One-time codes the application never sees (2026-12-19)

**Situation.** Velo confirms a rider's phone number at sign-up and before a payout change. Making
the code, storing it hashed, expiring it, counting wrong tries and limiting resends is security
code every team writes again. Twilio Verify, Vonage Verify, Infobip 2FA and Sinch Verification do
it at the provider, but each answers its own way: a wrong code is a 200 with `pending` at Twilio,
a 400 at Vonage, a 200 with `pinError` at Infobip, and one of two answers at Sinch.

**In NestJS.** There is no verification abstraction. A team installs the provider's SDK, wraps it
in a provider of its own and writes the `try/catch` that tells "wrong code" from "expired" from
"the provider is down", plus its own health indicator, metrics and timeout. Changing the provider
changes every caller.

**What Leyyo offers.** A verification connection per provider with one contract, in the `/verify`
entry of the provider's SMS package:

```ts
import { smsVerifies } from '@leyyo/sms/verify';
import { SMS_VERIFY_TWILIO_CONFIG, SmsVerifyTwilio } from '@leyyo/sms-twilio/verify';
// or SmsVerifyVonage, SmsVerifyInfobip, SmsVerifySinch of their packages

SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach(); // SMS_VERIFY_TWILIO_*

const verify = smsVerifies.get();
const { verificationId } = await verify.sendCode({ to: '+44 7700 900123', channel: 'sms' });
const { isApproved, status } = await verify.checkCode({ verificationId, code: typed });
// status: 'approved' | 'pending' (wrong, try again) | 'expired' | 'failed' (no try left)
```

**What it brings.**

- A wrong code is an answer, never an exception, with every provider; only a verification the
  provider no longer knows is an error (`SmsVerifyNotFoundError`): start a new one.
- The code never enters the process, and the id holds no number and no code, so nothing sensitive
  is stored or logged.
- The same error classes (the provider's code as `reason`), call limit, health check and
  `smsverify_*` metrics for every driver; switching the provider changes the setup line only.
- SMS, a voice call or an e-mail by one `channel` field, where the provider offers it.
- No SDK: `HttpClient` calls, Sinch's application signed requests made with `node:crypto`.
- `SmsVerifyMemory` in tests: the test reads the code with `codeOf(verificationId)`, as the user
  would read the message.

**sms-u1100** sms-t1050, sms-t1051, sms-t1052, sms-t1053, sms-t1054, sms-t1055, sms-t1056,
sms-t1057, sms-t1058, sms-t1059, sms-t1060, sms-t1066, sms-t1069, sms-t1074, sms-t1077, sms-t1082,
sms-t1085, sms-t1090, sms-t1091, sms-t1094

## Delivery reports of six more providers, and signed Vonage requests (2026-12-19)

**Situation.** A service sends through Amazon, Azure, Tencent Cloud, ClickSend, Netgsm or Vonage
and wants the delivery status of every message in its own table. Each of them posts another
shape: an SNS envelope with a signature and a subscription to confirm, an Event Grid event with a
validation handshake, a JSON array, a form. Vonage accounts may also require every request signed.

**In NestJS.** One webhook controller per provider, each with its own verification code; the SNS
signature and the Event Grid handshake are usually copied from a blog post.

**What Leyyo offers.** The same `report({ url, headers, body })` on every connection; the driver
verifies and reads its provider's shape.

```ts
const reports = await smses.get().report({ url, headers, body });
// [{ messageId, to, status: 'delivered' | 'failed' | ..., reason?, at? }]
```

**What it brings.**

- Amazon: only the configured topic is taken, its SNS signature verified with a certificate from
  Amazon's own host; the subscription is confirmed by the driver.
- Azure: the Event Grid validation is answered only towards Event Grid's own host.
- Tencent Cloud, ClickSend and Netgsm: an address secret (`reportSecret`) guards the route, since
  they sign nothing.
- Vonage: with `signatureSecret` every request is signed and every signed receipt checked, with
  the account's method (MD5 hash or an HMAC), within 5 minutes.
- A report that cannot be verified is `SmsReportSignatureError`; it never changes a status.

**sms-u1101** sms-t987, sms-t988, sms-t989, sms-t990, sms-t991, sms-t1019, sms-t1020, sms-t999,
sms-t1000, sms-t1001, sms-t1002, sms-t1006, sms-t1007, sms-t992, sms-t993, sms-t994, sms-t995,
sms-t996, sms-t997, sms-t998, sms-t1018

## Sender ids the Turkish regulator forbids, refused before the call (2026-12-19)

**Situation.** The BTK decision 2025/DK-YED/398 forbids sender ids that imitate a number or a
public body. A message sent with one is dropped by the operator, and the sender learns it from a
complaint.

**In NestJS.** Nothing checks it; the provider's panel may, at registration.

**What Leyyo offers.** The five Turkish drivers (Netgsm, İletimerkezi, Verimor, Mutlucell,
Mobildev) refuse such a `from` before the call (`SmsInvalidError`, field `from`), and as the
connection's own sender at start (`leyyo.sms.<driver>.wrong-sender-id`).

**What it brings.**

- A forbidden sender id fails in the first test, not in production.
- The rule is read narrowly (an id of digits, `O`, `I` and spaces with at least one digit), so no
  registered brand name is refused by mistake.

**sms-u1102** sms-t1008, sms-t1009, sms-t1010, sms-t1011, sms-t1012, sms-t1013, sms-t1014,
sms-t1015, sms-t1016, sms-t1017

## Mainland templates of Alibaba Cloud through SendMessageWithTemplate (2026-12-19)

**Situation.** An account of Alibaba Cloud's international site sends template messages to the
Chinese mainland; its templates belong to `SendMessageWithTemplate`, not to `SendSms`.

**In NestJS.** A second hand-written call with its own signature and error table.

**What Leyyo offers.** One option on the driver that is there: `templateApi:
'send-message-with-template'` (`SMS_ALIBABA_TEMPLATE_API`); `send-sms` stays the default.

**What it brings.**

- The same `send({ to, template })`; a number outside `+86` is refused before the call, and each
  number gets its own result.

**sms-u1103** sms-t1003, sms-t1004, sms-t1005

## Bird, on its current platform API (2026-12-19)

**Situation.** A rental service sends its pickup codes through Bird. Its account is on the Bird
platform (`bk_` keys, a host per region), not on the legacy MessageBird API, and Bird signs the
events it posts.

**In NestJS.** A client written by hand: the host picked by region, one request per recipient, and
a webhook handler that must rebuild the Standard Webhooks signature over the raw body before it
trusts an event.

**What Leyyo offers.** `SmsBird`, with the same `send` and `report` as every SMS driver. The key
names its region, each recipient gets its own message id, and an event is verified before it
becomes a report.

```ts
SmsBird.configure(SMS_BIRD_CONFIG); // SMS_BIRD_API_KEY, _CATEGORY, _WEBHOOK_SECRET
const sent = await smses.get().send({ to, text: 'Your bike waits at the branch.' });
const reports = await smses.get().report({ url, headers, body }); // signature checked
```

**What it brings.**

- A send to several numbers answers a result per number; one refused number does not lose the
  others.
- A forged, altered or stale event is refused with `SmsReportSignatureError`, also during a
  rotation of the signing secret.
- A scheduled send, which Bird does not take yet, is refused before the call instead of failing at
  the provider.

**sms-u1104** sms-t1036, sms-t1038, sms-t1039, sms-t1040, sms-t1041, sms-t1042, sms-t1043,
sms-t1044, sms-t1045

## Sinch through the Conversation API, and SMS to Russian numbers through Yandex Cloud (2026-12-19)

**Situation.** Sinch put its standalone SMS REST API on end of sale on 15 April 2026 and points new
projects to the SMS channel of its Conversation API; a service with an old service plan and a new
project needs both. Another service runs in Yandex Cloud and wants its SMS to Russian numbers on
the same bill and access rules, through Cloud Notification Service.

**In NestJS.** For Sinch a second client next to the first: another host, body and answer, and a
second webhook handler. For Yandex `@aws-sdk/client-sns` pointed at another endpoint, wrapped by
hand, with the checks of the number and the sender written after the first refused sends.

**What Leyyo offers.** `api: 'conversation'` on the Sinch driver that is already there, and
`@leyyo/sms-yandex`, a driver without the AWS SDK:

```ts
SmsSinch.named('new').configure({
  api: 'conversation',
  appId,
  projectId,
  keyId,
  keySecret,
  region: 'eu',
  webhookSecret,
});
SmsYandex.configure(SMS_YANDEX_CONFIG); // SMS_YANDEX_ACCESS_KEY_ID, _SECRET_ACCESS_KEY, _FROM
```

**What it brings.**

- Moving to the API Sinch now sells is a change of options, not of the code that sends; each
  recipient has its own message id, and a callback with a wrong signature changes no status.
- Yandex: the static access key signs the requests (`awsSigV4Signer`) or an IAM token goes as
  Bearer; a number outside Russia, a template, a send time or a text over 1,600 characters fails
  before the call; Yandex's own codes come out as the area's errors.

**sms-u1105** sms-t1046, sms-t1047, sms-t1048, sms-t1049, sms-t1024, sms-t1025, sms-t1026,
sms-t1027, sms-t1028, sms-t1029, sms-t1030, sms-t1031, sms-t1032, sms-t1033, sms-t1034, sms-t1035

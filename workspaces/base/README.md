<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/sms

The base of the Leyyo platform's SMS senders: the HTTP APIs of SMS providers and the messaging
services of the clouds (`@leyyo/sms-{driver}`). Every driver gets the same setup, lifecycle, pool,
message checks, segment count, call limit, health check, metrics and errors from here; it only
delivers the message.

```ts
import { Injectable } from '@leyyo/core';
import { InjectSms, type SmsBase } from '@leyyo/sms';
import { SMS_TWILIO_CONFIG, SmsTwilio } from '@leyyo/sms-twilio';

SmsTwilio.configure(SMS_TWILIO_CONFIG); // `main`, SMS_TWILIO_*, opens on its first send

@Injectable()
class RentalNotifier {
  @InjectSms()
  accessor sms!: SmsBase;

  async ready(rental: { id: string; phone: string }): Promise<void> {
    await this.sms.send({
      to: rental.phone,
      text: `Rental ${rental.id} waits at the branch.`,
      reference: rental.id,
      tags: ['rental'],
    });
  }
}
```

| Member                                        | What it does                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `send(message)`                               | checks the message, sends it, answers `SmsSent` per recipient                                               |
| `connect()`, `close()`                        | opens (the first send or ping, or `SmsHost` at start for an eager one, `SmsMemory` too); closes at shutdown |
| `ping()`                                      | the health check, the driver's cheapest call                                                                |
| `native`, `mapError(e, op?)`                  | the library's client; its errors turned into the classes                                                    |
| `smses.get(name?)`, `smses.get(Class, name?)` | the connection of a name, typed by its class                                                                |
| `smsSegmentTool.of(text, { shift })`          | the encoding and the parts of a text (GSM-7 or UCS-2), with a national shift table                          |
| `smsShiftTables.attach(table)`                | makes a national shift table of `@leyyo/sms/shift/<language>` known to the count                            |

## Messages

`SmsMessage` has `to` (one number or a list), `text` or `template` (exactly one), `from`,
`reference`, `sendAt`, `validityMs` and `tags`.

- **Numbers** are in E.164 (`+905321234567`): a `+`, a country code that does not start with 0,
  at most 15 digits. Spaces, `-`, `.` and parentheses are removed first (`+1 (202) 555-0142`); a
  national number (`05321234567`) is refused. A number given twice is sent once.
- **The sender** (`from`) is an alphanumeric sender id (`Velo`: 1 to 11 letters, digits and
  spaces, with a letter), a phone number in E.164 or a short code (3 to 8 digits); drivers get it
  with its kind (`alphanumeric`, `phone`, `short-code`). It falls back to the connection's own
  `from` (its options, `SMS_{DRIVER}_FROM`), and without either to the provider's default sender
  (a messaging service, a pool, the account's sender id) where the provider has one. A `from` of
  the options that is none of the kinds stops the connect (`leyyo.sms.wrong-from`). Which kinds
  work in which country is the provider's and the country's business (sender ids are registered
  in many countries, the US needs a number); the provider refuses what it does not take.
- **A template** (`{ id, data }`) is a text the provider keeps and fills in (Alibaba Cloud and
  Tencent Cloud send only templates); never together with `text` (sms-t112).
- `reference` is the caller's own id of the message, kept by the provider and sent back in its
  delivery reports; `sendAt` schedules it (in the future); `validityMs` is how long the networks
  try to deliver it. Drivers without a reference or tags drop them; a driver whose provider cannot
  schedule or limit the validity refuses `sendAt` or `validityMs` with `SmsInvalidError` (its
  README says which).

`send` checks the message before anything is sent and fails with `SmsInvalidError` (400), `field`
naming the part: `from`, `to`, `text`, `template`, `reference`, `send-at`, `validity`, `tags`.

The driver gets a `WireSms`: the sender with its kind, the numbers in E.164 once each, the text
with its count (`counted`: the encoding, the units and the parts), the template, and the optional
fields as given.

## Results per recipient

A provider may take a message for some recipients and refuse others (a number it cannot reach, a
recipient who opted out). `send` answers `SmsSent`:

- `results`: one per recipient, in the order of `to`: `to`, `isAccepted`, the provider's
  `messageId` of that recipient, `segments` (the provider's count of the parts it bills, else the
  base's) and the provider's `reason` of a refusal: its code (`21614`,
  `DESTINATION_PHONE_NUMBER_OPTED_OUT`), else the name of the error class;
- `accepted` and `refused`: the numbers of each kind;
- `messageId`: the id of the whole sending when the provider gives one (a batch), else that of the
  first accepted recipient.

When the provider refuses every recipient, `send` fails with `SmsRejectedError` (`reason` in its
params); a provider error of the whole call fails with its class. A driver whose provider takes one
recipient per call sends them through `deliverEach`, four at a time: a number the provider refuses
(`SmsInvalidNumberError`, `SmsRejectedError`) is a refused result, any other error stops the send
(no recipient starts after it, the calls on their way end) and is thrown, and when every number
fails the first error is thrown.

### After a failed send

An error of `send` once the message is checked says what became of each recipient, so a send again
never sends twice: `sensitive['recipients']` holds the numbers (`SmsRecipientOutcomes`; they are
personal data, so never in the params or the log line) and `params.recipients` their counts (sms-t301, sms-t302).

| List       | The recipients                                                                                                  | Send again                              |
| ---------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `accepted` | the provider took the message                                                                                   | never: it sends twice                   |
| `refused`  | the provider refused the number or the message                                                                  | fails again                             |
| `unknown`  | their call timed out, broke once made (`ECONNRESET`, ...), or got a 5xx: it may have gone                       | not blindly: their delivery reports say |
| `unsent`   | never reached the provider: never tried, refused at once (429, 401, 4xx), or a connection refused or never made | yes                                     |

**Behaviour change (2026-12-25):** when `callTimeoutMs` runs out while the driver still logs in
(netgsm, skebby) or reads its token or credentials (acs, aws, infobip,
sinch, yandex), the recipients are `unsent`, no longer `unknown`: no message left, and none leaves
after it (sms-t1121, sms-t1122). A driver passes its token provider through `preparedToken(...)`, which
keeps the `refuse` and the call's limit of newer `@leyyo/http` and `@leyyo/cloud-azure` (sms-t1140). What counts is where each recipient stood when the time ran out
(sms-t1133, sms-t1135). A first send whose connection does not open leaves them `unsent` too, whatever
the error (sms-t1136), and sends that shared that open each get an error with their own counts
(sms-t1138).

**Behaviour change (2026-12-25):** `ETIMEDOUT` and `ECONNRESET` leave the recipients `unsent`, not
`unknown`, when the error proves that no connection was made: `syscall: 'connect'` (with several
addresses, on the error of each), or a TLS handshake the server cut, which Node marks by its fields
(sms-t1137). A handshake that ends in a plain `read ECONNRESET` cannot be told from a later cut: `unknown`.

A provider that takes every recipient in one call puts them all in one list. No SMS provider of the
drivers takes an idempotency key for a send, so these lists are the only guard.

```ts
try {
  await sms.send({ to, text });
} catch (e) {
  const recipients = (e as BaseError).sensitive['recipients'] as SmsRecipientOutcomes | undefined;
  if (recipients !== undefined && recipients.unsent.length > 0) {
    await sms.send({ to: recipients.unsent, text }); // never the accepted or the unknown ones
  }
}
```

## Segments

`smsSegmentTool.of(text)` counts the parts a text takes: GSM-7 when every character is in the
default alphabet or its extension table (`€`, `[`, `{`, ... take two septets), 160 septets in one
part and 153 in each of more; else UCS-2, 70 UTF-16 code units in one part and 67 in each of
more. A part never splits an extension character or a surrogate pair (3GPP TS 23.038, TS 23.040; sms-t115, sms-t116).
With `{ shift: 'turkish' }` a text the default alphabet can't take is counted with the Turkish
single shift table first: `ç ğ ı ş Ğ İ Ş` take two septets, and its header leaves 155 septets in
one part and 149 in each of more (`shift: 'turkish'` in the answer; sms-t628). A driver whose
provider sends Turkish texts that way sets `shiftTable` (Netgsm, Verimor, Mutlucell), and the base
counts its texts with it (sms-t629, sms-t630); without it a Turkish text counts as UCS-2. The
locking shift tables are not counted. A provider's own count still wins in `results`.

The national tables are sub-entries of the package, one per language, so a process holds only
those it counts with (sms-632); a table is attached once at start:

| Sub-entry                     | Table                  | Two septets each (besides the default extension table) |
| ----------------------------- | ---------------------- | ------------------------------------------------------ |
| `@leyyo/sms/shift/turkish`    | `turkishShiftTable`    | `Ğ İ Ş ç ğ ı ş`                                        |
| `@leyyo/sms/shift/spanish`    | `spanishShiftTable`    | `ç Á Í Ó Ú á í ó ú`                                    |
| `@leyyo/sms/shift/portuguese` | `portugueseShiftTable` | `ê ç Ô ô Á á Ê À Í Ó Ú Ã Õ Â í ó ú ã õ â`              |

```ts
import { smsSegmentTool, smsShiftTables } from '@leyyo/sms';
import { spanishShiftTable } from '@leyyo/sms/shift/spanish';

smsShiftTables.attach(spanishShiftTable); // once, at start
smsSegmentTool.of('Código: 4821', { shift: 'spanish' });
// { encoding: 'gsm-7', units: 13, segments: 1, shift: 'spanish' }
```

- Attaching the same table again does nothing; a driver that sets `shiftTable` attaches its table
  itself, so an application attaches one only for its own counts.
- Counting with a table that is not attached is a developer error
  (`leyyo.sms.shift.not-attached`), and so is another table under an attached name
  (`leyyo.sms.shift.duplicate`; sms-t1021). A text the default alphabet takes never asks for the
  table.
- A letter of another language's table is UCS-2 still (sms-t1022, sms-t1023). The Indian
  languages' tables (3GPP TS 23.038 A.2.4 and on) are not built: no driver sends with them.

## Sending at a time, whatever the driver

`sendAt` asks the provider to schedule a message, and not every provider can (a driver refuses it
with `SmsInvalidError`, `send-at`). `@leyyo/sms/delayed` schedules it in the application instead,
through `@leyyo/delayed` (an optional peer): at its time a delayed job sends it through the
connection of its name, with whatever driver that connection has then.

```ts
import { delayedJobs } from '@leyyo/delayed';
import { smsSchedule } from '@leyyo/sms/delayed'; // import it in every pod that runs delayed jobs
import { recordTies } from '@leyyo/delayed-entity'; // only for messages tied to records

const { id } = await smsSchedule.send(
  'main',
  { to: '+905321234567', text: 'Your rental ends tomorrow' },
  {
    runAt: '2026-11-26T09:00:00+03:00', // or delayMs
    key: `rental-reminder:${rental.id}`,
    records: [recordTies.of(Rental, rental.id, { field: 'status', values: ['active'] })],
  },
);
await delayedJobs.cancel(id); // or reschedule(id, { delayMs })
```

- The message takes no `sendAt`; its time is `runAt` or `delayMs` (`leyyo.sms.delayed.send-at`).
- A message the connection refuses as wrong (4xx) parks the job at once; a send of which nothing
  may have gone (an unavailable provider, a limit) is tried again. A send that may have gone to
  some recipients is never tried again as it is: its `unsent` recipients go in a job of their own
  after `SMS_RESEND_DELAY_MS` (a minute, keyed by the first job, so a try again schedules it once),
  and when some are `unknown` (a timeout, a 5xx, a connection broken once made) the job is parked
  at once with `SmsUncertainSendError` (422); their delivery reports say whether it went (sms-t303, sms-t304).
  Rescheduling that parked job sends to every recipient again. Only a pod that dies right after
  the send and before the job is removed sends it again.
- With `records` the message is not sent once its records are gone, in the trash or moved on
  (`@leyyo/delayed-entity`, loaded only then).

## Entity notifications

`@leyyo/sms/notification` is the SMS channel of the notifications of `@leyyo/entity` (an optional
peer, only its types; entity-970): a record hook's `ctx.notify(recipients, notification)` goes out
as an SMS through the SMS connection of a name, whatever driver is attached to it.

```ts
import { notifier } from '@leyyo/entity';
import { SmsNotificationChannel } from '@leyyo/sms/notification';

notifier.use(new SmsNotificationChannel()); // the channel `sms`, through the connection `main`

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

await ctx.notify({ id: customer.id, addresses: { sms: '+12025550142' } }, new BikeReady());
```

- The SMS goes to the recipient's address of the channel (`addresses.sms`, E.164); without one the
  delivery fails with `leyyo.sms.notification.no-address` (sms-t773, sms-t775).
- Its content is what the notification renders for the channel: `{ text }` or
  `{ template: { id, data } }`, with an optional `from`; anything else is
  `leyyo.sms.notification.no-content` (sms-t774, sms-t775).
- `new SmsNotificationChannel({ name, connection })` gives it another name (`sms` by default) or
  another connection (`main` by default, resolved on every send).
- A send that fails rejects, so the delivery stays in the outbox and is tried again; it is parked
  after its tries like every delivery (sms-t776). The delivery's id goes as the message's
  `reference`. An SMS cannot be taken back: a delivery that comes twice (the outbox delivers at
  least once) may go twice.

## Delivery reports

`report({ url, headers, body })` reads a delivery report (the provider's webhook) exactly as it came
(the raw body, before any parsing): it checks the provider's signature, or the secret of the
address for a provider that signs nothing, and answers one `SmsReport` per message and recipient:
`messageId` (the `messageId` of `send`), `to`, `status`, the provider's own `providerStatus`, a
`reason` of a failure and `at` when the provider says them. A report that cannot be verified is
`SmsReportSignatureError` (401); a driver without delivery reports is the developer error
`leyyo.sms.report.unsupported`; `canReport` of the connection says beforehand whether its driver
reads them (sms-t1808). Reports may come twice and out of order: act on the latest `at` of
a `messageId`.

| `status`    | Meaning                                 |
| ----------- | --------------------------------------- |
| `queued`    | at the provider                         |
| `sent`      | handed to the operator                  |
| `delivered` | delivered to the handset                |
| `failed`    | not delivered                           |
| `expired`   | its validity ended before delivery      |
| `rejected`  | refused by the provider or the operator |
| `unknown`   | no receipt that tells                   |

| Driver        | Checked by                                                         |
| ------------- | ------------------------------------------------------------------ |
| Twilio        | `X-Twilio-Signature` (HMAC-SHA1 of the address and the fields)     |
| Plivo         | `X-Plivo-Signature-V2` (HMAC-SHA256 of the address and the nonce)  |
| Telnyx        | `telnyx-signature-ed25519` (ed25519 of the timestamp and the body) |
| Vonage        | the secret of the address (`reportSecret`, `?secret=`)             |
| Infobip       | the secret of the address (`reportSecret`, `?secret=`)             |
| Sinch         | the secret of the address (`reportSecret`, `?secret=`)             |
| Alibaba       | the secret of the address (`reportSecret`, `?secret=`)             |
| Huawei        | the secret of the address (`reportSecret`, `?secret=`)             |
| İleti Merkezi | the secret of the address (`reportSecret`, `?secret=`)             |
| Verimor       | the secret of the address (`reportSecret`, `?secret=`)             |

On a route of `@leyyo/server`, `@SmsReports('twilio')` of `@leyyo/sms-http` does it and gives the
reports to the handler (`ctx.get(SMS_REPORTS)`). A driver writes `reportsOf(wire)` with the helpers
`refuseReport`, `reportFormOf`, `reportJsonOf` and `checkReportSecret` of `SmsBase`.

## Options and limits

The options every driver shares: `from`, `connectTimeoutMs` (the driver's default),
`eager` (off: open the connection at start, not on its first send; see "Opening") and
`callTimeoutMs`, how long one send or ping may take, `SMS_CALL_TIMEOUT_MS` (1 minute) by default,
`0` for no limit. At the end of it the driver's `AbortSignal` aborts and the send fails with
`SmsTimeoutError`; the provider may still deliver the message.

## Transport policy

Since 2026-12-02 (common-1660) every driver reports the addresses it calls to the transport policy
of `@leyyo/core` (`transportOf(options)` of the base), at attach for options given in code and when
the config is read (at start) for a config section: an address that leaves the machine without
verified TLS (`http://` off loopback) is refused (`leyyo.core.transport.refused`) unless the
connection has `insecure: { reason }` (`SMS_<DRIVER>_INSECURE_REASON`, the option every
driver shares) or its host is in the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`).
The reason is required in `staging` and `production`; every exception is warned about once and
listed in the health output (`transport-exceptions`). The providers' own addresses are `https`, and
loopback (a fake on this machine) needs nothing. A driver on `HttpClient` of `@leyyo/http` spreads
`insecureOption()` into the client's options, since the client checks its `baseUrl` again.

## Errors

`SmsInvalidError` (400: the message is wrong, found before sending), `SmsRejectedError` (422: the
provider refused this message), `SmsInvalidNumberError` (422: the provider says a number cannot
get an SMS: it does not exist, is a landline or is not served), `SmsAuthenticationError` (500:
refused credentials or sender, a setup problem), `SmsQuotaError` (429: a rate, a quota or the
balance of the account), `SmsTimeoutError` (504), `SmsUnavailableError` (503: the provider cannot
be reached) and `SmsProviderError` (502: anything else); the library's error is the cause, written
to the log with it. A mapped error carries `connection` (`main` by default),
`driver` (the driver's technology), `op` and the provider's code as `reason`
where the driver gives one (`errorReasonOf(e)`); nothing else of the provider's answer or of the
HTTP call (its URL, its status) reaches a caller.

## Writing a driver

A driver extends `SmsBase<N, O, C>` and implements `open()` (makes the client: an `HttpClient` of
`@leyyo/http`, a vendor SDK's client, the SDK loaded there with `await import(...)` and its types
with `import type`, so a connection that never opens never loads it, sms-t294), `disconnect(native)`, `deliver(native, wire, signal)` and
`errorClassOf(e)`; `pingServer(native, signal)` is optional (nothing by default, for an API without
a free call). `deliver` answers `SmsDelivery`: the `results` per recipient and the `batchId` when
the provider gives one; `deliverEach(wire, signal, one)` runs a provider that takes one recipient
per call. For `errorClassOf` the base has `isNetworkCode(code)` and `classOfStatus(status)` (401
and 403 authentication, 429 quota, 408 and 504 timeout, 502 and 503 unavailable, another 4xx
rejected, anything else provider), so an HTTP driver maps its provider's own codes first and the
status after. `errorReasonOf(e)` (optional) gives the provider's code of the failure as `reason`.

## Hooks

`smses.hook(...)` attaches a hook (`docs/hooks.md` of leyyo/common-mono): an `SmsHook` (`opened`,
`closed`) or a `HookTransport` of `@leyyo/core`, whose `send` gets the channels `sms.opened` and
`sms.closed`; `opened` comes with the open, so on the first send of a connection that is not
eager. `.hook(...)` of a setup attaches one for that connection only. A hook never fails
`connect` or `close` (test-t32 of the contract suite).

## Opening

A config reference the driver cannot read is a developer error with core's keys, the same in every
area: `leyyo.core.config.no-config` when the setup is built (`.attach()`, or the start for a setup
that is not attached) and the driver has no config, so it takes options only, or its config is not a
`@Config` class (for a name other than `main`); `leyyo.core.config.wrong-config` when the options
are read at start and the reference names another driver's config. Both carry `area` (`sms`) and
`name` (the connection) in their params; `wrong-config` adds `expected` and `actual`, the two config
classes.

At bootstrap `SmsHost` reads and checks the config and the `from` of every connection, so a
missing or wrong value (`leyyo.sms.wrong-from`) stops the start whether the connection opens then
or later. A connection opens (its driver makes its client, and loads its library where it has one)
on its first send or ping; concurrent first sends share one open. A message that fails its checks
never opens it (sms-t293). What the driver checks when it opens, or a secret the provider refuses, shows on
that first send. An eager connection opens at bootstrap instead:

| How                           | Scope                                                   |
| ----------------------------- | ------------------------------------------------------- |
| `.configure({ eager: true })` | the connection                                          |
| `SMS_<DRIVER>_EAGER=true`     | the connection (`SMS_TWILIO_ALERTS_EAGER` for `alerts`) |
| `SMS_EAGER=true` or `false`   | every SMS connection; wins over the two                 |

A connection may be attached later than that: inside a bootstrap or a ready hook of the application
(a driver chosen by the config, loaded with `await import(...)`), or while the application runs.
`SmsHost` takes it in as it is attached, nothing to declare: its first send opens it, it has its
health check and closes at shutdown. During the start its config and its `from` are checked and an eager one opened
before the application runs, so a wrong key or an unreachable server still stops the start (the
`ready` or `verify` hook `SmsHost.connectLate`); while the application runs such a failure is logged
as an error and the send fails (sms-t1108 … sms-t1110). `@OnBootstrap({ before: [SmsHost] })` is not
needed for it (it works too). The module of `@leyyo/sms` (or a driver) must be imported before
`lifecycle.start()`, as for every class with hooks: a host first loaded by an `import()` inside a
hook never joins the start.

`SmsMemory` of `@leyyo/sms/testing` is eager by default: it loads nothing and opens nothing real,
so a test reads its `native` right after the start. `.configure({ eager: false })` leaves it for
its first send, and `SMS_EAGER=false` still wins over both. A driver sets this in
`static defaultEager` (`false` on `SmsBase`, `true` on `SmsMemory`); a connection's own `eager`
wins over it.

`SmsConfig` (`SMS_CONFIG`) is the config of `SMS_EAGER`. `await sms.connect()` opens one by hand.
`.native` before the open throws `leyyo.sms.not-open`, also on `SmsMemory` left lazy. An SMS connection is outbound
(`SmsBase.direction`, `'outbound'`): it only sends, delivery reports come in through the HTTP
server (`@leyyo/sms-http`), and an inbound user mounted on it is
`leyyo.core.connections.inbound-on-outbound`. After shutdown a send fails with
`SmsUnavailableError` and never opens it again (sms-t325).

### Connection scope

`connectionScope` of the options (`SmsOptions`, an `SmsConnectionScope`, listed in
`SmsConnectionScopeItems`) says how long the client lives: `process` (the default) opens it once
(at bootstrap when the connection is eager, else on its first send) and shares it with every send
until shutdown, so `native` is one object for the process. `request` is for runtimes that forbid
reusing a socket across requests (Cloudflare Workers): one client per request, so `native` belongs
to the request that reads it and is never kept in a field or across requests.
`sms.connectionScope` tells the scope, once the config is loaded for a connection that reads its
config.

- It is given in code only (`.configure({ connectionScope })`): no driver config reads it, since it
  follows the runtime, not the deployment.
- Every driver runs `process` only today, `SmsMemory` included. `request` on one is the developer
  error `leyyo.sms.unsupported-scope`, never ignored: at `.attach()` for options in code, or at
  start when a driver turns the values of its config into options that ask for it (sms-t297). A driver that
  runs per request adds `request` to its `connectionScopes`.
- A request connection never opens at start: `eager: true` with it is the developer error
  `leyyo.sms.eager-request` at `.attach()`, `SMS_EAGER=true` the same at start, and a driver's
  `defaultEager` is ignored under it (sms-t298).
- The scope does not change when a connection opens: a `process` connection is still left for its
  first send unless it is eager.

## Optional connections

Every connection is required: an eager one that cannot open at bootstrap stops the start, and one
that cannot open on its first send fails that send, and its next send tries again. A connection
the application can run without says so where it is defined:

```ts
SmsTwilio.named('alerts').configure(SMS_TWILIO_CONFIG).optional();
```

When it cannot open, it is logged once as down and tried again in the background; its sends fail
at once with `SmsUnavailableError` until it is back. A send that fails with `SmsUnavailableError`
marks it down the same way; the other classes fail that send only.

## Health and metrics

`SmsHost` gives every connection a non-critical health check, `sms-<name>` (`ping()`), in
`healthChecks` of `@leyyo/core`: `UP` with `{ connection: 'idle' }` until an optional connection opens, while a required one (the default) is opened by its check, so a provider that is down reads `DOWN` before the first send; and `smsMetrics` measures every send through `metricFactory`:
`sms_sent_total{connection, outcome}`, `sms_send_duration_seconds{connection, outcome}` and
`sms_segments_total{connection}` (the parts of the accepted recipients). `outcome` is `ok`,
`partial` (some recipients refused), `invalid`, `rejected`, `invalid-number`, `quota`, `timeout`,
`unavailable`, `authentication` or `error`. Never a number, a text or a tag.

## Verification (one-time codes)

`@leyyo/sms/verify` is an area of its own for the providers' verification APIs (Twilio Verify,
Vonage Verify, Infobip 2FA, Sinch Verification): the provider makes the code, sends it, keeps it
and checks it, so the application stores no code. A driver is the `/verify` entry of its
provider's package (`SmsVerifyTwilio` of `@leyyo/sms-twilio/verify`, `SmsVerifyVonage`,
`SmsVerifyInfobip`, `SmsVerifySinch`), with its own config (`SMS_VERIFY_<DRIVER>_*`).

```ts
import { InjectSmsVerify, type SmsVerifyBase } from '@leyyo/sms/verify';
import { SMS_VERIFY_TWILIO_CONFIG, SmsVerifyTwilio } from '@leyyo/sms-twilio/verify';

SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach();

class PhoneConfirmation {
  @InjectSmsVerify() private accessor verify!: SmsVerifyBase;

  start(phone: string) {
    return this.verify.sendCode({ to: phone }); // { verificationId, to, channel, status: 'pending' }
  }

  async confirm(verificationId: string, code: string) {
    const { isApproved, status } = await this.verify.checkCode({ verificationId, code });
    return isApproved ? 'ok' : status; // 'pending' (wrong, try again) | 'expired' | 'failed'
  }
}
```

| Part                                              | What it is                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `sendCode({ to, channel?, locale? })`             | starts a verification; `channel` is `sms` (default), `voice` or `email`, as the driver's `channels` |
| `checkCode({ verificationId, code })`             | `{ verificationId, status, isApproved }`; a wrong code is an answer, never an error                 |
| `smsVerifies.get(name?)`, `InjectSmsVerify(name)` | the connection of a name (`main` without one)                                                       |
| `SmsVerifyHost` (joins on import)                 | opens eager connections at start, checks every config, health check `smsverify-<name>`              |
| `SmsVerifyConfig`                                 | `SMS_VERIFY_EAGER`                                                                                  |

- Statuses: `pending` (sent; also after a wrong code that may be tried again), `approved`,
  `expired`, `failed` (no try left, or canceled). A verification the provider no longer knows is
  `SmsVerifyNotFoundError`: start a new one.
- Checked before the driver (`SmsVerifyInvalidError` with `field`): `to` (E.164, or an e-mail
  address for `email`), `channel`, `locale` (a language tag), `verification-id`, `code` (3 to 12
  letters and digits).
- Errors: `SmsVerifyUnavailableError` (503, the only one that marks an optional connection down),
  `SmsVerifyAuthenticationError`, `SmsVerifyQuotaError` (429), `SmsVerifyTimeoutError` (504,
  `callTimeoutMs`, 1 minute by default), `SmsVerifyRejectedError` (422), `SmsVerifyNotFoundError`
  (404), `SmsVerifyInvalidError` (400), `SmsVerifyProviderError` (502); the provider's code is
  `reason`.
- Metrics: `smsverify_calls_total{connection,op,outcome}`,
  `smsverify_call_duration_seconds`, `smsverify_checks_total{connection,status}`; never a number,
  a code or an id as a label.
- In tests, `SmsVerifyMemory` of `@leyyo/sms/testing` sends nothing and keeps the code:
  `verify.codeOf(verificationId)`; `failNext(e)`, `failOpen(e)`, and the options `codeLength`,
  `ttlMs`, `maxAttempts`, `channels` (sms-t1055 to sms-t1060).

## Testing without a provider

`@leyyo/sms/testing` has `SmsMemory`, a connection that sends nothing and keeps what it was asked
to send, and `smsSuite` (of `@leyyo/sms-testing`), the behaviour every driver must have:

```ts
import { SmsMemory } from '@leyyo/sms/testing';

const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
// open at start (SmsHost); without the lifecycle the first send opens it
await new RentalNotifier().ready({ id: 'R-1001', phone: '+12025550142' });
sms.last?.text; // 'Rental R-1001 waits at the branch.'
sms.sent; // every message, as drivers get it (WireSms), with its messageId (memory-1, ...)
sms.refuseNumbers(['+15145550142']); // these numbers come back refused
sms.failNext(new SmsQuotaError({ connection: 'main', op: 'send' })); // the next send fails
sms.clear();
```

It has no config: `.configure(...)` takes options only. `failOpen(error)` makes it fail to open
until it is given `undefined`; `$testDrop(error)` (only for tests) makes the pings and sends of the
open connection fail, as a provider cut off after it opened, until it is given `undefined`. A driver runs `smsSuite(file, async () => ({ sms, ... }))` with its
own connection; `recipients`, `failNext`, `deliveries`, `template` and `refuses` are optional.

Relied on: ITU-T E.164 (the number plan), 3GPP TS 23.038 (the GSM 7-bit default alphabet and its
extension table, UCS-2) and 3GPP TS 23.040 (the user data header of concatenated messages, 6
octets: 153 septets or 67 UCS-2 characters a part).

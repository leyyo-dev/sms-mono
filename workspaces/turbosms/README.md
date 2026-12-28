<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                     ░██
   ░██                     ░██
░████████░██    ░██░██░████░████████  ░███████  ░███████ ░█████████████  ░███████
   ░██   ░██    ░██░███    ░██    ░██░██    ░██░██       ░██   ░██   ░██░██
   ░██   ░██    ░██░██     ░██    ░██░██    ░██ ░███████ ░██   ░██   ░██ ░███████
   ░██   ░██   ░███░██     ░███   ░██░██    ░██       ░██░██   ░██   ░██       ░██
    ░████ ░█████░██░██     ░██░█████  ░███████  ░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 turbosms
🟩 ukraine
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-turbosms

The [TurboSMS](https://turbosms.ua) (Ukraine) driver of the Leyyo SMS senders:
`POST /message/send.json` of its HTTP API through `HttpClient` of `@leyyo/http`, without an SDK, the
authentication key of the account as Bearer. SMS only: the driver never sends a Viber message or a
Viber one with an SMS after it. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TURBOSMS_CONFIG, SmsTurbosms } from '@leyyo/sms-turbosms';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsTurbosms.configure(SMS_TURBOSMS_CONFIG); // `main`, SMS_TURBOSMS_*
```

| Option          | `SMS_TURBOSMS_*`  | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `token`         | `TOKEN`           | required                  | the authentication key of the account, made when "HTTP API" is turned on in its API settings                 |
| `from`          | `FROM`            | none                      | the sender (alpha name) of the messages that give none, active in the account; TurboSMS needs one for a text |
| `reportSecret`  | `REPORT_SECRET`   | none                      | the secret security key set on the webhook, which signs the delivery events, checked by `report`             |
| `baseUrl`       | `BASE_URL`        | `https://api.turbosms.ua` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_TURBOSMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`token` and `baseUrl` are sealed, `token` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.turbosms.missing-token`). The key goes only in `Authorization`, never in an
address. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening
makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance of the account (`/user/balance.json`),
  which proves the key and sends nothing.
- **One request per message**: every recipient in `recipients`, in E.164 without `+` (`380…`), at
  most 5000 (`SMS_TURBOSMS_MAX_RECIPIENTS`).
- **JSON body**: `recipients`, `start_time` and `sms` with `sender` and `text`. TurboSMS documents
  no flag for Unicode (it takes UTF-8 and counts the parts itself).
- **Templates**: `template.id` is the integer id of a registered pattern (`pattern_id`),
  `template.data` its variables `%1%` to `%8%` by the keys `1` to `8`, the same values for every
  recipient (`recipients_vars`). A pattern brings its own sender, so a message without one goes
  from it; the message's or the connection's `from` replaces it (code 440 when the pattern does
  not take it).
- **Scheduled**: `sendAt` is `start_time`, at most 14 days ahead, rounded up to the minute, on
  Kyiv's clock with its offset (`2027-01-11T10:00:00+02:00`). The documentation takes "many ISO
  formats" and names no time zone for it (the webhooks use Kyiv's), so this form is the same moment
  whether TurboSMS reads the offset or not.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                      | `field`    |
  | ----------------------------------------------------------------------------------------- | ---------- |
  | a text without a sender, or a phone number as the sender: TurboSMS takes an alpha name    | `from`     |
  | a text of more than 1521 characters, or 661 in Unicode (10 parts)                         | `text`     |
  | a `template` whose id is no integer, or a variable other than `1` to `8`                  | `template` |
  | more than 5000 recipients                                                                 | `to`       |
  | a `validityMs`: `ttl` is only Viber's, `hybrid_ttl` only for an SMS after a Viber message | `validity` |
  | a `sendAt` more than 14 days ahead                                                        | `send-at`  |

- **Dropped**: `reference` and `tags`. `sequence_id` is no reference: TurboSMS answers the result
  of an earlier request with the same one and does not send, so the driver never fills it.
- **Answer**: always HTTP 200 with a `response_code`; `0` and `800` to `803` are a request that was
  taken. `response_result` holds an entry per recipient, matched by its `phone`: a `message_id`, or
  a code of its own, the `reason` of a refused result (`404` for the stop list). When every
  recipient was refused the send fails with the class of the first one's code. A recipient without
  an entry, or taken without a `message_id`, has the reason `not-answered`: its message may have
  gone, so do not send it again blindly. When none was accepted and one is `not-answered`, the send
  fails with `SmsProviderError` and every recipient is `unknown`; the answer is in the error's
  sensitive params.
- **Time limit**: TurboSMS advises against a timeout on a send, since it finishes every request it
  got. A send that runs out of `callTimeoutMs` fails with `SmsTimeoutError`, its recipients
  `unknown`: never send again blindly. With up to 5 recipients and no `sendAt` it answers only
  after sending; raise `callTimeoutMs` for large lists.
- No retries (`retry: false`). TurboSMS refuses the same message within 90 seconds (`427`).

## Delivery reports

`report` reads the webhook events TurboSMS posts, set up in the account under "Вебхуки" with the
event `DLR_SMS_API`, a secret security key (`reportSecret`) and the format: choose JSON (a
url-encoded form with `data[...]` fields is read too, a multipart one is not). Answer `200`;
anything else is tried again for about 4.5 hours.

The `signature` of an event is the SHA1 of the secret key followed by the event's `id`, checked in
constant time. **It covers only the `id`, not the status**: give TurboSMS an `https` address, and
the login and password of HTTP Basic its form offers when the event decides something that matters.

An event answers one report: `message_id` (the `messageId` of the recipient's result), `status`,
`error_code` as the reason (the status itself without one) and `dlr_date`, on Kyiv's clock, as `at`
in UTC (left out in the hour that comes twice when summer time ends). It names no number, so there
is no `to`. `DELIVRD` and `READ` are `delivered`, `EXPIRED` `expired`, `UNDELIV` `failed`,
`REJECTD` `rejected`, any other `unknown`. Another type of event (Viber, SMPP, SOAP, SQL) is
checked and answers no report.

## Errors

The `response_code` first, then the status (`classOfStatus` of the base); the code is the `reason`:

| TurboSMS                                                                                                                                                                                       | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `103`, `105`, `301` (the key), `106` (a blocked user), `400`, `401`, `434` (the sender), `406` (a country the account may not send to); 401, 403                                               | `SmsAuthenticationError` |
| `203` (balance), `428` (too many to one recipient), `436`, `437`, `438` (the limits of the IP address); 429                                                                                    | `SmsQuotaError`          |
| `305` (a number that is not recognized)                                                                                                                                                        | `SmsInvalidNumberError`  |
| `104`, `200` to `202`, `300`, `302` to `304`, `321`, `322`, `403`, `404` (stop list), `405`, `407`, `411` to `413`, `421`, `427` (the same message), `439` to `441`, `443`, `502`; another 4xx | `SmsRejectedError`       |
| HTTP 502, 503; TurboSMS not reached                                                                                                                                                            | `SmsUnavailableError`    |
| HTTP 408, 504; the client's or the call's time limit                                                                                                                                           | `SmsTimeoutError`        |
| `503` (the SMS could not be sent), `9000` to `9999`, any other code; another 5xx; an answer that leaves a recipient out                                                                        | `SmsProviderError`       |

Relied on: [the HTTP API](https://turbosms.ua/ua/api.html) and
[the webhooks](https://turbosms.ua/ua/callback.html) (in Ukrainian), read 2026-12-28. Left open by
them: the time zone of `start_time`, the form of the SHA1 (read as hex) and the kind of its form
body.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_TURBOSMS_TOKEN=<the authentication key of the account> \
SMS_TURBOSMS_FROM=<an active sender> \
SMS_TURBOSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

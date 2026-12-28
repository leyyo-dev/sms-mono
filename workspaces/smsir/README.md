<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                   ░██

 ░███████ ░█████████████  ░███████ ░██░██░████
░██       ░██   ░██   ░██░██       ░██░███
 ░███████ ░██   ░██   ░██ ░███████ ░██░██
       ░██░██   ░██   ░██       ░██░██░██
 ░███████ ░██   ░██   ░██ ░███████ ░██░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsir
🟩 iran
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsir

The [SMS.ir](https://sms.ir) driver of the Leyyo SMS senders: the REST API v1 (`POST /send/bulk`) of
the Iranian provider through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSIR_CONFIG, SmsSmsir } from '@leyyo/sms-smsir';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsir.configure(SMS_SMSIR_CONFIG); // `main`, SMS_SMSIR_*
```

A verification code, through a template of the panel:

```ts
await sms.send({ to: '+989120000001', template: { id: '123456', data: { CODE: '852596' } } });
```

| Option          | `SMS_SMSIR_*`     | Default                 | What it is                                                                                                   |
| --------------- | ----------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                | an API key of the developer page of the panel, sent as `X-API-KEY`                                           |
| `lineNumber`    | `LINE_NUMBER`     | none: only templates    | the line the texts go from, digits only (`30004505000017`)                                                   |
| `baseUrl`       | `BASE_URL`        | `https://api.sms.ir/v1` | the address of the API with its version: a proxy, a test                                                     |
| `insecure`      | `INSECURE_REASON` | none                    | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                     | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSIR_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty key stops the connect
(`leyyo.sms.smsir.missing-credentials`), as a line that is no number of at most 15 digits does
(`leyyo.sms.smsir.wrong-line-number`). There is no `from`: a line of SMS.ir (`30004505000017`) is no sender
of the base, so another line is another connection. The client sends no
correlation id, no baggage and no `Authorization`. `connectTimeoutMs` is not used: opening makes no
call.

A **Sandbox** key of the panel takes the same calls at the same address and sends nothing real; its
only template is `123456`, with the value `CODE`. A key may be limited to IP addresses in the panel
(error 12 from another one).

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credit (`GET /credit`), which proves the key and
  sends nothing.
- **A text** goes as one call (`POST /send/bulk`) to at most 100 recipients
  (`SMS_SMSIR_MAX_RECIPIENTS`). JSON body: `lineNumber`, `messageText`, `mobiles` and
  `sendDateTime` (`sendAt` in Unix time, UTC, whole seconds, rounded up).
- **A template** goes through `POST /send/verify`, one recipient per call, at most 4 at a time
  (`deliverEach`): `mobile`, `templateId` (its number in the panel) and `parameters`, the names and
  values of `data`. SMS.ir sends it from a service line of its own, which also reaches numbers that
  block advertising messages, so no line is needed.
- **Numbers**: Iranian mobile numbers only, sent without the country code (`9120000001`). The
  documentation shows no other number and does not say whether SMS.ir sends abroad.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                               | `field`    |
  | -------------------------------------------------------------------------------------------------- | ---------- |
  | a `from`; a text on a connection without `lineNumber`                                              | `from`     |
  | a number that is no Iranian mobile (`+989` and 9 digits); a text to more than 100 recipients       | `to`       |
  | a template whose id is no number, without values, or with a value of more than 25 characters       | `template` |
  | a `sendAt` less than one hour or more than 365 days ahead, or with a template (it is sent at once) | `send-at`  |
  | a `validityMs`: the API has no validity                                                            | `validity` |

- **Dropped**: `reference` and `tags`; the API has no field for them.
- **Answer of a text**: `packId` is the `messageId` of the send (a scheduled one is
  cancelled with it until 3 minutes before, `DELETE /send/scheduled/{packId}` through `native`).
  `messageIds` names no number, but SMS.ir documents one entry per number that corresponds to it, so
  the entries are read in the order sent: an id is accepted, `0` is refused as `blacklisted`, `null`
  as `invalid-number-or-text` (a wrong number or a text that is too long; SMS.ir does not say
  which). A list of another length says nothing about anyone: the send fails with
  `SmsProviderError` and every recipient is `unknown`. One entry of another form beside an accepted
  one has the reason `not-answered`: its message may have gone, so do not send it again blindly.
- **Parts and encoding**: the API has no field for the encoding, documents no longest text and
  answers only a cost, so `segments` is the count of the base.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. SMS.ir documents no delivery webhook; the state of a message is
read by its id (`GET /send/{messageId}`), which the driver does not do.

## Errors

The status code of the answer (`status`) first, also in a `200`, then the HTTP status
(`classOfStatus` of the base). The code is the `reason` of the error and of a refused recipient:

| SMS.ir code                                                                                                                                                                                                   | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `10`, `11` (key), `12` (IP address), `13`, `14` (account), `119` (the plan has no custom templates), `123` (the line must be activated); 401, 403                                                             | `SmsAuthenticationError` |
| `104` (mobile number)                                                                                                                                                                                         | `SmsInvalidNumberError`  |
| `101` (line), `103` (empty text), `105` to `108` (counts), `109` (send time), `110`, `111`, `112`, `113` (template), `114` (value too long), `115` (blacklist), `116`, `117` (text not approved); another 4xx | `SmsRejectedError`       |
| `20` (too many requests), `102` (credit), `118` (too many messages); 429                                                                                                                                      | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                                                                         | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                               | `SmsTimeoutError`        |
| `0` (a problem in the system), another code in a `200`; another 5xx; an answer without a code or an id                                                                                                        | `SmsProviderError`       |

Relied on: the [SMS.ir REST documentation](https://sms.ir/rest-api/) (in Persian: "ارسال گروهی",
"ارسال VERIFY", "دریافت مقدار اعتبار فعلی", "Sandbox", "جدول کدهای وضعیت"), read 2026-12-28.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Iranian numbers of the tests (`+98 912 000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSIR_API_KEY=<an API key of the panel> \
SMS_SMSIR_LINE_NUMBER=<a line of the account> \
SMS_SMSIR_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

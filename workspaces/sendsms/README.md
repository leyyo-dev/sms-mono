<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                     ░██
                                     ░██
 ░███████  ░███████ ░████████  ░████████ ░███████ ░█████████████  ░███████
░██       ░██    ░██░██    ░██░██    ░██░██       ░██   ░██   ░██░██
 ░███████ ░█████████░██    ░██░██    ░██ ░███████ ░██   ░██   ░██ ░███████
       ░██░██       ░██    ░██░██   ░███       ░██░██   ░██   ░██       ░██
 ░███████  ░███████ ░██    ░██ ░█████░██ ░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sendsms
🟩 romania
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sendsms

The [SendSMS.ro](https://www.sendsms.ro) driver of the Leyyo SMS senders: the REST API of sendSMS
Hub (`POST /v1/messages`) of the Romanian provider through `HttpClient` of `@leyyo/http`, without
an SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SENDSMS_CONFIG, SmsSendsms } from '@leyyo/sms-sendsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSendsms.configure(SMS_SENDSMS_CONFIG); // `main`, SMS_SENDSMS_*
```

| Option          | `SMS_SENDSMS_*`   | Default                  | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                 | an API key of sendSMS Hub (`ss_live_...`) with the right `messages:sms:send`, sent as Bearer                 |
| `from`          | `FROM`            | none                     | the approved sender of the messages that give none (`1898`, `Info.SMS`, your own)                            |
| `reportSecret`  | `REPORT_SECRET`   | none                     | the signing secret of the webhook endpoint (`whsec_...`), checked by `report`                                |
| `baseUrl`       | `BASE_URL`        | `https://app.sendsms.ro` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SENDSMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.sendsms.missing-credentials`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call.

## Which API

SendSMS has two APIs. The driver uses the newer one, the "Multi-Channel API" of sendSMS Hub: the key
goes in a header, every error has a code, and webhooks are signed. The older JSON API
(`https://api.sendsms.ro/json`) is not used: it takes the user name and the password (or its own API
key) only in the address, where proxies and access logs keep them, and its delivery reports are
unsigned. A user name, password or API key of the older API does not work here; make a key in the
console of sendSMS Hub, under "API Keys".

A test key (`ss_test_...`) runs every check and sends nothing; its messages are accepted with an id
that starts with `sb_`.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the description of the key (`GET /v1`), which proves
  the key and sends nothing; it does not check that the key may send SMS.
- **One recipient per call**, at most 4 at a time (`deliverEach`); the API takes one number.
- **JSON body**: `channel` (`sms`), `sender_id`, `recipient` (E.164), `body` and, with a `reference`
  or tags, `metadata` (`{ reference, tags }`), which SendSMS keeps with the message and shows on its
  reads. `shorten_urls`, `short`, `add_unsubscribe_link` and `force_gsm7` are not sent.
- **`Idempotency-Key`**: a new UUID per call. The driver never sends a message twice; the key only
  guards a resend lower in the stack (a proxy).
- **Sender**: required, and approved on the account for the country of the recipient. The included
  `1898` and `Info.SMS` send only to Romania. `.` is taken beside letters, digits and spaces.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                         | `field`    |
  | ------------------------------------------------------------ | ---------- |
  | a `template`: the API has none for SMS                       | `template` |
  | a text of more than 8000 characters (`SMS_SENDSMS_MAX_TEXT`) | `text`     |
  | no sender, or a phone number as the sender                   | `from`     |
  | a `sendAt`: the API sends at once                            | `send-at`  |
  | a `validityMs`: the API has no validity                      | `validity` |

- **Answer**: `id` is the `messageId`, `parts` the `segments`. The status `queued`, `sent`,
  `delivered` or `sandbox` is accepted; `failed` or `undelivered` is refused with the `error_code`,
  else the status, as the reason. An answer without an id or a known status fails with
  `SmsProviderError` and leaves the recipient `unknown`: its message may have gone, so do not send
  it again blindly.
- **Encoding**: SendSMS picks it from the text; one character outside GSM-7 (`ș`, an emoji) makes
  the whole text UCS-2.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the webhook event `message.status` of an SMS. Make the endpoint on the Webhooks page
of the console (an `https://` address on port 443) and give its secret, shown once, as
`reportSecret` (`SMS_SENDSMS_REPORT_SECRET`); without it `report` is a developer error
(`leyyo.sms.sendsms.no-report-secret`).

- **Signature**: `X-SendSMS-Signature` (`t=<unix>,v1=<hex>`) is the HMAC-SHA256 of `<t>.<body>` under
  the secret, over the exact bytes; a time more than 5 minutes off is refused. For 24 hours after
  "Rotate secret" it carries two signatures, and one that matches is enough.
- **Report**: `messageId` is `data.id`, `to` the recipient, `at` the time of the delivery receipt
  (`dlr_received_at`), else of the event. `delivered` is `delivered`; `undelivered` and `failed` are
  `failed`, with the `error_code`, else the status, as the reason. SendSMS sends only these final
  statuses. The words of `error_message` come from a carrier and are left out.
- Another event (`ping` of the Test button, `message.received`) or channel is checked and answers no
  report.
- A delivery may come twice (`X-SendSMS-Delivery` is the same then), and after a failure some
  hours late.

## Errors

The code of the answer (`error`) first, also in a `200`, then the status (`classOfStatus` of the
base, 402 as `SmsQuotaError`). The `reason` is the code:

| SendSMS code                                                                                                                                                                                                                                                                                            | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `invalid_key`, `missing_scope`, `key_unusable`, `policy_denied` (the key's own policy), `account_suspended`, `channel_not_active`; another 401, 403                                                                                                                                                     | `SmsAuthenticationError` |
| `invalid_phone_number`                                                                                                                                                                                                                                                                                  | `SmsInvalidNumberError`  |
| `validation_error`, `message_too_long`, `sender_not_allowed` (for the country of the recipient), `recipient_blocklisted` (sent STOP), `price_not_configured` (no price for the destination), `delivery_failed` (refused by the network), `invalid_idempotency_key`, `idempotency_conflict`; another 4xx | `SmsRejectedError`       |
| `out_of_credit`, `insufficient_funds`, `budget_exceeded` (the account's own monthly budget), `rate_limit_exceeded`, `rate_limited_key`, `too_many_attempts` (failed authentications); another 402, 429                                                                                                  | `SmsQuotaError`          |
| `idempotency_unavailable`; another 502, 503; not reached                                                                                                                                                                                                                                                | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                                                                         | `SmsTimeoutError`        |
| `internal_error`, `idempotency_in_progress`, another code in a `200`; another 5xx; an answer without an id                                                                                                                                                                                              | `SmsProviderError`       |

An authentication or a quota error stops the send: the recipients not tried yet are `unsent`.
SendSMS suspends a key after 10 refusals of `policy_denied` or `missing_scope` in 10 minutes.

Relied on: the "Multi-Channel API" of the [SendSMS API documentation](https://www.sendsms.ro/api/)
and the guides of sendSMS Hub it points to
([sending messages](https://app.sendsms.ro/help/guides/api-messages),
[errors and limits](https://app.sendsms.ro/help/guides/api-errors),
[webhooks](https://app.sendsms.ro/help/guides/api-webhooks),
[API keys](https://app.sendsms.ro/help/guides/api-keys)), read 2026-12-28. The guides name the
network's refusals "`delivery_failed` etc." without the others; another code with a 502 is read as
`SmsUnavailableError`, its recipient `unknown`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Romanian numbers of the tests (`+40 700 000 00x`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SENDSMS_API_KEY=<the API key of sendSMS Hub> \
SMS_SENDSMS_FROM=<an approved sender> \
SMS_SENDSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

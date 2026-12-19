<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██                ░██
░██                ░██
░██    ░██░██████  ░██ ░███████ ░██    ░██░██░████░██████
░██   ░██      ░██ ░██░██    ░██░██    ░██░███         ░██
░███████  ░███████ ░██░█████████░██    ░██░██     ░███████
░██   ░██░██   ░██ ░██░██       ░██   ░███░██    ░██   ░██
░██    ░██░█████░██░██ ░███████  ░█████░██░██     ░█████░██
                                       ░██
                                 ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 kaleyra
🟩 india
🟩 europe
🟩 singapore
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-kaleyra

The [Kaleyra](https://www.kaleyra.com) (now part of Tata Communications) driver of the Leyyo SMS
senders: `POST /v1/{SID}/messages` of the Kaleyra.io SMS API through `HttpClient` of
`@leyyo/http`, the API key in the `api-key` header. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { smses } from '@leyyo/sms';
import { SMS_KALEYRA_CONFIG, SmsKaleyra } from '@leyyo/sms-kaleyra';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsKaleyra.configure(SMS_KALEYRA_CONFIG); // `main`, SMS_KALEYRA_*

await smses.get().send({ to: '+12025550142', text: 'Your bike waits at the branch.' });
```

| Option              | `SMS_KALEYRA_*`       | Default       | What it is                                                                                                   |
| ------------------- | --------------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `sid`               | `SID`                 | required      | the SID of the account (Developers, API keys), in the path of every call                                     |
| `apiKey`            | `API_KEY`             | required      | an API key of the account, sent in the `api-key` header                                                      |
| `region`            | `REGION`              | `sg`          | the pod of the account: `sg` (`api.kaleyra.io`), `in` (`api.in.kaleyra.io`), `eu` (`api.eu.kaleyra.io`)      |
| `baseUrl`           | `BASE_URL`            | the region's  | the address of the API (a proxy, a test)                                                                     |
| `insecure`          | `INSECURE_REASON`     | none          | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`              | `FROM`                | none          | the sender id of the messages that give none; Kaleyra needs one                                              |
| `messageType`       | `MESSAGE_TYPE`        | the account's | `type`, the route: `OTP`, `TXN`, `TXND`, `MKT` in India, `OTP` or `DEFAULT` elsewhere                        |
| `callbackProfileId` | `CALLBACK_PROFILE_ID` | none          | `callback_profile_id`: the callback profile that calls back with the delivery reports                        |
| `reportSecret`      | `REPORT_SECRET`       | none          | the secret of the address of the delivery reports (`?secret=`)                                               |
| `callTimeoutMs`     | `CALL_TIMEOUT_MS`     | 1 minute      | one send; also the client's limit; `0` for none                                                              |
| `eager`             | `EAGER`               | off           | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_KALEYRA_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`sid`, `apiKey`, `region` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty
SID or API key stops the connect (`leyyo.sms.kaleyra.missing-credentials`), as does a region other
than `sg`, `in` and `eu` (`leyyo.sms.kaleyra.invalid-region`). The client sends no correlation id,
no baggage and no `Authorization` header. `connectTimeoutMs` is not used: opening makes no call,
nor does `ping` (it only checks that the connection is open; the API has no free call in its
docs).

## How it sends

- **One request per message**, JSON: `to` (every recipient in E.164, comma separated),
  `sender` (`from`), `type` (`messageType`, when set), `body` (the text), `unicode: "1"` for a
  text that needs UCS-2 (else Kaleyra's `AUTO`), `template_id` and `template_data` (a template),
  `time` (`sendAt` as `YYYY-MM-DDTHH:MM:SS+00:00`), `ref_custom` (`[reference]`) and
  `callback_profile_id`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                            | `field`    |
  | ----------------------------------------------------------------------------------------------- | ---------- |
  | no sender: Kaleyra has no default sender (`E413`)                                               | `from`     |
  | more recipients than the route takes: `OTP` 1 (`E404`), `TXN` 100 (`E405`), else 5,000 (`E414`) | `to`       |
  | a text over 4,000 characters (`E401`)                                                           | `text`     |
  | a template off the IN pod (the API sends templates there only), or a value over 30 characters   | `template` |
  | a `validityMs`: the API has no validity                                                         | `validity` |
  | a `sendAt` more than 90 days ahead (`E402`: at most three months)                               | `send-at`  |

- **Dropped**: `tags` (the API keeps none), and a `reference` over 50 characters (`ref_custom`
  takes entries of at most 50); Kaleyra returns `ref_custom` in its callbacks.
- **Answer**: `{ "id": ..., "data": [{ "message_id": ..., "recipient": ... }], ... }`; `id` is the
  message's `messageId` (the batch), `message_id` the recipient's. A recipient is found in `data`
  by its digits (Kaleyra writes it without `+`), else by its position when `data` lists every
  recipient; one `data` does not list is refused (`not-answered`), and when none is listed the
  send fails with `SmsRejectedError`. An answer with an `id` but no `data` accepts every
  recipient. An answer without an `id` fails with the class of its `code`, else
  `SmsProviderError`.
- **Schedule**: Kaleyra takes a `time` from 5 to 15 minutes ahead (its docs say both) up to three
  months; a nearer one is refused by Kaleyra (`E402`, `SmsRejectedError`), not by the driver.
- **India (DLT)**: the IN pod needs a registered template; a message gives `template` (its
  `template_id` and `template_data`) there. A text without a DLT template is Kaleyra's to refuse.
- **Parts**: the answer gives none, so `segments` are the base's count.
- The older v4 API (`api-alerts.kaleyra.com`) is not used. No retries (`docs/design.md`).

## Delivery reports

`report` reads the callbacks of a callback profile (Kaleyra.io, Settings, Callback Profiles; its
id in `callbackProfileId`): a JSON body (one object or a list of them), a form body (`Form Data`,
`URL Encoded`), or the query of a `GET`, with the dynamic variables the profile picked; pick at
least `message_id` (or `id`), `recipient`, `status`, `status_trace`, `description` and
`status_time`. Give the profile's endpoint with `?secret=<reportSecret>`
(`SMS_KALEYRA_REPORT_SECRET`), since Kaleyra signs no callback.

The `messageId` is `message_id` (the recipient's id of a send), `to` is `recipient`; `status`
(any case) `Delivered` is `delivered`, `SENT`, `Sent - No DLR` and `SUBMITTED` `sent`, `NOT-SENT`
`rejected`, `Undelivered` and `FAILED` `failed` (`expired` with the status trace `EXPIRED`), any
other `unknown`. The reason is `status_trace`, else `description`, else the status. `status_time`
is the time when it carries its zone (`2026-12-18 08:55:50+00:00`); without one it is left out.
An encrypted profile is not read.

## Errors

The `code` of an error answer first (in a `200` or another status), then the status
(`classOfStatus` of the base); an error in a `200` with an unknown code is `SmsRejectedError`:

| Kaleyra code                                                                                                                | Error                    |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `E418` (a sender the account does not have); 401, 403                                                                       | `SmsAuthenticationError` |
| `E907` (no recipient)                                                                                                       | `SmsInvalidNumberError`  |
| `E106`, `E107`, `E401`, `E402`, `E404`, `E405`, `E413`, `E414`, `E425`, `E601`, `E604`, `E606`, `E607`, `E622`; another 4xx | `SmsRejectedError`       |
| `E110` (a low balance, sent as 401); 429                                                                                    | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                       | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                             | `SmsTimeoutError`        |
| another 5xx; a `200` without an `id` or a `code`                                                                            | `SmsProviderError`       |

Relied on, read 2026-12-18:
[Send your first SMS](https://developers.kaleyra.io/docs/send-your-first-sms) (pods, endpoint,
`api-key` header, the body, the answer and the error answer),
[Send SMS to multiple numbers using POST](https://developers.kaleyra.io/reference/api-reference-send-sms-to-multiple-numbers-using-post)
(comma-separated `to`), [SMS error codes](https://developers.kaleyra.io/docs/sms-error-codes),
[SMS callback](https://developers.kaleyra.io/docs/sms-callback),
[SMS API: callback request using callback profiles](https://developers.kaleyra.io/docs/sms-api-callback-request-using-callback-profiles),
[Create SMS callback profiles using dynamic variables](https://developers.kaleyra.io/docs/create-callback-profile-for-sms)
and [SMS status and status trace codes](https://developers.kaleyra.io/docs/sms-status-and-status-trace-codes).
The docs give no HTTP status of a success, no limit of recipients without a route, no answer of a
send to several numbers and no result per recipient in it; they disagree on whether `type` is
required and on the shortest schedule (5 or 15 minutes).

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_KALEYRA_SID=<the SID> \
SMS_KALEYRA_API_KEY=<an API key> \
SMS_KALEYRA_FROM=<a sender id of the account> \
SMS_KALEYRA_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_KALEYRA_REGION` sets the pod, `SMS_KALEYRA_MESSAGE_TYPE` the route.

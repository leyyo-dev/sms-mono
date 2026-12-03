<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██    ░██ ░███████ ░████████  ░██████  ░████████ ░███████
░██    ░██░██    ░██░██    ░██      ░██░██    ░██░██    ░██
 ░██  ░██ ░██    ░██░██    ░██ ░███████░██    ░██░█████████
  ░██░██  ░██    ░██░██    ░██░██   ░██░██   ░███░██
   ░███    ░███████ ░██    ░██ ░█████░██░█████░██ ░███████
                                              ░██
                                        ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 vonage
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-vonage

The [Vonage](https://www.vonage.com) driver of the Leyyo SMS senders: `POST /sms/json` of its SMS
API through `HttpClient` of `@leyyo/http`, without Vonage's SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_VONAGE_CONFIG, SmsVonage } from '@leyyo/sms-vonage';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsVonage.configure(SMS_VONAGE_CONFIG); // `main`, SMS_VONAGE_*
```

| Option            | `SMS_VONAGE_*`      | Default                  | What it is                                                                                                   |
| ----------------- | ------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`          | `API_KEY`           | required                 | the API key of the account, the user of Basic                                                                |
| `apiSecret`       | `API_SECRET`        | required                 | the API secret, the password of Basic                                                                        |
| `callback`        | `CALLBACK`          | the dashboard's webhook  | where Vonage posts the delivery receipts (`callback`)                                                        |
| `statusReportReq` | `STATUS_REPORT_REQ` | Vonage's (`true`)        | whether Vonage sends delivery receipts (`status-report-req`)                                                 |
| `messageClass`    | `MESSAGE_CLASS`     | none                     | the data coding scheme, 0 (flash) to 3 (`message-class`)                                                     |
| `accountRef`      | `ACCOUNT_REF`       | none                     | the sub-account the messages are billed to (`account-ref`)                                                   |
| `entityId`        | `ENTITY_ID`         | none                     | the regulatory entity id, e.g. India's DLT (`entity-id`)                                                     |
| `contentId`       | `CONTENT_ID`        | none                     | the regulatory content id, e.g. India's DLT (`content-id`)                                                   |
| `baseUrl`         | `BASE_URL`          | `https://rest.nexmo.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`        | `INSECURE_REASON`   | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`            | `FROM`              | none                     | the sender of the messages that give none                                                                    |
| `callTimeoutMs`   | `CALL_TIMEOUT_MS`   | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`           | `EAGER`             | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_VONAGE_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `apiSecret`, `accountRef`, `entityId` and `baseUrl` are sealed. An empty key or secret
stops the connect (`leyyo.sms.vonage.missing-credentials`), as does a `messageClass` outside 0 to
3 (`leyyo.sms.vonage.invalid-message-class`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

## Why the SMS API

Vonage has two ways to send an SMS: the SMS API (`rest.nexmo.com/sms/json`) and the newer
Messages API (`api.nexmo.com/v1/messages`, SMS beside MMS, RCS and WhatsApp). Vonage recommends
the Messages API for new integrations and keeps supporting the SMS API; it is not deprecated
(read 2026-11-21). The driver takes the SMS API because it answers what the Messages API does not:
the parts of a message (`message-count`, an id per part) and a status per part in the answer, with
`message-class` and `account-ref`; and it needs no Vonage Application, only the key and secret.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **Authentication**: Basic of the API key and secret, in the `Authorization` header. The key and
  secret are never sent in the body or the query (Vonage deprecates query authentication; sms-t324).
  Signed requests (`sig`) are not made.
- **One recipient per call**: `to` is one number, so a message to several goes as several calls,
  four at a time (`deliverEach` of the base). A number Vonage refuses (barred, deactivated, an
  unknown prefix) is a refused result with its error class as `reason`; any other error (a wrong
  key, no credit) stops the send; when every number is refused the first error is thrown.
- **Form** (`application/x-www-form-urlencoded`): `from` (the message's or the connection's sender;
  a phone number without `+`), `to` (without `+`), `text`, `type` (`unicode` when the text needs
  UCS-2, else `text`), `ttl` (`validityMs`), `client-ref` (`reference`), `callback`,
  `status-report-req`, `message-class`, `account-ref`, `entity-id`, `content-id`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                               | `field`    |
  | ------------------------------------------------------------------ | ---------- |
  | no sender: Vonage has no default one                               | `from`     |
  | a `template`: the SMS API has none                                 | `template` |
  | a `sendAt`: the SMS API sends at once                              | `send-at`  |
  | a `validityMs` under 20 seconds or over 7 days (`ttl`'s range, ms) | `validity` |

- **Dropped**: `tags`; a `reference` over 100 characters (the length of `client-ref`).
- **Answer**: always HTTP 200, with `message-count` and one entry per part. Every part with status
  `"0"`: the `message-id` of the first part is the recipient's `messageId` and `message-count` its
  `segments`. A non-zero status of any part fails that recipient with the class below.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the delivery receipts of the SMS API (a JSON body, or the query of a GET), checked
by the secret of their address: give Vonage the callback address with `?secret=<reportSecret>`
(`SMS_VONAGE_REPORT_SECRET`). Signed receipts (`sig`) come only on request to Vonage and are not
checked yet. `msisdn` is the recipient; `accepted` and `buffered` are `sent`; a non-zero
`err-code` is the reason; `message-timestamp` (UTC) is `at`.

## Errors

The `status` of the answer first, then the HTTP status (`classOfStatus` of the base):

| Vonage `status`                                                                                                                                                                  | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 4 (invalid credentials), 8 (account suspended), 11 (not enabled for HTTP), 14 (signature), 15 (sender not allowed), 29 (demo account, destination not whitelisted), 32; 401, 403 | `SmsAuthenticationError` |
| 6 (unknown number prefix), 33 (number deactivated)                                                                                                                               | `SmsInvalidNumberError`  |
| 2 (missing parameter), 3 (invalid parameter), 7 (number barred), 12 (too long), 17 (blocked), 22 (network code), 23 (callback); another 4xx                                      | `SmsRejectedError`       |
| 1 (throttled), 9 (no credit), 10 (too many connections); 429                                                                                                                     | `SmsQuotaError`          |
| 502, 503; Vonage not reached                                                                                                                                                     | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                  | `SmsTimeoutError`        |
| 5 (internal error), another status; another 5xx; an answer without a `message-id`                                                                                                | `SmsProviderError`       |

Relied on: [the SMS API reference](https://developer.vonage.com/en/api/sms) (`POST /sms/json`,
Basic authentication, `from`, `to` of 7 to 15 digits, `type`, `ttl` of 20,000 to 604,800,000 ms,
`client-ref` up to 100 characters, `callback`, `status-report-req`, `message-class` 0 to 3,
`account-ref`, `entity-id`, `content-id`, the answer and the error codes),
[signing requests](https://developer.vonage.com/en/getting-started/concepts/signing-messages) and
[the migration to the Messages API](https://developer.vonage.com/en/messages/guides/sms-migration-to-messages)
(the SMS API stays supported), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_VONAGE_API_KEY=<API key> \
SMS_VONAGE_API_SECRET=<API secret> \
SMS_VONAGE_FROM=<a Vonage number or sender id of the account> \
SMS_VONAGE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

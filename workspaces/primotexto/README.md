<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                  ░██                           ░██                        ░██
                                                ░██                        ░██
░████████ ░██░████░██░█████████████  ░███████░████████░███████░██    ░██░████████░███████
░██    ░██░███    ░██░██   ░██   ░██░██    ░██  ░██  ░██    ░██░██  ░██    ░██  ░██    ░██
░██    ░██░██     ░██░██   ░██   ░██░██    ░██  ░██  ░█████████ ░█████     ░██  ░██    ░██
░███   ░██░██     ░██░██   ░██   ░██░██    ░██  ░██  ░██       ░██  ░██    ░██  ░██    ░██
░██░█████ ░██     ░██░██   ░██   ░██ ░███████    ░████░███████░██    ░██    ░████░███████
░██
░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 primotexto
🟩 france
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-primotexto

The [Primotexto](https://www.primotexto.com) (France) driver of the Leyyo SMS senders:
`POST /v2/notification/messages/send` of its REST API through `HttpClient` of `@leyyo/http`, without
an SDK, the API key of the account in the header `X-Primotexto-ApiKey`. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_PRIMOTEXTO_CONFIG, SmsPrimotexto } from '@leyyo/sms-primotexto';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsPrimotexto.configure(SMS_PRIMOTEXTO_CONFIG); // `main`, SMS_PRIMOTEXTO_*
```

| Option               | `SMS_PRIMOTEXTO_*`     | Default                      | What it is                                                                                                     |
| -------------------- | ---------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `apiKey`             | `API_KEY`              | required                     | the API key of the account, generated in the Primotexto interface                                              |
| `messageType`        | `MESSAGE_TYPE`         | `notification`               | `notification` (transactional) or `marketing`; see below                                                       |
| `from`               | `FROM`                 | none                         | the sender of the messages that give none, 3 to 11 letters and digits; a short code of Primotexto when missing |
| `campaignName`       | `CAMPAIGN_NAME`        | none                         | the pool the messages are grouped in, for its statistics                                                       |
| `category`           | `CATEGORY`             | none                         | the tag of the pool, the search key of its statistics and blacklists                                           |
| `shouldReplaceChars` | `SHOULD_REPLACE_CHARS` | off                          | send a text with characters outside GSM-7 although Primotexto replaces them                                    |
| `reportSecret`       | `REPORT_SECRET`        | none                         | the secret of the address of the webhook, `?secret=`, checked by `report`                                      |
| `baseUrl`            | `BASE_URL`             | `https://api.primotexto.com` | the address of the API: a proxy, a test                                                                        |
| `insecure`           | `INSECURE_REASON`      | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback   |
| `callTimeoutMs`      | `CALL_TIMEOUT_MS`      | 1 minute                     | one send; also the client's limit; `0` for none                                                                |
| `eager`              | `EAGER`                | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                  |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_PRIMOTEXTO_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.primotexto.missing-credentials`). The key goes only in its header, never in
an address. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used:
opening makes no call.

## Notification or marketing

Primotexto keeps the two apart, and strictly forbids marketing messages on the notification
address. `messageType: 'marketing'` sends every message of the connection to
`/v2/marketing/messages/send`; use a second connection for it
(`SmsPrimotexto.named('news').configure({ ... })`). There Primotexto adds the text `STOP 36XXX` to
the messages for French numbers when a sender is set; the `segments` of the result do not count it.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the statistics of the account
  (`GET /v2/account/stats`), which proves the key and sends nothing.
- **One call per recipient**, at most 4 at a time (`deliverEach`): the API takes one `number`. An error of the account (key, credits), a
  timeout or a 5xx stops the send; the recipients not called yet are `unsent`.
- **JSON body**: `number` in E.164 (`+33…`), `message`, and `sender`, `campaignName`, `category`
  and `date` when there is one.
- **GSM-7 only**: Primotexto replaces any other character by the nearest one (`ê` goes as `e`) or
  by `?`. A text with such a character is therefore refused, unless `shouldReplaceChars` is on;
  then it goes as it was given, Primotexto replaces the characters, and `segments` counts it as
  GSM-7.
- **Scheduled**: `sendAt` is `date`, in epoch milliseconds.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                            | `field`    |
  | ------------------------------------------------------------------------------- | ---------- |
  | a sender that is not 3 to 11 letters and digits, only digits, or a phone number | `from`     |
  | a text outside GSM-7, without `shouldReplaceChars`                              | `text`     |
  | a `template`: a message is a text                                               | `template` |
  | a `validityMs`: the API has none                                                | `validity` |

- **Dropped**: `reference` and `tags`; the API has no field for them per message (`category` tags
  the whole pool).
- **Answer**: `snapshotId` is the `messageId` of the recipient. A `200` without one is no success:
  with an error code it is that error, else `SmsProviderError`, the recipient `unknown`: its message
  may have gone, so do not send it again blindly.
- A recipient Primotexto refuses (a number, a blacklist, a country) is a refused result with the
  code as its `reason`; the others go on. When every one is refused the send fails with the class of
  the first.
- No retries (`retry: false`).

## Delivery reports

`report` reads the events Primotexto posts as JSON to the webhook address of the account, set in
its settings. Primotexto signs no webhook, so the address carries a secret:
`https://<host>/sms/primotexto/reports?secret=<reportSecret>`, compared in constant time. Another
one, or none, is `SmsReportSignatureError` (401); a connection without `reportSecret` reads no
report (`leyyo.sms.report.no-secret`). Keep the address out of access logs.

An event answers one report: `snapshotId` as the `messageId`, the number of `contact` as `to`,
`event` as `providerStatus` and `eventDate` as `at`.

| Primotexto's `event`                                                        | Status                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `submitted` (sent, not acknowledged by the operator), `sent` (acknowledged) | `sent`                                                      |
| `delivered`                                                                 | `delivered`                                                 |
| `bounced` (a number that is not assigned), `error` (it did not arrive)      | `failed`                                                    |
| `reply`, `opened`, `unsubscribed`                                           | no report: what the recipient did, not where the message is |
| any other                                                                   | `unknown`                                                   |

## Errors

The `code` of the answer first (also in a `200`), then the status (`classOfStatus` of the base); the
code is the `reason`:

| Primotexto                                                                                                                                         | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `70` (the API is off), `72` (the key), `92` (a blocked account), `93`; 401, 403                                                                    | `SmsAuthenticationError` |
| `10`, `11` (the number), `13`, `14` (blacklisted after a bounce), `19` (a fixed line)                                                              | `SmsInvalidNumberError`  |
| `12` (unsubscribed), `20` to `23` (the sender), `30` to `32` (the text), `40`, `41`, `45`, `61`, `62`, `73`, `90`, `91` (the country); another 4xx | `SmsRejectedError`       |
| `44` (the free mode), `71` (credits), `76` (the quota); 429                                                                                        | `SmsQuotaError`          |
| 502, 503; Primotexto not reached                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                    | `SmsTimeoutError`        |
| another 5xx; a `200` without a `snapshotId`                                                                                                        | `SmsProviderError`       |

Relied on, all in French, read 2026-12-28:
[notification](https://www.primotexto.com/api/sms/notification/) and
[marketing](https://www.primotexto.com/api/sms/marketing/) messages,
[authentication](https://www.primotexto.com/api/compte/authentification),
[webhooks](https://www.primotexto.com/api/compte/webhooks),
[statuses](https://www.primotexto.com/api/sms/statut),
[error codes](https://www.primotexto.com/api/plus/code_erreurs) and
[characters](https://www.primotexto.com/api/plus/table_de_caracteres). Left open by them:

- the body of an error answer: they say it has a code, not in which field. The driver reads `code`
  at its top; when it is elsewhere, the status decides the class and there is no `reason`.
- the names of the webhook's events: only a `reply` is shown. The driver reads the states of the
  status page.
- the longest text (code `32` answers it) and how far ahead `date` may be (`41`, `62`).

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_PRIMOTEXTO_API_KEY=<the API key of the account> \
SMS_PRIMOTEXTO_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_PRIMOTEXTO_FROM` sets the sender.

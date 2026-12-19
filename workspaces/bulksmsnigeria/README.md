<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██                 ░██░██                                                   ░██                            ░██
░██                 ░██░██
░████████ ░██    ░██░██░██    ░██░███████ ░█████████████  ░███████ ░████████ ░██ ░████████ ░███████ ░██░████░██ ░██████
░██    ░██░██    ░██░██░██   ░██░██       ░██   ░██   ░██░██       ░██    ░██░██░██    ░██░██    ░██░███    ░██      ░██
░██    ░██░██    ░██░██░███████  ░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██░██    ░██░█████████░██     ░██ ░███████
░███   ░██░██   ░███░██░██   ░██       ░██░██   ░██   ░██       ░██░██    ░██░██░██   ░███░██       ░██     ░██░██   ░██
░██░█████  ░█████░██░██░██    ░██░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██ ░█████░██ ░███████ ░██     ░██ ░█████░██
                                                                                       ░██
                                                                                 ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 bulksmsnigeria
🟩 nigeria
🟩 africa
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-bulksmsnigeria

The [BulkSMSNigeria](https://www.bulksmsnigeria.com) driver of the Leyyo SMS senders:
`POST /api/v2/sms` of its REST API v2 through `HttpClient` of `@leyyo/http`, without an SDK. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_BULKSMSNIGERIA_CONFIG, SmsBulksmsnigeria } from '@leyyo/sms-bulksmsnigeria';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsBulksmsnigeria.configure(SMS_BULKSMSNIGERIA_CONFIG); // `main`, SMS_BULKSMSNIGERIA_*
```

| Option          | `SMS_BULKSMSNIGERIA_*` | Default                            | What it is                                                                                                   |
| --------------- | ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiToken`      | `API_TOKEN`            | required                           | the API token of the account, sent as a Bearer token                                                         |
| `from`          | `FROM`                 | none                               | the sender of the messages that give none; BulkSMSNigeria needs one (`from`, at most 11 characters)          |
| `gateway`       | `GATEWAY`              | BulkSMSNigeria's (`direct-refund`) | `gateway`: `direct-refund`, `international`, `corporate`, `direct-corporate` or `otp`                        |
| `callbackUrl`   | `CALLBACK_URL`         | none                               | `callback_url`: where BulkSMSNigeria posts the final status of every recipient (JSON)                        |
| `reportSecret`  | `REPORT_SECRET`        | none                               | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`             | `https://www.bulksmsnigeria.com`   | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON`      | none                               | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`      | 1 minute                           | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`                | off                                | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }`
(`SMS_BULKSMSNIGERIA_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiToken` and `baseUrl` are sealed, `apiToken` and `reportSecret` secret. An empty API token
stops the connect (`leyyo.sms.bulksmsnigeria.missing-credentials`). The client sends no
correlation id and no baggage. Opening makes no call; `ping` reads the balance
(`GET /api/v2/balance`), which checks the token and costs nothing.

## How it sends

- **One call for every recipient**: `to` is a comma-separated list of the numbers, each without
  `+` (`2348012345678`). The answer gives one `message_id`, the `messageId` of the send (its batch
  id); the results carry no id of their own, and the callbacks carry that id with the recipient.
  The docs give no limit of recipients per call.
- **Body** (JSON): `from` (the message's or the connection's sender, a number without `+`),
  `to`, `body`, `unicode: true` for a text that needs UCS-2 (without it BulkSMSNigeria converts
  special characters and strips emoji), `gateway`, `callback_url`, and the `reference` as
  `customer_reference` (it comes back in the callbacks).
- **Answer** (200): `{ status: "success", code: "BSNG-0000", data: { message_id, page_count, ... } }`;
  `page_count` is the `segments` of every recipient. A recipient listed in `skipped_recipients`
  (the corporate and OTP routes skip the networks the sender id is not approved on, and do not
  charge them) is a refused result with the reason `skipped`; when every recipient is skipped the
  send fails with `SmsRejectedError`. The shape of `skipped_recipients` is not documented: the
  driver reads numbers, or objects with `recipient`, `phone`, `number` or `to`, in `data` or at
  the top. When no recipient can take the requested route BulkSMSNigeria sends on `direct-refund`
  instead (`requested_gateway`, `route_notice` in the answer); the driver does not report it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                           | `field`    |
  | ------------------------------------------------------------------------------ | ---------- |
  | a `template`: the API has no templates                                         | `template` |
  | a `validityMs`: the request has no validity                                    | `validity` |
  | a `sendAt`: the API reference documents no scheduling field                    | `send-at`  |
  | a text over 1,530 characters (`SMS_BULKSMSNIGERIA_MAX_CHARS`)                  | `text`     |
  | no sender, or a numeric sender over 11 digits (`from` is required, 11 at most) | `from`     |

- **Dropped**: `tags` (the request takes none).
- No retries (`retry: false`). BulkSMSNigeria refuses the same text to the same recipients within
  a minute (`BSNG-2012`, `SmsRejectedError`), so a send again right after a timeout does not go
  twice within that minute; later it would. Look a send up with
  `GET /api/v2/delivery-reports?message_id=...` before sending again.

## Delivery reports

`report` reads BulkSMSNigeria's callbacks: one JSON `POST` per recipient to `callback_url`, once
its outcome is final (in-progress statuses send none). BulkSMSNigeria signs no callback, so the
callback address carries a secret, `?secret=<reportSecret>` (`checkReportSecret` of the base,
compared in constant time): give `https://<host>/<path>?secret=<value>` as `callbackUrl`. One
report per callback: `message_id`, `recipient` (with a `+` added) and `delivery_status`, read at
the top or in `data` (the copy for older integrations); a callback without `message_id` gives none.
`delivrd`, `delivered` and `success` are `delivered`; `expired` is `expired`; `rejectd` and
`rejected` are `rejected`; any other status (`undeliv`, `failed`, a new one) is `failed`, as the
docs say every other value means not delivered, with the status as the reason. BulkSMSNigeria
tries a callback up to 3 times when it gets no 2xx within 30 seconds, so a report may come twice
(key on `messageId` and `to`).

## Errors

BulkSMSNigeria's error answers carry a `BSNG-xxxx` code (`code`, and `error.code`); the code goes
first, then the status (`classOfStatus` of the base), also for an error inside a `200`. The code
is the `reason` of the error.

| BulkSMSNigeria                                                                                                  | Error                    |
| --------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `BSNG-1000`, `1001` (token), `1002` (suspended), `1003` (not verified); 401, 403                                | `SmsAuthenticationError` |
| `BSNG-2001` (invalid number), `2006` (no valid recipient)                                                       | `SmsInvalidNumberError`  |
| `BSNG-2000`, `2002`-`2005`, `2011` (sender not approved), `2012` (duplicate), `2013` (route), `4002`; other 4xx | `SmsRejectedError`       |
| `BSNG-3000` (balance), `3001`, `3002`, `4003` (rate limit); 429                                                 | `SmsQuotaError`          |
| `BSNG-4001`, `5001`; 502, 503; BulkSMSNigeria not reached                                                       | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                 | `SmsTimeoutError`        |
| `BSNG-4000`, `5000`; 500 and other 5xx; a success without `message_id`                                          | `SmsProviderError`       |

Relied on: [the BulkSMSNigeria API reference](https://www.bulksmsnigeria.com/api) (`POST /api/v2/sms`,
Bearer authentication, the fields, the gateways and `skipped_recipients`, the pages of a text, the
answer and the error envelope, `BSNG-0000`, `2002`, `2012`, `2013`, the balance, the delivery
reports and the callbacks: one per recipient, unsigned, the delivered statuses, the retries),
[the integration examples](https://bulksmsnigeria.com/integrations) (the map of the `BSNG-xxxx`
codes with their statuses, numbers with or without `+`) and
[the Postman collection](https://www.bulksmsnigeria.com/postman/BulkSMS-Nigeria-API.postman_collection.json)
(`BSNG-2011`, `BSNG-3000` answers), read 2026-12-18. The API reference says the full code list is
in the dashboard documentation, which needs an account; the codes come from the integration
examples. The docs give no sender rules beyond "at most 11 characters" (`BSNG-2004`: 3-11 letters
and digits), so the driver takes letters, digits and spaces in a sender id (`senderChars` is
empty).

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise (it waits for
an account); it prints no value:

```sh
SMS_BULKSMSNIGERIA_API_TOKEN=<API token> \
SMS_BULKSMSNIGERIA_FROM=<an approved sender id> \
SMS_BULKSMSNIGERIA_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

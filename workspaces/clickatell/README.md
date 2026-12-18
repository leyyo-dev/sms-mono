<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██░██          ░██                 ░██            ░██░██
          ░██             ░██                 ░██            ░██░██
 ░███████ ░██░██ ░███████ ░██    ░██░██████░████████░███████ ░██░██
░██    ░██░██░██░██    ░██░██   ░██      ░██  ░██  ░██    ░██░██░██
░██       ░██░██░██       ░███████  ░███████  ░██  ░█████████░██░██
░██    ░██░██░██░██    ░██░██   ░██░██   ░██  ░██  ░██       ░██░██
 ░███████ ░██░██ ░███████ ░██    ░██░█████░██  ░████░███████ ░██░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 clickatell
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-clickatell

The [Clickatell](https://www.clickatell.com) driver of the Leyyo SMS senders: `POST /v1/message`
of its One API through `HttpClient` of `@leyyo/http`, without the SDK, the API key of a One API
integration in `Authorization`. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CLICKATELL_CONFIG, SmsClickatell } from '@leyyo/sms-clickatell';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsClickatell.configure(SMS_CLICKATELL_CONFIG); // `main`, SMS_CLICKATELL_*
```

| Option          | `SMS_CLICKATELL_*` | Default                           | What it is                                                                                                   |
| --------------- | ------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`          | required                          | the API key of a One API integration with the SMS channel (the portal's integration settings)                |
| `baseUrl`       | `BASE_URL`         | `https://platform.clickatell.com` | the address of the API (a proxy, a test)                                                                     |
| `reportSecret`  | `REPORT_SECRET`    | none                              | the secret of the status callback address (`?secret=`), checked by `report`                                  |
| `insecure`      | `INSECURE_REASON`  | none                              | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`             | the integration's sender          | the sender of the messages that give none: a two-way number of the integration                               |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`  | 1 minute                          | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`            | off                               | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`, common-1660); `insecure: { reason }`
(`SMS_CLICKATELL_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty API key stops the
connect (`leyyo.sms.clickatell.missing-api-key`). Clickatell may allow only the IP addresses
approved in the account (error code `7`). The client sends no correlation id and no baggage; the
key goes in `Authorization` as it is, without a scheme. `connectTimeoutMs` is not used: opening
makes no call.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`GET /v1/balance`), a call that sends
  nothing; an answer without a balance fails with `SmsProviderError`.
- **One request per send**: `messages` holds one message per recipient (the One API takes one
  `to` per message), all with the same text, at most 100 (`SMS_CLICKATELL_MAX_RECIPIENTS`).
- **A message**: `channel: 'sms'`, `to`, `content` (the text), `from` (the sender),
  `clientMessageId` (`reference`, the same for every recipient; Clickatell returns it in the
  callbacks), `scheduledDeliveryTime` (`sendAt` as `yyyy-MM-ddTHH:mm:ssZ`, whole seconds, UTC) and
  `validityPeriod` (`validityMs` in minutes, rounded up, at least 1; Clickatell's default is 1,440).
- **Numbers**: international, without `+` (`447700900123`), for `to` and a numeric `from`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                      | `field`    |
  | ----------------------------------------------------------------------------------------- | ---------- |
  | an alphanumeric sender: `from` is a two-way number; a sender id is set on the integration | `from`     |
  | a `template`: the One API's templates are WhatsApp's                                      | `template` |
  | more than 100 recipients                                                                  | `to`       |

- **Not checked before the call**: the One API documents no limit of the schedule, the validity or
  the parts of a text; Clickatell's own error (`100`, too many parts; `23`, a wrong parameter)
  comes back as `SmsRejectedError`.
- **Dropped**: `tags` (the API keeps none).
- **Answer**: `202` when every message passed, `207` when some did not; each message has
  `apiMessageId` (its `messageId`), `accepted` and `to`. A message not accepted is a refused
  result with its error code as `reason` (`'26'`); when every recipient is refused, the send fails
  with the class of the first code. The answer has no batch id and no part count, so `segments`
  is the base's count. An answer without `messages` fails with `SmsProviderError`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the status callbacks of the One API (`POST`, JSON
`{ integrationId, integrationName, event: { messageStatusUpdate: [...] } }`), checked by the
secret of its address: set the integration's status callback URL with `?secret=<reportSecret>`
(`SMS_CLICKATELL_REPORT_SECRET`), since Clickatell signs no callback (it can add Basic credentials
or custom headers, which the driver does not read). Each update of the SMS channel is a report; its
`messageId` is the `apiMessageId` of the send, `timestamp` (milliseconds) its `at`; the callback
carries no number. Updates of another channel and other events (fallbacks, typing) are skipped.

| Clickatell status                                                                                                                                                                                         | Report      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `QUEUED`, `SCHEDULED`                                                                                                                                                                                     | `queued`    |
| `SENT_TO_SUPPLIER`                                                                                                                                                                                        | `sent`      |
| `DEVICE_ACK`, `READ`                                                                                                                                                                                      | `delivered` |
| `EXPIRED`                                                                                                                                                                                                 | `expired`   |
| `DELIVERY_FAILURE`, `ROUTING_ERROR`, `RECIPIENT_DOES_NOT_EXIST`                                                                                                                                           | `failed`    |
| `STOPPED_BY_USER`, `STOPPED_BY_ADMIN`, `EMULATED` (a sandbox number that is no test phone), `INSUFFICIENT_ACCOUNT_BALANCE`, `VOLUME_LIMIT*`, `STOP_MARKETING_MESSAGES`, `EXCESSIVE_MESSAGES_TO_RECIPIENT` | `rejected`  |
| `UNKNOWN`, any other                                                                                                                                                                                      | `unknown`   |

The status is the `reason` of every report that is not `queued`, `sent` or `delivered`. Clickatell
tries a callback again until it gets a 2xx, so one may come twice, and out of order: act on the
latest `at` of a `messageId`. `GET /v1/message/{id}` (the status of one message) is not used.

## Errors

The error code of the answer (its global `error.code`, else the first message's) first, then the
status (`classOfStatus` of the base):

| Clickatell code                                                                                                                                                                                                                                      | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `1` (wrong API key), `2`, `3` (account or integration not active), `7` (IP not approved), `28` (sandbox: no test phone), `38`, `39` (channel not active), `44`, `45` (from number suspended or not of the integration), `46`, `110`, `111`; 401, 403 | `SmsAuthenticationError` |
| `25` (invalid recipient), `27` (recipient not on the channel)                                                                                                                                                                                        | `SmsInvalidNumberError`  |
| `21`, `22`, `23`, `24`, `26` (opted out), `40`, `100` (too many parts), `101`; another 4xx (402 without a code, 404)                                                                                                                                 | `SmsRejectedError`       |
| `20` (insufficient balance), `43` (rate limit); 429                                                                                                                                                                                                  | `SmsQuotaError`          |
| `19`; 502, 503; not reached                                                                                                                                                                                                                          | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                      | `SmsTimeoutError`        |
| `18`; another 5xx; an answer without `messages`                                                                                                                                                                                                      | `SmsProviderError`       |

Relied on:
[One API reference](https://help.clickatell.com/developers-api-reference/reference/one-api)
(`POST /v1/message`, `Authorization` as an API key, the fields of a message, at most 100 messages a
request, the answers 202, 207 and 400, `GET /v1/balance`),
[Status Codes & Errors](https://help.clickatell.com/developers-documentation/channels/whatsapp-and-sms-one-api/status-codes-and-errors)
(the message statuses, the error codes and their HTTP statuses),
[One API Client Callbacks](https://help.clickatell.com/developers-api-reference/reference/one-api-client-callbacks)
(the status callback, retries until a 2xx) and
[SMS Gateway Docs](https://help.clickatell.com/developers-documentation/sms-gateway-docs) (One API is
the de facto API; the older SMS Gateway takes no new accounts), read 2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the One API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS (and reads the balance) when these are set, and is skipped
otherwise; it prints no value:

```sh
SMS_CLICKATELL_API_KEY=<the API key of a One API integration> \
SMS_CLICKATELL_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_CLICKATELL_FROM` sets the sender (a two-way number of the integration). A sandbox
integration sends only to the test phones added in the portal.

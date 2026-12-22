<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                             ░██░██
                                             ░██
 ░███████ ░█████████████  ░███████ ░████████ ░██░██░██    ░██ ░███████
░██       ░██   ░██   ░██░██░██████░██    ░██░██░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██░██ ░██  ░██ ░██    ░██
       ░██░██   ░██   ░██       ░██░███   ░██░██░██  ░██░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██░█████ ░██░██   ░███    ░███████
                                   ░██
                                   ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 plivo
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-plivo

The [Plivo](https://www.plivo.com) driver of the Leyyo SMS senders: `POST
/v1/Account/{auth_id}/Message/` of its Message API through `HttpClient` of `@leyyo/http`, without
Plivo's SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_PLIVO_CONFIG, SmsPlivo } from '@leyyo/sms-plivo';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsPlivo.configure(SMS_PLIVO_CONFIG); // `main`, SMS_PLIVO_*
```

| Option          | `SMS_PLIVO_*`     | Default                 | What it is                                                                                                   |
| --------------- | ----------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `authId`        | `AUTH_ID`         | required                | the Auth ID, the user of Basic and a part of every address                                                   |
| `authToken`     | `AUTH_TOKEN`      | required                | the Auth Token, the password of Basic                                                                        |
| `powerpackUuid` | `POWERPACK_UUID`  | none                    | the Powerpack (sender pool) of the messages without a `from`                                                 |
| `statusUrl`     | `STATUS_URL`      | none                    | where Plivo sends the status of every message (`url`)                                                        |
| `statusMethod`  | `STATUS_METHOD`   | Plivo's (`POST`)        | `GET` or `POST` for `statusUrl` (`method`)                                                                   |
| `log`           | `LOG`             | Plivo's (`true`)        | what Plivo logs: `true`, `false`, `content_only`, `number_only`                                              |
| `trackable`     | `TRACKABLE`       | Plivo's (`false`)       | the messages are trackable (a one-time password, a link)                                                     |
| `baseUrl`       | `BASE_URL`        | `https://api.plivo.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                    | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | none                    | the sender of the messages that give none                                                                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                     | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_PLIVO_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`authId`, `authToken`, `powerpackUuid` and `baseUrl` are sealed. An Auth ID that is not letters
and digits stops the connect (`leyyo.sms.plivo.invalid-account`), as do an empty Auth Token
(`leyyo.sms.plivo.missing-credentials`) and a `statusMethod` or `log` outside its values
(`leyyo.sms.plivo.wrong-option`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One recipient per call**: `dst` takes several numbers joined with `<` (up to 1,000), and Plivo
  answers one `message_uuid` per valid number, but its documents do not say that the ids follow
  the order of the numbers, so the driver sends one call per recipient, four at a time
  (`deliverEach` of the base). A number Plivo refuses (listed in `invalid_number`) is a refused
  result with its error class as `reason`; any other error stops the send; when every number is
  refused the first error is thrown.
- **Body** (JSON): `src` (the message's or the connection's sender, as given) or, without one,
  `powerpack_uuid`; `dst` (E.164), `text`, `type: "sms"`, `url`, `method`, `log`, `trackable` and
  `message_expiry` (`validityMs` in seconds, rounded up; left out at 3 hours, Plivo's default).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                              | `field`    |
  | ----------------------------------------------------------------- | ---------- |
  | no sender: neither `from` nor `powerpackUuid`                     | `from`     |
  | a `template`: Plivo's templates are WhatsApp's only               | `template` |
  | a `sendAt`: the Message API sends at once                         | `send-at`  |
  | a `validityMs` under 5 seconds or over 3 hours (`message_expiry`) | `validity` |
  | a text over 1,600 GSM-7 characters or 737 others (UTF-16 units)   | `text`     |

- **Dropped**: `reference` and `tags` (the Message API keeps neither). The India DLT fields
  (`dlt_*`) are not sent: Plivo deprecated them and routes India over international routes.
- **Answer** (202): the first `message_uuid` is the recipient's `messageId`. Plivo answers no
  parts, so `segments` is the base's count.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads Plivo's message status callbacks (`statusUrl`): `X-Plivo-Signature-V2` (or
`-Ma-V2`), the base64 HMAC-SHA256 keyed with the Auth Token of the address without its query
(`statusUrl` of the options, else the address of the notification) followed by
`X-Plivo-Signature-V2-Nonce`. `Status` `queued`, `sent`, `delivered` (and `read`), `undelivered`
and `failed` map as their names say; `ErrorCode` other than `000` is the reason.

## Errors

Plivo's error answer is `{ api_id, error }`, a text without a code. The driver reads the status,
then a few words of the text (not a documented contract; a text it does not know falls back to the
status):

| Plivo answer                                                                                                     | Error                    |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 401 (`authentication_failed`), 403, 404 (the account of the address); a 400 about `src`, a sender or a Powerpack | `SmsAuthenticationError` |
| a 202 with the number in `invalid_number`; a 400 about `dst` or the destination                                  | `SmsInvalidNumberError`  |
| another 4xx (400 `invalid_parameter`, 405)                                                                       | `SmsRejectedError`       |
| 429 (`rate_limit_exceeded`); a 4xx about insufficient credit or balance                                          | `SmsQuotaError`          |
| 502, 503; Plivo not reached                                                                                      | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                  | `SmsTimeoutError`        |
| 500 and another 5xx; an answer without a `message_uuid`                                                          | `SmsProviderError`       |

Relied on: [send a message](https://www.plivo.com/docs/messaging/api/message/send-a-message)
(`src` or `powerpack_uuid`, `dst`, `text` up to 1,600 GSM / 737 Unicode characters, `type`, `url`,
`method`, `log`, `trackable`, `message_expiry` of 5 to 10,799 seconds with a default of 10,800,
the deprecated `dlt_*`, `message_uuid`, `api_id`),
[bulk messaging](https://docs.plivo.com/docs/messaging/api/message/bulk-messaging) (`<`, 1,000
numbers, `invalid_number`) and [API responses](https://docs.plivo.com/docs/messaging/api/response)
(the statuses and `{ api_id, error }`), read 2026-11-21.

Read again on 2026-12-19 for the bulk `dst`:
[bulk messaging](https://docs.plivo.com/docs/messaging/api/message/bulk-messaging) says "A unique
message_uuid is generated for each valid destination number, and the entire list of UUIDs is
returned in the message_uuid parameter in the response body", with an answer of two uuids and one
`invalid_number`, and [send a message](https://www.plivo.com/docs/messaging/api/message/send-a-message)
shows an answer of one uuid. Neither says that the uuids follow the order of the numbers of
`dst`, and the answer carries no number next to a uuid, so the driver still sends one call per
recipient.

## Tests

`smsSuite` and the driver's own checks run against a fake of the Message API on a local HTTP
server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches
the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_PLIVO_AUTH_ID=<Auth ID> \
SMS_PLIVO_AUTH_TOKEN=<Auth Token> \
SMS_PLIVO_FROM=<a Plivo number or sender id of the account> \
SMS_PLIVO_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_PLIVO_POWERPACK_UUID` may stand for the sender.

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
░█████████████  ░███████  ░███████░███████  ░███████ ░████████░████████░███████
░██   ░██   ░██░██    ░██░██     ░██       ░██    ░██░██    ░██  ░██  ░██    ░██
░██   ░██   ░██░█████████ ░███████░███████ ░█████████░██    ░██  ░██  ░█████████
░██   ░██   ░██░██              ░██     ░██░██       ░██    ░██  ░██  ░██
░██   ░██   ░██ ░███████  ░███████░███████  ░███████ ░██    ░██   ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 messente
🟩 estonia
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-messente

The [Messente](https://messente.com) driver of the Leyyo SMS senders: `POST /v1/omnimessage` of
its Omnichannel API, restricted to the SMS channel, through `HttpClient` of `@leyyo/http`, Basic
authentication of an API key. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`). No SDK.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_MESSENTE_CONFIG, SmsMessente } from '@leyyo/sms-messente';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMessente.configure(SMS_MESSENTE_CONFIG); // `main`, SMS_MESSENTE_*
```

| Option          | `SMS_MESSENTE_*`  | Default                    | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                   | the username of an HTTP API key                                                                              |
| `password`      | `PASSWORD`        | required                   | the password of that API key; it also keys the signature of the delivery reports                             |
| `from`          | `FROM`            | none                       | the sender of the messages that give none; without one Messente uses the account's default                   |
| `dlrUrl`        | `DLR_URL`         | none                       | `dlr_url`: the address Messente posts the delivery reports to                                                |
| `textStore`     | `TEXT_STORE`      | Messente's (`plaintext`)   | `text_store`: how Messente keeps the text: `plaintext`, `sha256` or `nostore`                                |
| `priority`      | `PRIORITY`        | Messente's                 | `priority`: `low`, `regular` or `high`                                                                       |
| `baseUrl`       | `BASE_URL`        | `https://api.messente.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                       | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                   | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                        | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_MESSENTE_INSECURE_REASON`)
or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback
needs neither.

`username`, `password` and `baseUrl` are sealed, `password` secret. An empty username or password
stops the connect (`leyyo.sms.messente.missing-credentials`), a `textStore` or `priority` outside
its list too (`leyyo.sms.messente.wrong-option`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call, nor does `ping` (it only checks
that the connection is open): the API has no free call.

## How it sends

- **One call per recipient**: an omnimessage has one `to`, so a message to several goes as several
  calls (`deliverEach`, `SMS_RECIPIENT_CONCURRENCY` at a time); a refused recipient (an invalid
  number) is a refused result with Messente's code as `reason`, the others are sent.
- **Body**: `to` (E.164), `messages` with one SMS only (`channel: 'sms'`, `text`, `sender`,
  `validity`), so Messente never falls back to another channel of the account; `dlr_url`,
  `text_store`, `priority` from the options; `time_to_send` for `sendAt`.
- **Validity**: `validityMs` in minutes, rounded up, at least 1 (`validity`). The docs name no
  upper bound, so none is refused; operators retry for at least 6 hours and up to 48.
- **Send time**: `sendAt` goes as `time_to_send` in ISO 8601 UTC. The docs name no limit; a
  scheduled message is cancelled through Messente (`DELETE /v1/omnimessage/{id}`), not by the
  driver.
- **Text**: as it is; Messente converts non-GSM characters by the account's auto-replace settings
  (`autoconvert` is not sent). The docs name no longest text, so none is refused.
- **Refused before the call** (`SmsInvalidError` with the `field`): a `template` (`template`); the
  SMS channel sends a text, Messente's templates belong to other channels.
- **Dropped**: `reference` and `tags` (the Omnichannel API carries neither).
- **Answer** (`201`): `messages` with the `message_id` of the SMS, the `messageId` of the result and
  of its delivery reports; `omnimessage_id` of the call is not kept. Messente answers no parts:
  the base's count is the `segments`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the JSON reports Messente posts to `dlr_url` for every status update, checked by
`X-Messente-Signature`: the HMAC-SHA256 of the raw body, keyed with the password of the API key
that sent the message (the `password` option). The docs name no encoding of the signature; the
driver takes hex (any case) or base64, compared in constant time. Messente posts from
`95.216.221.43` and `159.69.33.20`; the endpoint answers 200-399 or the report is taken as
undelivered.

The `messageId` is `message_id`; a report of another channel is left out. `ACK` and `ACCEPTD` are
`sent`, `DELIVRD` and `SEEN` `delivered`, `UNDELIV`, `FAILED` and `DELETED` `failed`, `REJECTD`
and `NACK` `rejected`, `EXPIRED` `expired`, `UNKNOWN` `unknown`. `err` (without leading zeros:
`3` invalid number, `7` sender not allowed, `999` temporary) is the reason of the others, else
`error`. The `timestamp` carries no offset, so it is left out.

## Errors

Messente's code first (`errors[0].code`; `105` invalid data refined by its `source` and
`detail`), then the status (`classOfStatus` of the base). The code is the `reason` of the error.

| Messente code                                                                        | Error                    |
| ------------------------------------------------------------------------------------ | ------------------------ |
| `102` (forbidden), `103` (unauthorized), `105` on the sender; 401, 403               | `SmsAuthenticationError` |
| `105` on `to`                                                                        | `SmsInvalidNumberError`  |
| `105` with a credit or balance detail; 429                                           | `SmsQuotaError`          |
| `105` (invalid data), `106` (missing data); another 4xx                              | `SmsRejectedError`       |
| 502, 503; not reached                                                                | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                      | `SmsTimeoutError`        |
| `101` (not found), `104` (internal), `107` (method); another 5xx; no SMS id in `201` | `SmsProviderError`       |

Relied on: [SMS message](https://messente.com/documentation/omnichannel-api/sms-message/) (the
endpoint, Basic authentication, the body, the answer, the error codes),
[Delivery report](https://messente.com/documentation/omnichannel-api/delivery-report/) (`dlr_url`,
the report, the statuses, the source addresses),
[Security](https://messente.com/documentation/api-setup/security/) (the signature),
[Scheduled messages](https://messente.com/documentation/omnichannel-api/scheduled-messages)
(`time_to_send`), [Error codes](https://messente.com/documentation/error-codes) (the `err` values)
and the models of Messente's API spec in
[messente-api-node](https://github.com/messente/messente-api-node/tree/master/docs) (`validity`,
`text_store`, `priority`, the statuses), read 2026-12-18. The docs do not say how the signature is
encoded nor whether a recipient-specific error carries `payload[to]` as its `source`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_MESSENTE_USERNAME=<the API username> \
SMS_MESSENTE_PASSWORD=<the API password> \
SMS_MESSENTE_FROM=<an allowed sender, optional> \
SMS_MESSENTE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

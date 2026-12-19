<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██                                  ░██                 ░██       ░██   ░██   ░██
░██                                  ░██                           ░██   ░██   ░██
░████████  ░██████  ░████████  ░████████░██    ░██    ░██░██ ░████████░████████░████████
░██    ░██      ░██ ░██    ░██░██    ░██░██    ░██    ░██░██░██    ░██   ░██   ░██    ░██
░██    ░██ ░███████ ░██    ░██░██    ░██ ░██  ░████  ░██ ░██░██    ░██   ░██   ░██    ░██
░███   ░██░██   ░██ ░██    ░██░██   ░███  ░██░██ ░██░██  ░██░██   ░███   ░██   ░██    ░██
░██░█████  ░█████░██░██    ░██ ░█████░██   ░███   ░███   ░██ ░█████░██    ░████░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 bandwidth
🟩 usa
🟩 canada
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-bandwidth

The [Bandwidth](https://www.bandwidth.com) driver of the Leyyo SMS senders:
`POST /api/v2/users/{accountId}/messages` of its Messaging API v2 through `HttpClient` of
`@leyyo/http`, without Bandwidth's SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same
`send`, setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_BANDWIDTH_CONFIG, SmsBandwidth } from '@leyyo/sms-bandwidth';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsBandwidth.configure(SMS_BANDWIDTH_CONFIG); // `main`, SMS_BANDWIDTH_*
```

| Option          | `SMS_BANDWIDTH_*` | Default                                         | What it is                                                                                                   |
| --------------- | ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `clientId`      | `CLIENT_ID`       | required                                        | the client id of the account's OAuth 2.0 client credentials                                                  |
| `clientSecret`  | `CLIENT_SECRET`   | required                                        | the client secret of the credentials                                                                         |
| `accountId`     | `ACCOUNT_ID`      | required                                        | the Bandwidth account id, part of the address                                                                |
| `applicationId` | `APPLICATION_ID`  | required                                        | the messaging application; its callback address gets the events of every message                             |
| `priority`      | `PRIORITY`        | Bandwidth's (`default`)                         | `default` or `high` (for critical messages only, Bandwidth says)                                             |
| `reportSecret`  | `REPORT_SECRET`   | none                                            | the secret in the application's callback address, checked by `report`                                        |
| `baseUrl`       | `BASE_URL`        | `https://messaging.bandwidth.com`               | the address of the Messaging API (a proxy, a test)                                                           |
| `tokenUrl`      | `TOKEN_URL`       | `https://api.bandwidth.com/api/v1/oauth2/token` | the OAuth 2.0 token endpoint (a proxy, a test)                                                               |
| `insecure`      | `INSECURE_REASON` | none                                            | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` address off loopback |
| `from`          | `FROM`            | none                                            | the sender of the messages that give none: a Bandwidth number (E.164) or an alphanumeric sender id           |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                                        | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                                             | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` or `tokenUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_BANDWIDTH_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`clientId`, `clientSecret`, `accountId`, `applicationId`, `baseUrl` and `tokenUrl` are sealed. A
missing client id or secret stops the connect (`leyyo.sms.bandwidth.missing-credentials`), as does
a missing account or application id (`leyyo.sms.bandwidth.missing-application`). The client sends
no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

### Authentication

Bandwidth takes only OAuth 2.0 client credentials: the username and password of an API user (HTTP
Basic on every call) are decommissioned since 2026-12-02, so the driver has no Basic option. The
token is taken by `oidcClientCredentials` of `@leyyo/http` on the first send
(`grant_type=client_credentials`, the client id and secret as HTTP Basic on the token endpoint),
kept until shortly before its `expires_in` (one hour) and shared by concurrent sends; every send
carries it as `Authorization: Bearer`.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One recipient per call**: several numbers in one `to` make a group message (an MMS of at most
  10 participants who see each other), so a message to several goes as several calls, four at a
  time (`deliverEach` of the base). A number Bandwidth refuses (`request-validation` naming `to`)
  is a refused result with the error type as `reason`, as is any other `request-validation`; any
  other error stops the send; when every number is refused the first error is thrown.
- **Body** (JSON): `applicationId`, `to` (one number, E.164), `from` (the message's or the
  connection's sender, as given), `text`, `tag` (the `reference`), `priority`, `expiration`
  (`validityMs` from now, RFC 3339 in UTC).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                   | `field`     |
  | ------------------------------------------------------ | ----------- |
  | no sender: Bandwidth needs `from`                      | `from`      |
  | a `template`: the Messaging API sends a text           | `template`  |
  | a `sendAt`: the Messaging API has no send time         | `send-at`   |
  | a text over 2048 characters (`SMS_BANDWIDTH_MAX_TEXT`) | `text`      |
  | a `reference` over 1024 characters (the longest `tag`) | `reference` |

- **Sender ids**: up to 11 characters, letters, digits, spaces and `-`, `+`, `_`, `&`, at least
  one letter (`senderChars`); other signs are refused before the call.
- **Dropped**: `tags` (the request has no field for them).
- **Answer** (202): `id` is the recipient's `messageId`, `segmentCount` its `segments`. A 202 only
  says the message is queued; whether it reached the handset comes as a delivery report.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the status callbacks Bandwidth posts to the callback address of the messaging
application (`applicationId`), a JSON array of events (a single event object is read too).
Bandwidth signs no callback, so the callback address carries a secret, `?secret=<reportSecret>`
(`checkReportSecret` of the base, compared in constant time): set
`https://<host>/<path>?secret=<value>` as the application's callback address. One report per
event: `message.id` is the `messageId`, `to` the recipient, `time` the `at`, `type` the provider
status. `message-sending` is `queued`, `message-sent` `sent`, `message-delivered` `delivered`,
`message-failed` `failed` (`expired` for `errorCode` 4360 and 4794), with `errorCode` as the
reason. Other events (`message-received`, `message-read`, `session-started`) give none. The
application answers `2xx`; Bandwidth posts again for 24 hours otherwise.

## Errors

The `type` of the error answer (`{ type, description, fieldErrors }`) first, then the status
(`classOfStatus` of the base):

| Bandwidth `type`                                                    | Error                    |
| ------------------------------------------------------------------- | ------------------------ |
| `unauthorized` (401), `forbidden` (403); the token endpoint refused | `SmsAuthenticationError` |
| `request-validation` (400) with a `fieldErrors` entry for `to`      | `SmsInvalidNumberError`  |
| any other `request-validation`; another 4xx                         | `SmsRejectedError`       |
| `max-message-queue-size-exceeded` (429); 429                        | `SmsQuotaError`          |
| 502, 503; Bandwidth not reached                                     | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                     | `SmsTimeoutError`        |
| `unsupported-content-type` (415), 5xx; an answer without `id`       | `SmsProviderError`       |

The `type` is the `reason` of the error. The delivery error codes (4xxx, 47xx, 5xxx, 9xxx) come
only in `message-failed` callbacks, as the reason of the report.

Relied on: [Messaging](https://dev.bandwidth.com/docs/messaging/) (base URL, 202, segments),
[the API reference](https://dev.bandwidth.com/apis/messaging) and its OpenAPI document (the
`bandwidth.yml` of `bandwidth-sdk` 9.1.1: `messageRequest` with `applicationId`, `to`, `from`,
`text` up to 2048, `tag` up to 1024, `priority`, `expiration`; the `message` answer with `id` and
`segmentCount`; `createMessageRequestError`; the `statusCallback` events; the `OAuth2` client
credentials scheme), [credentials management](https://dev.bandwidth.com/docs/account/credentials/management/)
(the token endpoint, API users decommissioned 2026-12-02),
[webhooks](https://dev.bandwidth.com/docs/messaging/webhooks/) (a JSON array, one callback per
recipient of a group, at most 10 participants) and
[errors](https://dev.bandwidth.com/docs/messaging/errors/) (the HTTP error types and the delivery
error codes), read 2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the Messaging API and a fake token
endpoint, each on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`), through
`@leyyo/http-fetch`; no test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_BANDWIDTH_CLIENT_ID=<client id> \
SMS_BANDWIDTH_CLIENT_SECRET=<client secret> \
SMS_BANDWIDTH_ACCOUNT_ID=<account id> \
SMS_BANDWIDTH_APPLICATION_ID=<messaging application id> \
SMS_BANDWIDTH_FROM=<a Bandwidth number of the account> \
SMS_BANDWIDTH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

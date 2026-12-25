<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██                ░██       ░██
          ░██                ░██       ░██
 ░███████ ░██    ░██░███████ ░████████ ░████████ ░██    ░██
░██       ░██   ░██░██    ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░███████ ░█████████░██    ░██░██    ░██░██    ░██
       ░██░██   ░██░██       ░███   ░██░███   ░██░██   ░███
 ░███████ ░██    ░██░███████ ░██░█████ ░██░█████  ░█████░██
                                                        ░██
                                                  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 skebby
🟩 italy
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-skebby

The [Skebby](https://www.skebby.it) driver of the Leyyo SMS senders: `POST /sms` of its REST API
(`https://api.skebby.it/API/v1.0/REST`) through `HttpClient` of `@leyyo/http`, the user key and
the access token in the `user_key` and `Access_token` headers. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`). No SDK.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SKEBBY_CONFIG, SmsSkebby } from '@leyyo/sms-skebby';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSkebby.configure(SMS_SKEBBY_CONFIG); // `main`, SMS_SKEBBY_*
```

| Option          | `SMS_SKEBBY_*`    | Default                               | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `userKey`       | `USER_KEY`        | none                                  | the user key, the first half of the answer of `GET /token`                                                   |
| `accessToken`   | `ACCESS_TOKEN`    | none                                  | the access token, the second half of the answer of `GET /token`; it never expires                            |
| `username`      | `USERNAME`        | none                                  | the registration e-mail, when the driver takes the keys itself                                               |
| `password`      | `PASSWORD`        | none                                  | the API password (set in the account's settings page), when the driver takes the keys itself                 |
| `messageType`   | `MESSAGE_TYPE`    | `GP`                                  | the quality: `GP` Classic+ (high), `TI` Classic (medium), `SI` Basic (low)                                   |
| `from`          | `FROM`            | none                                  | the sender of the messages that give none (only with `GP`); none: the account's preferred sender             |
| `reportSecret`  | `REPORT_SECRET`   | none                                  | the `secret` query parameter of the delivery report address, checked by `report`                             |
| `baseUrl`       | `BASE_URL`        | `https://api.skebby.it/API/v1.0/REST` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                                  | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                              | one call; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                                   | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_SKEBBY_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

## The keys

Skebby authenticates every call with two headers, `user_key` and either `Session_key` (from
`GET /login`, it expires after 5 minutes without a call) or `Access_token` (from `GET /token`, it
never expires unless the account is deactivated or suspended). The driver uses the access token
only:

- **Given keys** (recommended): call `GET /token` once yourself with Basic authentication (the
  registration e-mail and the API password) and give its answer `USER_KEY;ACCESS_TOKEN` as
  `userKey` and `accessToken`. The password then never reaches the application. Skebby's panel
  shows no token of its own; `GET /token` is the only way to get one.
- **E-mail and password**: give `username` and `password`, and the driver calls `GET /token`
  (Basic) on its first send or `ping`, once for concurrent sends, and keeps the keys while the
  connection is open. A `401` forgets them, and the next call takes new ones.

**Behaviour change (2026-12-25):** a `GET /token` that fails leaves the recipients `unsent`, no longer
`unknown`, and one whose time ran out no longer fails the sends that joined it: they call it again
(sms-t1125, sms-t1126).

When both are given, the keys win. Neither stops the connect
(`leyyo.sms.skebby.missing-credentials`). `userKey`, `accessToken`, `username`, `password` and
`baseUrl` are sealed; `accessToken`, `password` and `reportSecret` secret. The client sends no
correlation id and no baggage; `Authorization` only to `GET /token`. Opening makes no call; `ping`
reads the credits of the account (`GET /status`), which proves the keys and sends nothing.

## How it sends

- **One order per send**: `recipient` holds every recipient in E.164 (`+39...`). The docs give no
  limit of recipients per call; the driver does not cut a send.
- **Body**: `message_type`, `message`, `recipient`, `sender` (when there is one), `encoding`
  (`gsm`, or `ucs2` for a text outside GSM-7), `max_fragments: 7` (`SMS_SKEBBY_MAX_PARTS`) and
  `truncate: false` (Skebby truncates a long text by default; the driver never lets it),
  `scheduled_delivery_time` (`yyyyMMddHHmmss`) with `scheduled_delivery_timezone: 'UTC'`,
  `validity_period_min` (`validityMs` in minutes, rounded up, at least 1), `campaign_name` (the
  caller's `reference`, up to 64 characters; a longer one is dropped).
- **Sender**: only Classic+ (`GP`) takes one; an alphanumeric alias must be registered and
  approved by Skebby and AGCOM first. Without a sender Skebby uses the account's preferred one.
  A sender id has no extra characters (`senderChars` is empty).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                               | `field`    |
  | ------------------------------------------------------------------ | ---------- |
  | a `template`: the API sends a text                                 | `template` |
  | a text over 1,000 GSM-7 or 450 UCS-2 characters, or over 7 parts   | `text`     |
  | a text over one part with Basic (`SI`), which takes 160 characters | `text`     |
  | a sender with Classic (`TI`) or Basic (`SI`), which take none      | `from`     |

- **Dropped**: `tags` (the API keeps none).
- **Answer**: `201` with `result: 'OK'`, `order_id` and `total_sent`. The `order_id` is the
  `messageId` of the send and of its delivery reports. Skebby answers no result per recipient, so
  every recipient of an accepted order is accepted, with the parts the base counted as its
  `segments`. A recipient Skebby cannot read fails the whole order (`400`), since the driver does
  not send `allowInvalidRecipients`. An answer without `OK` or without an `order_id` is a
  `SmsProviderError`.
- Validity is best effort: Skebby says some networks ignore it.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the delivery reports Skebby sends to the callback address set in its panel ("My
Account" > "API & MAIL2SMS"; the API cannot set it), by `GET` (in the query) or `POST` (a form):
`order_id`, `recipient`, `status` and `delivery_date`. Give the address with
`?secret=<reportSecret>` (`SMS_SKEBBY_REPORT_SECRET`), since Skebby signs no report. The
`messageId` is `order_id`; `to` comes back in E.164. The format of `delivery_date` is not
documented, so it is left out.

| Skebby status                                                                                        | `status`    |
| ---------------------------------------------------------------------------------------------------- | ----------- |
| `WAITING`, `SCHEDULED`                                                                               | `queued`    |
| `SENT`, `WAIT4DLVR`                                                                                  | `sent`      |
| `DLVRD`                                                                                              | `delivered` |
| `ERROR`                                                                                              | `failed`    |
| `TIMEOUT`                                                                                            | `expired`   |
| `TOOM4USER`, `TOOM4NUM`, `UNKNRCPT`, `UNKNPFX`, `INVALIDDST`, `BLACKLISTED`, `KO`, `INVALIDCONTENTS` | `rejected`  |
| `DEMO` (sent in demo mode, never on the network), anything else                                      | `unknown`   |

The status is the `reason` of the ones that are not queued, sent or delivered.

## Errors

Skebby has no error codes: a `400` carries its details as free text. The driver maps the status
(`classOfStatus` of the base), with `404` (the user key or the credentials not found) as an
authentication error.

| Status                                                            | Error                    |
| ----------------------------------------------------------------- | ------------------------ |
| 401, 403, 404                                                     | `SmsAuthenticationError` |
| 400, another 4xx                                                  | `SmsRejectedError`       |
| 429                                                               | `SmsQuotaError`          |
| 502, 503; not reached                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                   | `SmsTimeoutError`        |
| another 5xx; an answer without `OK` or `order_id`; a bad `/token` | `SmsProviderError`       |

Relied on: [Skebby API documentation](https://developers.skebby.it/) (authentication with
`GET /token` and `GET /login`, `POST /sms` with its fields, answer and statuses, `GET /status`,
the delivery statuses of `GET /sms/{order_id}`, the delivery report callback), read 2026-12-18.
The docs do not say how many recipients a call takes, the body of a `400`, the format of
`delivery_date`, or the form of a phone number as sender (the driver sends it in E.164); the
quick start passes the e-mail and password of `GET /token` in the query, the authentication
section as Basic, which the driver uses.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SKEBBY_USER_KEY=<the user key> \
SMS_SKEBBY_ACCESS_TOKEN=<the access token> \
SMS_SKEBBY_FROM=<an approved sender, with Classic+> \
SMS_SKEBBY_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SKEBBY_USERNAME` and `SMS_SKEBBY_PASSWORD` may stand for the two keys.

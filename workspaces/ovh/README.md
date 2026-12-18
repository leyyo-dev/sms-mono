<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                                       ░██
                                                       ░██
 ░███████ ░█████████████  ░███████  ░███████ ░██    ░██░████████
░██       ░██   ░██   ░██░██░██████░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██ ░██  ░██ ░██    ░██
       ░██░██   ░██   ░██       ░██░██    ░██  ░██░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████    ░███   ░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 ovh
🟩 europe
🟩 france
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-ovh

The [OVHcloud](https://www.ovhcloud.com/en/sms/) driver of the Leyyo SMS senders:
`POST /sms/{serviceName}/jobs` of the OVHcloud API through `HttpClient` of `@leyyo/http`, without
OVHcloud's wrappers. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_OVH_CONFIG, SmsOvh } from '@leyyo/sms-ovh';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsOvh.configure(SMS_OVH_CONFIG); // `main`, SMS_OVH_*
```

| Option              | `SMS_OVH_*`          | Default      | What it is                                                                                                         |
| ------------------- | -------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| `applicationKey`    | `APPLICATION_KEY`    | required     | the application key (`X-Ovh-Application`)                                                                          |
| `applicationSecret` | `APPLICATION_SECRET` | required     | the application secret; signs every request, never sent                                                            |
| `consumerKey`       | `CONSUMER_KEY`       | required     | the consumer key (`X-Ovh-Consumer`), with the right `POST /sms/*/jobs`                                             |
| `serviceName`       | `SERVICE_NAME`       | required     | the SMS account, `sms-xx11111-1`                                                                                   |
| `login`             | `LOGIN`              | none         | an SMS user: the jobs go through `/sms/{serviceName}/users/{login}/jobs`, with its quota and callback URL          |
| `region`            | `REGION`             | `eu`         | `eu` (`https://eu.api.ovh.com/1.0`), `ca` (`https://ca.api.ovh.com/1.0`), `us` (`https://api.us.ovhcloud.com/1.0`) |
| `baseUrl`           | `BASE_URL`           | the region's | the address of the API (a proxy, a test); wins over `region`                                                       |
| `insecure`          | `INSECURE_REASON`    | none         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback       |
| `isCommercial`      | `IS_COMMERCIAL`      | off          | the messages are commercial: OVHcloud adds its STOP clause; off sends `noStopClause: true`                         |
| `canReply`          | `CAN_REPLY`          | off          | `senderForResponse`: a message without a sender goes from the short number allowing replies (France only)          |
| `priority`          | `PRIORITY`           | OVHcloud's   | `high`, `medium`, `low` or `veryLow`                                                                               |
| `reportSecret`      | `REPORT_SECRET`      | none         | the secret of the callback URL of the delivery reports                                                             |
| `from`              | `FROM`               | none         | the sender of the messages that give none (a validated alphanumeric sender)                                        |
| `callTimeoutMs`     | `CALL_TIMEOUT_MS`    | 1 minute     | one send; also the client's limit; `0` for none                                                                    |
| `eager`             | `EAGER`              | off          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                      |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_OVH_INSECURE_REASON`) or the
trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

The keys, `serviceName`, `login`, `region` and `baseUrl` are sealed; the application secret, the
consumer key and the report secret are secrets. Without the three keys the connect stops
(`leyyo.sms.ovh.missing-credentials`), as it does without the service name
(`leyyo.sms.ovh.missing-service-name`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used.

## Authentication

Make a token on OVHcloud's token page of the account's region
(`https://eu.api.ovh.com/createToken/?POST=/sms/*/jobs&GET=/sms/*`, or `/sms/<serviceName>/...` to
limit it to one account): it gives the application key, the application secret and the consumer
key. The driver signs every request through the client's `signer`:

- `X-Ovh-Application`: the application key; `X-Ovh-Consumer`: the consumer key;
- `X-Ovh-Timestamp`: the time in seconds, on the API's clock;
- `X-Ovh-Signature`: `$1$` and the SHA-1 (hex) of the application secret, the consumer key, the
  method, the full URL, the body and the timestamp, joined by `+`.

The API's clock is read when the connection opens (`GET /auth/time`, unsigned), and again by
`ping`, so a host whose clock is off still signs with a valid timestamp. OVHcloud's OAuth 2.0
service accounts are not supported.

## How it sends

- **Connect** reads the API's clock (`GET /auth/time`, free and unsigned); `ping` does the same.
- **One job** carries every recipient: one call per send, to `/sms/{serviceName}/jobs`, or
  `/sms/{serviceName}/users/{login}/jobs` with `login`.
- **Request**: `charset: 'UTF-8'`, `message`, `receivers` (E.164, `+` kept), `sender` (the
  message's or the connection's; without one, `senderForResponse: true` with `canReply`, else the
  account's default), `noStopClause` (`true` unless `isCommercial`), `priority`, `differedPeriod`
  (`sendAt` as minutes from now, rounded up), `validityPeriod` (`validityMs` in minutes, rounded up,
  at least one) and `tag` (the `reference`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                             | `field`    |
  | ------------------------------------------------------------------------------------------------ | ---------- |
  | a `template`: the SMS API sends a text                                                           | `template` |
  | a phone number or a short code as sender, or a sender with other than letters and digits         | `from`     |
  | a text over 6 parts; with `isCommercial`, over 6 parts with the 11 characters of the STOP clause | `text`     |

- **Dropped**: `tags`. A phone number cannot be a sender of a job (OVHcloud's virtual numbers send
  through `/virtualNumbers/{number}/jobs`, which the driver does not call).
- **Answer** (`sms.SmsSendingReportUser`): `ids[i]` is the `messageId` of `validReceivers[i]`;
  a recipient in `invalidReceivers` is a refused result with the reason `invalid-receiver`. When
  every recipient is invalid, the send fails with `SmsInvalidNumberError`. OVHcloud answers no id
  of the whole job, so the `messageId` of the send is the first recipient's; `segments` is the
  base's count (OVHcloud gives only `totalCreditsRemoved`).
- No retries (`docs/design.md`).

## Delivery reports

OVHcloud calls the callback URL of the account (`callBack` of `PUT /sms/{serviceName}`) or of an
SMS user (in the control panel) whenever the status of a message changes, with `id`, `ptt`,
`date`, `description` (the DLR id) and `descriptionDlr` in the query. `report` reads them (from the
query, or from a form body), checked by the secret of the address: give OVHcloud the callback URL
with `?secret=<reportSecret>` (`SMS_OVH_REPORT_SECRET`), since OVHcloud signs no report.

| DLR id (`description`)    | Status      |
| ------------------------- | ----------- |
| `0` creating, pending     | `queued`    |
| `1` success               | `delivered` |
| `4` pending, `8` buffered | `sent`      |
| `2` failed, `16` error    | `failed`    |

A failure is `expired` for the ptt code `8`, `rejected` for `23`, `28`, `29`, `33`, `76` and
`202`; the ptt code is its `reason`. `descriptionDlr` is the `providerStatus`, `date` the time when
it can be read.

## Errors

The `errorCode` of OVHcloud's error answer (`{ class, message, errorCode, httpCode }`) first, then
the status (`classOfStatus` of the base). The `errorCode` is the `reason` of the error.

| OVHcloud                                                                                                                                                    | Error                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `INVALID_SIGNATURE`, `INVALID_HEADER` (a wrong timestamp), `INVALID_KEY`, `INVALID_CREDENTIAL`, `NOT_CREDENTIAL`, `NOT_GRANTED_CALL`, `FORBIDDEN`; 401, 403 | `SmsAuthenticationError` |
| every recipient in `invalidReceivers`                                                                                                                       | `SmsInvalidNumberError`  |
| another 4xx (an unknown account is a 404)                                                                                                                   | `SmsRejectedError`       |
| 429                                                                                                                                                         | `SmsQuotaError`          |
| 502, 503; OVHcloud not reached                                                                                                                              | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                             | `SmsTimeoutError`        |
| another 5xx; an answer without `ids` and `validReceivers`                                                                                                   | `SmsProviderError`       |

Relied on: [the API schema of `/sms`](https://eu.api.ovh.com/1.0/sms.json) (`POST
/sms/{serviceName}/jobs` and `/users/{login}/jobs`, their body and `sms.SmsSendingReportUser`,
`callBack` of `sms.Account`), [Sending SMS messages with Node.js](https://docs.ovhcloud.com/en/guides/web-cloud/messaging/sms/send-sms-api-nodejs)
(the token rights, an answer, the STOP clause of commercial messages),
[SMS users](https://docs.ovhcloud.com/en/guides/web-cloud/messaging/sms/sms-users) (the callback
URL, its query, the ptt codes and DLR ids), [the SMS FAQ](https://docs.ovhcloud.com/en/guides/web-cloud/messaging/sms/faq-sms)
(6 parts at most), [SMS senders](https://docs.ovhcloud.com/en/guides/web-cloud/messaging/sms/sms-senders)
(11 letters and digits, no phone number), [First steps with the OVHcloud API](https://docs.ovhcloud.com/en/guides/manage-and-operate/api/first-steps)
(the signature) and [python-ovh](https://github.com/ovh/python-ovh/blob/master/ovh/client.py)
(the headers, `/auth/time`, the endpoints of the regions, the `errorCode` values), read
2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; the fake checks the
signature of every request. No test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_OVH_APPLICATION_KEY=<the application key> \
SMS_OVH_APPLICATION_SECRET=<the application secret> \
SMS_OVH_CONSUMER_KEY=<the consumer key> \
SMS_OVH_SERVICE_NAME=<sms-xx11111-1> \
SMS_OVH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_OVH_REGION` (`ca`, `us`), `SMS_OVH_LOGIN`, `SMS_OVH_FROM` and `SMS_OVH_CAN_REPLY` are
optional.

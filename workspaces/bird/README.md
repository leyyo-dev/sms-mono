<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                   ░██       ░██              ░██
                                   ░██                        ░██
 ░███████ ░█████████████  ░███████ ░████████ ░██░██░████░████████
░██       ░██   ░██   ░██░██░██████░██    ░██░██░███   ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██░██    ░██    ░██
       ░██░██   ░██   ░██       ░██░███   ░██░██░██    ░██   ░███
 ░███████ ░██   ░██   ░██ ░███████ ░██░█████ ░██░██     ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 bird
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-bird

The [Bird](https://bird.com) driver of the Leyyo SMS senders: `POST /v1/sms/messages` of the SMS
API of the Bird platform (`https://{region}.platform.bird.com`), through `HttpClient` of
`@leyyo/http`, a workspace API key as `Authorization: Bearer`. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`). No SDK.

It speaks the current platform API (`*.platform.bird.com`, keys that start with `bk_`), not the
legacy MessageBird API.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_BIRD_CONFIG, SmsBird } from '@leyyo/sms-bird';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsBird.configure(SMS_BIRD_CONFIG); // `main`, SMS_BIRD_*
```

| Option               | `SMS_BIRD_*`           | Default      | What it is                                                                                                                    |
| -------------------- | ---------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`             | `API_KEY`              | required     | a workspace API key (`bk_{region}_...`) that may send SMS                                                                     |
| `region`             | `REGION`               | the key's    | `us1` or `eu1`: the host is `https://{region}.platform.bird.com`; the region the key names (`bk_eu1_...`) when missing        |
| `category`           | `CATEGORY`             | none         | `category` of a text: `transactional`, `marketing`, `authentication` or `service`; Bird needs one unless the profile gives it |
| `messagingProfileId` | `MESSAGING_PROFILE_ID` | none         | `messaging_profile_id`: the profile that gives the sender and the defaults (category, validity, callback URL)                 |
| `from`               | `FROM`                 | none         | the sender of the messages that give none: a number of the workspace, a short code, a claimed sender id                       |
| `callbackUrl`        | `CALLBACK_URL`         | none         | `options.callback_url`: an HTTPS address that gets the events of every message instead of the webhook endpoints               |
| `webhookSecret`      | `WEBHOOK_SECRET`       | none         | the signing secret of the webhook endpoint (`whsec_...`); checked by `report`                                                 |
| `callbackSecret`     | `CALLBACK_SECRET`      | none         | the callback signing secret of the workspace (`whsec_...`), for events posted to a callback URL; checked by `report`          |
| `baseUrl`            | `BASE_URL`             | the region's | the address of the API (a proxy, a test)                                                                                      |
| `insecure`           | `INSECURE_REASON`      | none         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback                  |
| `callTimeoutMs`      | `CALL_TIMEOUT_MS`      | 1 minute     | one call; also the client's limit; `0` for none                                                                               |
| `eager`              | `EAGER`                | off          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                                 |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_BIRD_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`apiKey`, `region`, `baseUrl`, `webhookSecret` and `callbackSecret` are sealed, the key and the two
secrets secret. An empty API key stops the connect (`leyyo.sms.bird.missing-api-key`), as does a
region that is not two letters and a digit (`leyyo.sms.bird.invalid-region`) and a key that names
no region when the options give neither a region nor an address
(`leyyo.sms.bird.unknown-region`): a key of the legacy API, or an organization master key
(`bm_...`), which also needs an `X-Workspace-Id` the driver does not send. The client sends no
correlation id and no baggage. Opening makes no call, and there is no `ping` call: the docs name no
free call that every sending key may make, so a wrong key shows at the first send.

## How it sends

- **One call per recipient** (`deliverEach`, 4 at a time): a message of Bird has one recipient.
  `POST /v1/sms/batches` takes up to 100 messages a call, but it is all-or-nothing (one invalid
  number refuses the whole batch with a `422`), which would lose the result per recipient; the
  driver does not use it.
- **Body**: `{ to, from, text, category, validity_period, reference, messaging_profile_id,
options: { callback_url } }`, only the fields that are given. Numbers go in E.164 with their `+`,
  a sender id or a short code as it is.
- **Templates**: `template: { id, data }` goes as Bird's stored template, `{ template: { id,
parameters } }`, without `category` (Bird takes it from the template and refuses one in the
  request). A built-in template picks its own sender and refuses a `from`, so send it on a
  connection without `from`.
- **The category** of the connection goes with every text. Without one and without a profile that
  gives a default, Bird refuses the text (`422`).
- **The validity** goes as `validity_period` in whole seconds.
- **The caller's reference** goes as `reference`, which Bird stores and sends back in its events.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                   | `field`    |
  | -------------------------------------------------------------------------------------- | ---------- |
  | a `sendAt`: `scheduled_at` is a preview field, Bird answers `422` to it                | `send-at`  |
  | a `validityMs` under 60 seconds or over 172,800 seconds (2 days), the range Bird takes | `validity` |

- **Dropped**: `tags`. Bird's tags are `{ name, value }` pairs, a tag of a message here is one
  word; the driver invents no name for it.
- **Left to Bird**: a text over 12 segments (`E12001`, a `SmsRejectedError`): Bird counts the
  segments after its own smart encoding, which a profile may turn on.
- **Answer** (`202`): the message's `id` (`sms_...`, the `messageId` of the recipient and of its
  events) and `segments.count` (its `segments`). A message answered as `rejected`, `failed`,
  `undelivered` or `expired` is a refused result with the code of its `last_error`, else that
  status, as `reason`; an answer without an `id` is a `SmsProviderError`.
- No retries (`docs/design.md`), and no `Idempotency-Key`. One thing to know: a key sent to the
  host of another region is answered `421`, and `fetch` sends a `421` once more on a new
  connection (the Fetch standard); the region refuses it again, nothing is sent.

## Delivery reports

`report` reads the events Bird posts to a webhook endpoint (`POST /v1/webhooks`, subscribed to the
`sms.*` types by name; a wildcard is refused) or to a callback URL (`callbackUrl`, or the one of
the messaging profile). Both follow [Standard Webhooks](https://www.standardwebhooks.com): the
headers `webhook-id`, `webhook-timestamp` (Unix seconds) and `webhook-signature` (`v1,<base64>`,
several separated by a space during a rotation), each signature the HMAC-SHA256 of
`{webhook-id}.{webhook-timestamp}.{raw body}` keyed with the base64 part of a `whsec_` secret. An
endpoint signs with its own secret (`webhookSecret`, `SMS_BIRD_WEBHOOK_SECRET`), a callback URL
with the callback signing secret of the workspace (`callbackSecret`, `SMS_BIRD_CALLBACK_SECRET`,
which is shown only when it is rotated); `report` takes a match under either, through
`webhookSignature` of `@leyyo/webhook-signature`, in constant time. An event without the headers,
with another signature or with a timestamp more than 5 minutes off is refused
(`SmsReportSignatureError`); no secret at all is `leyyo.sms.bird.no-webhook-secret`.

The body is `{ type, timestamp, data }`; `data.sms_id` is the `messageId`, `data.to` the recipient
(E.164), the envelope's `timestamp` the `at`, the event type the `providerStatus`:

| Event             | Status      |
| ----------------- | ----------- |
| `sms.accepted`    | `queued`    |
| `sms.sent`        | `sent`      |
| `sms.delivered`   | `delivered` |
| `sms.undelivered` | `failed`    |
| `sms.failed`      | `failed`    |
| `sms.rejected`    | `rejected`  |
| `sms.expired`     | `expired`   |

A failure event carries `data.error.code` (`unreachable`, `blocked_by_carrier`,
`recipient_opted_out`, ...), the `reason` of the report. Any other event (`sms.received`,
`sms_suppression.created`, the test event of an endpoint, a type added later) is checked and gives
no report. Bird delivers at least once and out of order: act on the latest `at` of a `messageId`,
and drop a repeat by its `webhook-id`. A later carrier report may follow a failure (an
`sms.delivered` after an `sms.undelivered`).

## Errors

Bird's code first (`error.code` of the error envelope `{ error: { type, code, name, message,
doc_url, request_id } }`), then the status (`classOfStatus` of the base). The code is the `reason`
of the error.

| Bird code                                                                                                                                                                                                                   | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `E01010` (421, the key's region is not the host's), `E07012` (402, the organization cannot be charged), `E12017`, `E12056`, `E12088` (a sender the workspace may not use), `E12138`, `E12139` (the key's profile); 401, 403 | `SmsAuthenticationError` |
| `E12087` (not a number the message can be sent to)                                                                                                                                                                          | `SmsInvalidNumberError`  |
| `E07003` (no price), `E12077` (a suppressed recipient), `E12001` (over 12 segments), `E12014` to `E12023` (a sender the destination country refuses), `E12020` (the country is not enabled); another 4xx                    | `SmsRejectedError`       |
| `E07001` (402, the wallet balance), `E12111` (the daily spend limit of the country); 429                                                                                                                                    | `SmsQuotaError`          |
| `E12000` (the SMS service); 502, 503; not reached                                                                                                                                                                           | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                             | `SmsTimeoutError`        |
| another 5xx; an answer without an `id`                                                                                                                                                                                      | `SmsProviderError`       |

A sender that only the country of one recipient refuses stays a refused recipient, so the other
recipients of the send still go; a sender the workspace may never use stops the send.

Relied on, read 2026-12-19 (`docs.bird.com` now redirects to `bird.com/docs`; every page has a
Markdown twin at the same address with `.md`):

- [Create an SMS message](https://bird.com/docs/api/reference/create-sms-message): `POST
/v1/sms/messages`, one recipient per message, the body (`to`, `from`, `text`, `category`,
  `validity_period` 60 to 172,800 seconds, `reference`, `tags` as `{ name, value }`, `template`
  with `id` and `parameters`, `messaging_profile_id`, `options.callback_url`; `scheduled_at` a
  preview field answered `422`), the `202` answer (`id`, `status`, `segments.count`,
  `last_error.code`), the 12-segment limit.
- [Create a batch of SMS messages](https://bird.com/docs/api/reference/create-sms-message-batch):
  up to 100 messages, all-or-nothing.
- [Authentication](https://bird.com/docs/api/authentication) and
  [Base URLs and regions](https://bird.com/docs/api/regions): `Authorization: Bearer`, the key
  prefix `bk_{region}_`, the hosts of `us1` and `eu1`, the form of a region code, `421` for a key
  of another region.
- [Error responses](https://bird.com/docs/api/errors),
  [E12xxx](https://bird.com/docs/api/errors/E12xxx) and
  [E07xxx](https://bird.com/docs/api/errors/E07xxx): the envelope, a status per `type`, the codes.
- [Rate limits](https://bird.com/docs/guides/rate-limits): `429` with `Retry-After`, the
  `sms_send` policy counted per request.
- [Webhooks & events](https://bird.com/docs/guides/webhooks),
  [SMS events](https://bird.com/docs/guides/sms/events) and
  [SMS callback URLs](https://bird.com/docs/guides/sms/callbacks): the three headers, the
  signature, the `whsec_` secrets, the rotation, the 5-minute tolerance, the envelope, the event
  types and their `data`, the callback signing secret.
- [The index of the docs](https://bird.com/api/llms.txt): the pages above.

Still missing there: a free call that every sending key may make (so there is no `ping` call) and
a longest `reference` (so none is checked).

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_BIRD_API_KEY=<a workspace key, bk_us1_... or bk_eu1_...> \
SMS_BIRD_CATEGORY=transactional \
SMS_BIRD_FROM=<a sender of the workspace> \
SMS_BIRD_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

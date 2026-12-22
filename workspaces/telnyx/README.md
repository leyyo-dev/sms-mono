<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██            ░██
   ░██            ░██
░████████░███████ ░██░████████ ░██    ░██░██    ░██
   ░██  ░██    ░██░██░██    ░██░██    ░██ ░██  ░██
   ░██  ░█████████░██░██    ░██░██    ░██  ░█████
   ░██  ░██       ░██░██    ░██░██   ░███ ░██  ░██
    ░████░███████ ░██░██    ░██ ░█████░██░██    ░██
                                      ░██
                                ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 telnyx
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-telnyx

The [Telnyx](https://telnyx.com) driver of the Leyyo SMS senders: `POST /v2/messages` of its
Messaging API through `HttpClient` of `@leyyo/http`, without Telnyx's SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TELNYX_CONFIG, SmsTelnyx } from '@leyyo/sms-telnyx';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsTelnyx.configure(SMS_TELNYX_CONFIG); // `main`, SMS_TELNYX_*
```

| Option               | `SMS_TELNYX_*`         | Default                  | What it is                                                                                                                |
| -------------------- | ---------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`             | `API_KEY`              | required                 | the API key, sent as a Bearer token                                                                                       |
| `messagingProfileId` | `MESSAGING_PROFILE_ID` | none                     | the messaging profile; needed for a number pool or a sender id                                                            |
| `profileSecret`      | `PROFILE_SECRET`       | none                     | the profile's secret, sent as `X-Profile-Secret` when it has one                                                          |
| `webhookUrl`         | `WEBHOOK_URL`          | the profile's            | where Telnyx sends the events of every message (`webhook_url`)                                                            |
| `webhookFailoverUrl` | `WEBHOOK_FAILOVER_URL` | the profile's            | where the events go when `webhookUrl` fails                                                                               |
| `useProfileWebhooks` | `USE_PROFILE_WEBHOOKS` | Telnyx's (`true`)        | whether the profile's webhooks are called too                                                                             |
| `autoDetect`         | `AUTO_DETECT`          | Telnyx's (`false`)       | Telnyx refuses a text over 765 GSM-7 (670 other) characters                                                               |
| `encoding`           | `ENCODING`             | the profile's            | `auto` (smart encoding, the smallest), `gsm7` (a text GSM-7 cannot hold is refused, 400) or `ucs2`; wins over the profile |
| `baseUrl`            | `BASE_URL`             | `https://api.telnyx.com` | the address of the API (a proxy, a test)                                                                                  |
| `insecure`           | `INSECURE_REASON`      | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback              |
| `from`               | `FROM`                 | none                     | the sender of the messages that give none                                                                                 |
| `callTimeoutMs`      | `CALL_TIMEOUT_MS`      | 1 minute                 | one send; also the client's limit; `0` for none                                                                           |
| `eager`              | `EAGER`                | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                             |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_TELNYX_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `messagingProfileId`, `profileSecret` and `baseUrl` are sealed. An empty API key stops
the connect (`leyyo.sms.telnyx.missing-credentials`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One recipient per call**: `to` is one number, so a message to several goes as several calls,
  four at a time (`deliverEach` of the base). A number Telnyx refuses (an invalid or unroutable
  number, a recipient who sent STOP) is a refused result with its error class as `reason`, as is a
  recipient whose status in the answer is already `sending_failed`, `delivery_failed` or `expired`
  (with that status as `reason`); any other error stops the send; when every number is refused
  the first error is thrown.
- **Body** (JSON): `from` (the message's or the connection's sender, as given),
  `messaging_profile_id`, `to` (E.164), `text`, `type: "SMS"`, `send_at` (`sendAt`, ISO 8601),
  `webhook_url`, `webhook_failover_url`, `use_profile_webhooks`, `auto_detect`, `encoding`. A scheduled
  message goes through the same endpoint with `send_at` (Telnyx also has
  `POST /v2/messages/schedule`, with the same fields).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                               | `field`    |
  | ---------------------------------------------------------------------------------- | ---------- |
  | no sender and no `messagingProfileId`, or a sender id without `messagingProfileId` | `from`     |
  | a `template`: Telnyx's templates are not SMS ones                                  | `template` |
  | a `validityMs`: the request has no validity (the profile's applies)                | `validity` |
  | a `sendAt` less than 5 minutes or more than 5 days out                             | `send-at`  |

- **Dropped**: `reference` and `tags` (the send request takes neither).
- **Answer** (200): `data.id` is the recipient's `messageId`, `data.parts` its `segments`.
- No retries, so no `Idempotency-Key` either (`docs/design.md`).

## Delivery reports

`report` reads Telnyx's messaging webhooks (`message.sent`, `message.finalized`):
`telnyx-signature-ed25519`, the base64 ed25519 signature of `{telnyx-timestamp}|{body}` under the
account's public key (`publicKey`, `SMS_TELNYX_PUBLIC_KEY`: the 32 bytes or an SPKI, base64), the
timestamp within 5 minutes. One report per recipient of `payload.to[]`: `queued` and `sending` are
`queued`, `sending_failed` and `delivery_failed` are `failed`, `delivery_unconfirmed` is `unknown`;
the code of the first error is the reason.

The public key of the portal (Keys & Credentials > Public Key) is the base64 of the raw 32 bytes
of the ed25519 key: Telnyx's own Node SDK calls it the "Base64 string from Mission Control",
decodes it and refuses anything but 32 bytes, and the Go, .NET and PHP samples of the webhook page
use the decoded bytes as the key. The page itself names no format, and its Java sample passes the
decoded bytes to `X509EncodedKeySpec` (an SPKI), so the driver keeps taking both: 32 bytes as the
raw key, anything else as an SPKI DER.

## Errors

The `code` of the first entry of `errors` first, then the status (`classOfStatus` of the base):

| Telnyx `code`                                                                                                                                                                                                                                                        | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 10001 (inactive number), 10009, 10010, 10038, 20001-20003, 20006, 20008, 20012-20017 (key, account, verification), 40010 (not 10DLC registered), 40013, 40100, 40305-40307, 40309, 40311-40315, 40320, 40321, 40325, 40329-40331 (sender, profile, region); 401, 403 | `SmsAuthenticationError` |
| 10002, 10016 (invalid number), 40001 (not routable), 40012, 40301, 40310, 40319 (invalid or incompatible `to`)                                                                                                                                                       | `SmsInvalidNumberError`  |
| 40002-40004, 40008, 40009, 40015, 40017, 40020 (spam, carrier refusal, body), 40300 (STOP), 40302, 40316, 40322, 40328 (content); another 4xx                                                                                                                        | `SmsRejectedError`       |
| 10011 (too many requests), 10039, 20100 (insufficient funds), 40011, 40016, 40018 (carrier limits), 40318 (queue full), 40333 (spend limit); 429                                                                                                                     | `SmsQuotaError`          |
| 10037 (service unavailable); 502, 503; Telnyx not reached                                                                                                                                                                                                            | `SmsUnavailableError`    |
| 10008 (request timeout); 408, 504; the client's or the call's time limit                                                                                                                                                                                             | `SmsTimeoutError`        |
| 10007 (unexpected error) and other 5xx; an answer without `data.id`                                                                                                                                                                                                  | `SmsProviderError`       |

The 400xx codes are mostly delivery errors that Telnyx reports later in `message.finalized`
webhooks; they are mapped in case the API answers them at once.

Relied on: [send a message](https://developers.telnyx.com/api/messaging/send-message) (Bearer
authentication, `from`, `messaging_profile_id`, a single `to`, `text`, `type`, `webhook_url`,
`webhook_failover_url`, `use_profile_webhooks`, `auto_detect`, `encoding`, `send_at`, no validity, `data.id`,
`data.parts`, `data.to[].status`, `{ errors: [{ code, title, detail }] }`),
[smart encoding](https://developers.telnyx.com/docs/messaging/messages/smart-encoding)
(`encoding`: `auto`, `gsm7`, `ucs2`), [schedule a message](https://developers.telnyx.com/docs/messaging/messages/schedule-message)
(5 minutes to 5 days ahead), [the messaging error codes](https://developers.telnyx.com/docs/messaging/messages/error-codes)
and [the API error codes](https://developers.telnyx.com/docs/development/api-fundamentals/api-errors),
read 2026-11-21.

For the public key of the webhooks, read 2026-12-19:
[receiving webhooks](https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks)
(`telnyx-signature-ed25519` is the "Base64-encoded Ed25519 signature" over
`{timestamp}|{json_payload}`, a timestamp older than 5 minutes is refused, the key is found under
Keys & Credentials > Public Key; no word on its format; Go
`ed25519.PublicKey(pubKeyBytes)` of the base64-decoded key, Java `X509EncodedKeySpec`),
[the webhook fundamentals](https://developers.telnyx.com/development/api-fundamentals/webhooks/receiving-webhooks)
(the exact body bytes, no format of the key either) and
[`src/lib/webhooks.ts` of telnyx-node](https://github.com/team-telnyx/telnyx-node/blob/master/src/lib/webhooks.ts)
("Telnyx provides keys in base64 format", `Invalid public key: expected 32 bytes`, imported as a
`raw` Ed25519 key).

## Tests

`smsSuite` and the driver's own checks run against a fake of the Messaging API on a local HTTP
server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches
the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_TELNYX_API_KEY=<API key> \
SMS_TELNYX_FROM=<a Telnyx number of the account> \
SMS_TELNYX_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_TELNYX_MESSAGING_PROFILE_ID` may stand for the sender (its number pool) or go with an
alphanumeric `SMS_TELNYX_FROM`.

<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

  ░██                    ░██░██
                            ░██
  ░██░██    ░██ ░███████ ░██░████████  ░███████
  ░██░██    ░██░██       ░██░██    ░██░██    ░██
  ░██░██    ░██ ░███████ ░██░██    ░██░█████████
  ░██░██   ░███       ░██░██░███   ░██░██
  ░██ ░█████░██ ░███████ ░██░██░█████  ░███████
  ░██
░███
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 jusibe
🟩 nigeria
🟩 africa
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-jusibe

The [Jusibe](https://jusibe.com) driver of the Leyyo SMS senders: the HTTP API
(`POST /smsapi/send_sms`) of the Nigerian provider through `HttpClient` of `@leyyo/http`, without an
SDK, the public key and the access token of the account as Basic. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_JUSIBE_CONFIG, SmsJusibe } from '@leyyo/sms-jusibe';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsJusibe.configure(SMS_JUSIBE_CONFIG); // `main`, SMS_JUSIBE_*
```

Jusibe reaches only Nigerian mobile numbers (MTN, Airtel, Glo, 9mobile). For other countries attach a
second connection with another driver.

| Option          | `SMS_JUSIBE_*`    | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `publicKey`     | `PUBLIC_KEY`      | required                    | the public key of the account ("API Keys" in the control panel), the username of Basic                       |
| `accessToken`   | `ACCESS_TOKEN`    | required                    | the access token of the account, the password of Basic                                                       |
| `from`          | `FROM`            | none                        | the sender ID of the messages that give none: up to 11 characters, never a number; Jusibe needs one          |
| `baseUrl`       | `BASE_URL`        | `https://jusibe.com/smsapi` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_JUSIBE_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`publicKey`, `accessToken` and `baseUrl` are sealed, `accessToken` secret. A missing or empty one of
the two credentials stops the connect (`leyyo.sms.jusibe.missing-credentials`). They go only in
`Authorization`, never in an address. The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the SMS credits of the account (`POST /get_credits`),
  which proves the credentials and sends nothing.
- **One recipient per call**, at most 4 at a time (`deliverEach`). Jusibe also has a bulk call
  (`/bulk/send_sms`), but it answers one id for all and only counts the invalid numbers later, never
  naming them, so a dropped number would look accepted.
- **Form body**: `to` (the number as in Jusibe's example, from its `0`: `+2348000000001` goes as
  `08000000001`), `from` and `message`.
- **Unicode**: Jusibe documents no flag and says nothing about characters outside GSM-7. The driver
  sends the text as it is; try such a text on your own number first.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                         | `field`    |
  | ---------------------------------------------------------------------------- | ---------- |
  | a recipient that is not `+234` and ten digits; one refuses the whole message | `to`       |
  | no sender, or a phone number or short code as the sender                     | `from`     |
  | a `template`: the API takes a text                                           | `template` |
  | a `sendAt`: the API sends at once                                            | `send-at`  |
  | a `validityMs`: the API has no validity                                      | `validity` |

- **Dropped**: `reference` and `tags`.
- **Answer**: `"status": "Sent"` with a `message_id` is an accepted message, the `message_id` its
  `messageId`; `sms_credits_used` its `segments` (one credit is one message of 160 characters). Any
  other answer with a `200` fails with `SmsProviderError` (`not-answered`) and leaves the recipient
  `unknown`: its message may have gone, so do not send it again blindly.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. Jusibe calls no address; it only has a status to ask for
(`/delivery_status` with the `message_id`), and its docs list no status but `Delivered`, so the
driver does not use it. The native client can ask for it.

## Errors

Jusibe documents two failures and no codes: `401` for the credentials and `400` for everything else,
so the class comes from the status (`classOfStatus` of the base):

| Jusibe                                                                                     | Error                    |
| ------------------------------------------------------------------------------------------ | ------------------------ |
| 401 (public key or access token), 403                                                      | `SmsAuthenticationError` |
| 400 (a wrong number, a sender, a text, no credits: Jusibe does not say which); another 4xx | `SmsRejectedError`       |
| 429                                                                                        | `SmsQuotaError`          |
| 502, 503; not reached                                                                      | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                            | `SmsTimeoutError`        |
| another 5xx; a `200` that is not the documented answer                                     | `SmsProviderError`       |

An account without credits therefore looks like refused recipients, not like `SmsQuotaError`: watch
the credits in the control panel. The body of the answer is in the sensitive params of the error of
the client, the cause of the SMS error.

Relied on: the [Jusibe API documentation](https://jusibe.com/docs) and the questions on its
[home page](https://jusibe.com/#faq), read 2026-12-28. Left open by them, and how the driver reads it:

- How the parameters of a `POST` are sent: a url-encoded form in the body, never the address.
- The form of `to` for one number: the one of the bulk example (`08033333333`).
- The longest text and a limit of requests: none is given, so none is set.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Nigerian numbers of the tests (`+234 800 000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_JUSIBE_PUBLIC_KEY=<the public key of the account> \
SMS_JUSIBE_ACCESS_TOKEN=<the access token of the account> \
SMS_JUSIBE_FROM=<the sender ID> \
SMS_JUSIBE_TEST_TO=<the recipient, a Nigerian number in E.164> \
npx vitest run test/live.test.ts
```

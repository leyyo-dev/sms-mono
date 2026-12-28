<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                        ░██                                               ░██                 ░██
                                                        ░██                                               ░██                 ░██
 ░███████ ░█████████████  ░███████  ░████████ ░██████░████████░███████ ░██    ░██    ░██░██████ ░██    ░██░████████ ░██    ░██░████████
░██       ░██   ░██   ░██░██       ░██    ░██      ░██  ░██  ░██    ░██░██    ░██    ░██     ░██░██    ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██ ░███████  ░██  ░█████████ ░██  ░████  ░██ ░███████░██    ░██░██    ░██░██    ░██░██    ░██
       ░██░██   ░██   ░██       ░██░██   ░███░██   ░██  ░██  ░██         ░██░██ ░██░██ ░██   ░██░██   ░███░██    ░██░██   ░███░███   ░██
 ░███████ ░██   ░██   ░██ ░███████  ░█████░██ ░█████░██  ░████░███████    ░███   ░███   ░█████░██░█████░██░██    ░██ ░█████░██░██░█████
                                          ░██                                                          ░██
                                    ░███████                                                     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsgatewayhub
🟩 india
🟩 asia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsgatewayhub

The [SMSGatewayHub](https://www.smsgatewayhub.com) (India) driver of the Leyyo SMS senders:
`POST /api/mt/SendSMS` of its SMS API through `HttpClient` of `@leyyo/http`, without an SDK, the API
key of the account in the JSON body. SMS only: the driver never calls its voice, WhatsApp, RCS or
e-mail APIs. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSGATEWAYHUB_CONFIG, SmsSmsgatewayhub } from '@leyyo/sms-smsgatewayhub';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsSmsgatewayhub.configure(SMS_SMSGATEWAYHUB_CONFIG); // `main`, SMS_SMSGATEWAYHUB_*
```

The operators of India check every message against the DLT registration: the sender ID, the entity
and the content template its text matches. The template belongs to the connection, so each template
has a connection of its own:

```ts
import { SmsSmsgatewayhub } from '@leyyo/sms-smsgatewayhub';

SmsSmsgatewayhub.named('otp').configure({
  apiKey: process.env.SMSGATEWAYHUB_API_KEY ?? '',
  from: 'VELOIN',
  channel: 'otp',
  entityId: '1101000000000000001',
  dltTemplateId: '1107000000000000001', // "{#numeric#} is your Velo code"
});
```

| Option          | `SMS_SMSGATEWAYHUB_*` | Default                         | What it is                                                                                                                      |
| --------------- | --------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`        | `API_KEY`             | required                        | the API key of the account, under "API Settings" of the panel                                                                   |
| `from`          | `FROM`                | none                            | the sender ID of the messages that give none: to India a header of 6 letters or digits approved on DLT; every message needs one |
| `channel`       | `CHANNEL`             | `transactional`                 | `transactional` (2, also service messages), `promotional` (1), `otp` (OTP) or `international` (INT)                             |
| `entityId`      | `ENTITY_ID`           | none                            | the DLT Principal Entity ID; required but for `international`                                                                   |
| `dltTemplateId` | `DLT_TEMPLATE_ID`     | none                            | the id of the DLT content template the texts match exactly; required but for `international`                                    |
| `route`         | `ROUTE`               | the account's                   | the id of the route assigned to the account                                                                                     |
| `reportSecret`  | `REPORT_SECRET`       | none                            | the secret of the address of the webhook (`?secret=`), checked by `report`                                                      |
| `baseUrl`       | `BASE_URL`            | `https://www.smsgatewayhub.com` | the address of the API: a proxy, a test                                                                                         |
| `insecure`      | `INSECURE_REASON`     | none                            | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`     | 1 minute                        | one send; also the client's limit; `0` for none                                                                                 |
| `eager`         | `EAGER`               | off                             | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                                   |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSGATEWAYHUB_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.smsgatewayhub.missing-api-key`), and so does a missing DLT id of a connection
to India (`leyyo.sms.smsgatewayhub.missing-dlt`). The key goes only in the body, never in an address.
The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no
call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** and **`ping`** make no call: SMSGatewayHub reads the balance only with the key in the
  address (`GET /api/mt/GetBalance?APIKey=`), where proxies and logs keep it. A wrong key shows on
  the first send.
- **One request per message**: `Messages` holds one entry per recipient, in E.164 without `+`
  (`91…`), at most 100 (`SMS_SMSGATEWAYHUB_MAX_RECIPIENTS`, the limit documented for the GET call;
  none is given for the JSON one).
- **JSON body**: `Account` with `APIkey`, `SenderId`, `Channel`, `DCS`, `EntityId` and `Route`, and
  per message `Text`, `DLTTemplateId` and `Number`. `DCS` is `8` for a text that needs Unicode
  (Hindi and other regional languages), else `0`. The channel `international` sends no DLT ids.
- **Promotional** messages are delivered only between 10:00 and 21:00 in India, and not to numbers
  that blocked them.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                          | `field`    |
  | --------------------------------------------------------------------------------------------- | ---------- |
  | no sender or a phone number; to India a sender that is not 6 letters or digits                | `from`     |
  | a `template`: a DLT template checks the text, it does not make it; give the whole text        | `template` |
  | more than 100 recipients                                                                      | `to`       |
  | a `sendAt`: `schedtime` is documented only for the GET call, which has the key in the address | `send-at`  |
  | a `validityMs`: the API has none                                                              | `validity` |

- **Dropped**: `reference` and `tags`.
- **Answer**: `ErrorCode` `000` (or `0`) is a request that was taken. The `JobId` is the send's
  `messageId`; `MessageData` holds an entry per recipient, matched by its `Number`, whose `MessageId`
  is the `messageId` of the result. A recipient without one has the reason `not-answered`: its
  message may have gone, so do not send it again blindly. When no recipient has one, the send fails
  with `SmsProviderError` and every recipient is `unknown`; the answer is in the error's sensitive
  params. Any other code says that nothing was sent for the request, also with several recipients.
- An accepted message can still fail at the operator, for example at the DLT check; only its
  delivery report says so.
- No retries (`retry: false`).

## Delivery reports

`report` reads the events SMSGatewayHub posts to the webhook address set in its panel, checked by the
secret of that address: give it with `?secret=<reportSecret>` (`SMS_SMSGATEWAYHUB_REPORT_SECRET`),
since SMSGatewayHub documents no signature.

An event is a JSON object with `mobile`, `message_id`, `status` and `time`. `message_id` is the
`messageId` of the recipient's result, not of the send. The documented `mobile` has 10 digits without
a country code, so there is a `to` only for one with the code of India (`91` and 10 digits). `time`
has no time zone, so `at` is left out. An event without a status (an incoming message) answers no
report.

`Delivered` is `delivered`, `Message in Queue` `queued`, `Submitted to Carrier` `sent`, `Expired`
`expired`, `Undelivered` `failed`, `Rejected` `rejected`, in any case, and any other `unknown`; the
status is the reason of the ones not on their way. SMSGatewayHub shows one event as an example
(`DELIVERED`) and names the other states only for its panel, so check the first events of your
account.

## Errors

The `ErrorCode` first (also in a `200`), then the status (`classOfStatus` of the base); the code is
the `reason`:

| SMSGatewayHub                                                                                                                                                                                                | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `001`, `007` (the key), `008`, `009`, `014` (an account that is not active or locked), `010` (the API is not enabled), `011` (the IP address), `015` (a sender not approved or not of the account); 401, 403 | `SmsAuthenticationError` |
| `021` (credits); 429                                                                                                                                                                                         | `SmsQuotaError`          |
| `013` (a number that is not valid)                                                                                                                                                                           | `SmsInvalidNumberError`  |
| `003` to `005`, `012` (the length of the text), `017` to `020`, `022`, `023`, `024` (the text does not match the DLT template), `025`, `026`, `027` (no opt-in); another 4xx                                 | `SmsRejectedError`       |
| 502, 503; SMSGatewayHub not reached                                                                                                                                                                          | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                              | `SmsTimeoutError`        |
| `006` (a generic error), any other code in a `200`; another 5xx; an answer without a message id                                                                                                              | `SmsProviderError`       |

Relied on: [the API documentation](https://www.smsgatewayhub.com/free-sms-gateway-developer-api) and
its PDF, [the error codes](https://www.smsgatewayhub.com/api-error-codes),
[the HTTP API](https://www.smsgatewayhub.com/swagger/ui/index) (the 100 numbers),
[the message states](https://www.smsgatewayhub.com/live-delivery-reports) and
[the webhooks](https://www.smsgatewayhub.com/blog/what-are-webhooks-how-they-work-with-smsgatewayhub),
read 2026-12-28. Left open by them: the answer of the JSON call (read as the one of the GET call),
`Route` in JSON (shown only in the XML form of the same request), the limit of its recipients, and
the length of an international sender.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Indian number of the webhook tests is made up: none starts with `0`.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSGATEWAYHUB_API_KEY=<the API key of the account> \
SMS_SMSGATEWAYHUB_FROM=<an approved sender ID> \
SMS_SMSGATEWAYHUB_ENTITY_ID=<the DLT Principal Entity ID> \
SMS_SMSGATEWAYHUB_DLT_TEMPLATE_ID=<the DLT content template> \
SMS_SMSGATEWAYHUB_TEST_TEXT=<a text that matches the template> \
SMS_SMSGATEWAYHUB_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSGATEWAYHUB_CHANNEL=international` needs neither DLT id.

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
 ░███████ ░█████████████  ░███████  ░███████ ░██████  ░████████░██ ░███████
░██       ░██   ░██   ░██░██       ░██    ░██     ░██░██    ░██░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░█████████░███████░██    ░██░██░█████████
       ░██░██   ░██   ░██       ░██░██      ░██   ░██░██   ░███░██░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░█████░██░█████░██░██ ░███████
                                                            ░██
                                                      ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smseagle
🟩 gateway-device
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smseagle

The [SMSEagle](https://www.smseagle.eu) driver of the Leyyo SMS senders: the API v2
(`POST /api/v2/messages/sms`) of the hardware SMS gateway through `HttpClient` of `@leyyo/http`,
without an SDK. The gateway is a device in your own network that sends from its SIM cards; its
software must be 5.0 or higher. SMS only: the driver never sends Signal, WhatsApp, MMS or e-mail
messages. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSEAGLE_CONFIG, SmsSmseagle } from '@leyyo/sms-smseagle';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsSmseagle.configure(SMS_SMSEAGLE_CONFIG); // `main`, SMS_SMSEAGLE_*
```

One-time codes before everything else in the queue, from the second modem:

```ts
import { SmsSmseagle } from '@leyyo/sms-smseagle';

SmsSmseagle.named('otp').configure({
  baseUrl: 'https://sms-gateway.velo.example',
  accessToken: process.env.SMSEAGLE_KEY ?? '',
  priority: 9,
  modemNo: 2,
});
```

| Option          | `SMS_SMSEAGLE_*`  | Default      | What it is                                                                                                   |
| --------------- | ----------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| `baseUrl`       | `BASE_URL`        | required     | the address of the device, as its web interface has it, without `/api/v2`                                    |
| `accessToken`   | `ACCESS_TOKEN`    | required     | an API v2 key of the device, sent as the header `access-token`                                               |
| `modemNo`       | `MODEM_NO`        | the device's | `modem_no` of every message: the modem that sends, 1 to 8, on a device with several                          |
| `priority`      | `PRIORITY`        | the device's | `priority` of every message, 0 to 9: a higher one is queued earlier                                          |
| `reportSecret`  | `REPORT_SECRET`   | none         | the "API key of your service" of the webhook rule, checked by `report`                                       |
| `insecure`      | `INSECURE_REASON` | none         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute     | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

There is no `FROM`: a modem sends from the number of its SIM card, so a message or a connection
with a `from` is refused.

`baseUrl`, `accessToken` are sealed; `accessToken` and `reportSecret` secret. The connect stops
without an address (`leyyo.sms.smseagle.missing-base-url`), without a key
(`leyyo.sms.smseagle.missing-credentials`) and with a `modemNo` or `priority` out of its range
(`leyyo.sms.smseagle.out-of-range`). The key goes only in its header, never in an address or a
body, which the device would take too. The client sends no correlation id, no baggage and no
`Authorization`. `connectTimeoutMs` is not used: opening makes no call.

## The device

- **The key**: Settings > API > API v2 > Create API key. It is shown once. Only the methods switched
  on for the key can be called: sending an SMS, and the software version when `ping` is used.
- **HTTPS**: the examples of SMSEagle call the device over plain `http`, which shows the key and
  every message to the network. Give the device a certificate and use `https`. A certificate of a
  private CA, or its own self-signed one, is trusted through `NODE_EXTRA_CA_CERTS` of Node.js; never
  turn the check of certificates off.
- **Plain `http`** off loopback is refused when the connection is attached, or at start for a
  config (`leyyo.core.transport.refused`), also to a private address (`http://192.168.0.100`): the
  own network is no protection by itself. When it is closed for the gateway, say so:
  `insecure: { reason }` (`SMS_SMSEAGLE_INSECURE_REASON`), or the trusted network of the deployment
  (`TRANSPORT_TRUSTED_HOSTS` with `TRANSPORT_TRUSTED_REASON`). Loopback needs neither.
- **Redirects** are not followed: give the `https` address of a device that sends port 80 to 443, else
  every send fails with `SmsProviderError`.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the software version of the device
  (`GET /api/v2/device/version`), which proves the key and sends nothing. It fails with
  `SmsAuthenticationError` for a key without the permission for that method, even when the key may
  send. It says nothing about the SIM card or the cellular network.
- **One request per message**: every recipient in `to`, in E.164 with `+`. The docs give no limit of
  recipients, so the driver sets none.
- **JSON body**: `to`, `text`, `encoding` (`unicode` for a text that needs UCS-2, else `standard`),
  `date` (`sendAt`, rounded up to the second, in UTC with its offset: `2027-03-01T09:30:01+00:00`),
  `validity`, `oid` (the `reference`), `priority` and `modem_no`. `flash`, `send_after`,
  `send_before`, `test`, and the contacts and groups of the phonebook are not sent.
- **Validity**: the device takes only 5, 10 and 30 minutes, 1, 2, 4 and 12 hours, 1, 2 and 5 days,
  and 1, 2 and 4 weeks (28 days). Any other `validityMs` is refused, never rounded.
- **Reference**: `oid`, which the device gives back with a reply from the same number; one longer
  than 36 characters is dropped. SMSEagle asks for a unique one.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                   | `field`    |
  | ---------------------------------------------------------------------- | ---------- |
  | a sender, of the message or the connection: the SIM card is the sender | `from`     |
  | a `template`: those of the web interface are not in the API            | `template` |
  | a `validityMs` the device does not list                                | `validity` |

- **Dropped**: `tags`.
- **Answer**: an entry per recipient, matched by its `number`, not by its position; the one entry of
  a send to one recipient is hers in any form. `queued` with an `id` is accepted, the `id` its
  `messageId`. Accepted means queued on the device: a modem without a signal or a SIM card without
  credit shows only later, in the status of the message.
- **Anything else is not accepted**: the docs show no entry of a refused recipient and no other
  status. Such a recipient has the reason `status-<status>`, or `not-answered` when the answer
  leaves it out or gives no id. When nobody was accepted the send fails with `SmsProviderError` and
  every recipient is `unknown`: look at the device before sending again.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the webhooks of the device about outgoing messages. In Automation > General >
Webhooks, create one rule for each of "Sent message", "Delivery report" and "Sending error", with:

- **URL**: the address of the application. SMSEagle rejects local and private addresses here, so the
  device must reach the application at a public one, over `https`.
- **URL method**: `POST` with the content type `JSON`. `GET` works too, but the application then
  needs that route, and the key is in the address and so in access logs. `FormData` is read when the
  body is url-encoded; the manual does not say which form it has, and a multipart one is refused.
- **API key of your service**: the value of `reportSecret` (`SMS_SMSEAGLE_REPORT_SECRET`), which the
  device sends as `apikey`; it signs no webhook. A webhook without it, or with another one, is
  refused (`SmsReportSignatureError`, 401).
- **Customize parameter names**: off.

Answer `200`; anything else is tried again at the interval of the device, for up to 24 hours. "Delivery
reports" in Settings > SMS / MMS > Messages decides whether the device asks the operator for one.

The `messageId` is `msgid`, the id of the recipient's result. `timestamp` is on the clock of the
device without a time zone, so `at` is left out. The manual calls `sender` only "Sender number", so
there is no `to`. Do not point a rule for incoming messages at the same route: an incoming call, or a
message without a `status`, answers no report, but the manual does not promise that an incoming
message has none.

| Status of SMSEagle                                  | Status      |
| --------------------------------------------------- | ----------- |
| `queued`                                            | `queued`    |
| `SendingOK`, `SendingOKNoReport`, `DeliveryPending` | `sent`      |
| `DeliveryOK`                                        | `delivered` |
| `DeliveryFailed`, `SendingError`, `Error`           | `failed`    |
| `DeliveryUnknown`, `Reserved`, another              | `unknown`   |

The manual does not list the statuses of a webhook; these are the ones of the API, read in both of
its spellings (`DeliveryOK`, `delivery_ok`). The status is the reason of a failed or unknown one.

## Errors

The API has no error codes: a `400` names the wrong field, the others have a text. The field is the
`reason` (`smseagle-to`); the texts stay in the sensitive params:

| SMSEagle                                                                               | Error                    |
| -------------------------------------------------------------------------------------- | ------------------------ |
| 401 (the key), 403 (a method the key may not call)                                     | `SmsAuthenticationError` |
| 400 that names `to`                                                                    | `SmsInvalidNumberError`  |
| another 400; 404, 405 (a wrong address, or a software without the API v2); another 4xx | `SmsRejectedError`       |
| 429                                                                                    | `SmsQuotaError`          |
| 502, 503; the device not reached                                                       | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                        | `SmsTimeoutError`        |
| 500, another 5xx; an answer that queued nobody                                         | `SmsProviderError`       |

Relied on: the [API v2 reference](https://www.smseagle.eu/docs/apiv2/) (its
[OpenAPI file](https://www.smseagle.eu/docs/apiv2/openapi.yaml)), the
[user's manual 7.00](https://docs.smseagle.eu/en/docs/7.00/nxs-9700/08-automation.html) (webhooks, API
keys, SMS settings) and the help center
([sender ID](https://support.smseagle.eu/hc/en-us/articles/360036847474)), read 2026-12-28. Left open
by them, and how the driver reads it:

- The answer for a recipient the device does not take: never accepted, never surely refused.
- The form of `number` in the answer (the example has no country code): compared by its digits, with or
  without `+` or `00`.
- The schema lists `to`, `contacts` and `groups` as required, its text asks for one of them: only `to`
  is sent, as in SMSEagle's own example in Java.
- The longest text and a limit of requests: none is given, so none is set.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API v2 on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSEAGLE_BASE_URL=<the address of the device> \
SMS_SMSEAGLE_ACCESS_TOKEN=<an API v2 key that may send SMS and read the version> \
SMS_SMSEAGLE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSEAGLE_INSECURE_REASON` lets a device on plain `http` through.

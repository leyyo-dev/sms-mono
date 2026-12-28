<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                                                    ░██
   ░██                                                    ░██
░████████░██████  ░████████░████████ ░██    ░██ ░██████░████████
   ░██        ░██░██    ░██░██    ░██░██    ░██      ░██  ░██
   ░██   ░███████░██    ░██░██    ░██░██    ░██ ░███████  ░██
   ░██  ░██   ░██░██   ░███░██    ░██░██   ░███░██   ░██  ░██
    ░████░█████░██░█████░██░██    ░██ ░█████░██ ░█████░██  ░████
                        ░██                 ░██
                        ░██           ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 taqnyat
🟩 saudi-arabia
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-taqnyat

The [Taqnyat](https://www.taqnyat.sa) (Saudi Arabia) driver of the Leyyo SMS senders:
`POST /v1/messages` of its SMS API through `HttpClient` of `@leyyo/http`, without an SDK, the
bearer token of an application of the account in `Authorization`. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TAQNYAT_CONFIG, SmsTaqnyat } from '@leyyo/sms-taqnyat';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsTaqnyat.configure(SMS_TAQNYAT_CONFIG); // `main`, SMS_TAQNYAT_*
```

| Option          | `SMS_TAQNYAT_*`   | Default                  | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `token`         | `TOKEN`           | required                 | the bearer token of an application of the account (portal: Developer, Application, with the SMS service)     |
| `from`          | `FROM`            | none                     | the sender name of the messages that give none, as the account shows it (case sensitive); Taqnyat needs one  |
| `baseUrl`       | `BASE_URL`        | `https://api.taqnyat.sa` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_TAQNYAT_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`token` and `baseUrl` are sealed, `token` secret. A missing or empty token stops the connect
(`leyyo.sms.taqnyat.missing-token`). Taqnyat also takes the token in the query of an address
(`bearerTokens`); the driver never does. The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call. The account can limit the API to given IP
addresses and countries (errors 102 and 103).

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance of the account
  (`GET /account/balance`), which proves the token and sends nothing.
- **One request per message**: every recipient in `recipients`, in E.164 without `+`, at most 1000
  (`SMS_TAQNYAT_MAX_RECIPIENTS`, error 22 above).
- **JSON body**: `sender`, `recipients` and `body` (the text, UTF-8; Taqnyat documents no flag for
  Unicode), or `templateName` and `variables` for a template. A sender name may hold a `.`
  (`senderChars`; `Taqnyat.sa` in Taqnyat's own specification).
- **Templates**: `template.id` is the name of a template active for the account and the sender,
  `template.data` its variables by name. `campaignName` is not sent.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                   | `field`    |
  | -------------------------------------------------------------------------------------- | ---------- |
  | no sender, or a phone number as the sender: Taqnyat takes a sender name of the account | `from`     |
  | more than 1000 recipients                                                              | `to`       |
  | a `validityMs`: the request has no validity                                            | `validity` |
  | a `sendAt`: `scheduledDatetime` names no time zone, so it could go hours off           | `send-at`  |

- **Dropped**: `reference` and `tags` (the request carries neither).
- **Answer** (201): the `messageId` is one for the whole request, so it is the send's `batchId` and
  `messageId` and no recipient has its own. `accepted` and `rejected` are texts of numbers
  (`[966500000000,]`), matched by number: a rejected one is a refused result with the reason
  `rejected` (Taqnyat gives none), and a send that has only these fails with `SmsRejectedError`.
  Some examples mask the numbers (`966********`): when none was rejected and as many were accepted
  as were sent, all were taken. A recipient the answer leaves out has the
  reason `not-answered`: its message may have gone, so do not send it again blindly. When none was
  accepted and one is `not-answered`, or the answer has no `messageId`, the send fails with
  `SmsProviderError` and every recipient is `unknown`; the answer is in the error's sensitive
  params.
- **Parts** are the base's count: `msgLength` is documented only as "your message length".
- No retries (`retry: false`), and Taqnyat documents no idempotency key: a send that timed out may
  have gone.

## Delivery reports

None: `report` fails with `leyyo.sms.report.unsupported`. Taqnyat has a webhook (set in the portal
with a pass phrase the receiver answers, up to three attempts), but documents neither its fields and
statuses nor a signature: its example shows the answer of the senders call.

## Errors

The error code first (also in a `200`), then the status (`classOfStatus` of the base). The template
errors carry an `errorCode`; the examples of the others carry only the text of the error table
(`Your balance is 0`), so the driver reads the code from that text. The code is the `reason`.

| Taqnyat                                                                                                                                                  | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `13`, `14`, `24` (the sender name), `18` (stopped by the support), `101` (API sending off), `102` (IP address), `103` (country), `104` (proxy); 401, 403 | `SmsAuthenticationError` |
| `2`, `3` (balance); 429                                                                                                                                  | `SmsQuotaError`          |
| `15` (numbers missing or incorrect)                                                                                                                      | `SmsInvalidNumberError`  |
| `16`, `17`, `22`, `131` to `139` (the template and its variables); another 4xx                                                                           | `SmsRejectedError`       |
| `6` (the SMS API does not respond); 502, 503; Taqnyat not reached                                                                                        | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                          | `SmsTimeoutError`        |
| `21`, `130` (the template could not be checked), an unknown code in a `200`; another 5xx; an answer that leaves a recipient out                          | `SmsProviderError`       |

Relied on: [the SMS API documentation](https://dev.taqnyat.sa/en/doc/sms/) and the
[OpenAPI specification](https://github.com/taqnyat/OpenAPI/blob/main/sms/v1/openapi.yaml) it links
to, read 2026-12-28. Left open by them: the time zone of `scheduledDatetime`, how far ahead it may
be, the longest text, whether a sender may be a number, the reason of a rejected number, and the
webhook's payload.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_TAQNYAT_TOKEN=<the bearer token of an application> \
SMS_TAQNYAT_FROM=<an active sender name> \
SMS_TAQNYAT_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

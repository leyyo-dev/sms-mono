<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░█████████████  ░███████  ░███████  ░███████ ░██████  ░████████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██     ░██ ░██    ░██
░██   ░██   ░██░██    ░██░██       ░█████████░███████ ░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██      ░██   ░██ ░██    ░██
░██   ░██   ░██ ░███████  ░███████  ░███████ ░█████░██░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 mocean
🟩 malaysia
🟩 asia
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-mocean

The [MoceanSMS](https://moceansms.com) driver of the Leyyo SMS senders: `POST /rest/2/sms` of
the Mocean API (`https://rest.moceanapi.com`) through `HttpClient` of `@leyyo/http`, without the
SDK; a form body, an API token as `Authorization: Bearer` or the API key and secret in the form.
It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_MOCEAN_CONFIG, SmsMocean } from '@leyyo/sms-mocean';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMocean.configure(SMS_MOCEAN_CONFIG); // `main`, SMS_MOCEAN_*
```

| Option          | `SMS_MOCEAN_*`    | Default                      | What it is                                                                                                   |
| --------------- | ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiToken`      | `API_TOKEN`       | none                         | an API token of the account (API Account, Generate Token), sent as `Bearer`; instead of the key and secret   |
| `apiKey`        | `API_KEY`         | none                         | `mocean-api-key`, with `apiSecret`; instead of the token                                                     |
| `apiSecret`     | `API_SECRET`      | none                         | `mocean-api-secret`                                                                                          |
| `baseUrl`       | `BASE_URL`        | `https://rest.moceanapi.com` | the address of the API (a proxy, a test)                                                                     |
| `notifyUrl`     | `NOTIFY_URL`      | none                         | `mocean-dlr-url`: where Mocean sends the delivery reports; with it every send asks for them                  |
| `reportSecret`  | `REPORT_SECRET`   | none                         | the secret of the address of the delivery reports (`?secret=`)                                               |
| `insecure`      | `INSECURE_REASON` | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | none                         | the sender of the messages that give none; Mocean needs one                                                  |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                     | one send or ping; also the client's limit; `0` for none                                                      |
| `eager`         | `EAGER`           | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_MOCEAN_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiToken`, `apiKey`, `apiSecret` and `baseUrl` are sealed. The connect stops without a token or
without both the key and the secret (`leyyo.sms.mocean.missing-credentials`), and with a token
and a key or secret at once (`leyyo.sms.mocean.two-credentials`). The client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. `ping` reads the balance (`GET /rest/2/account/balance`) with a
  token; with the key and secret it makes no call, since that read takes them only in the query
  string, where logs and proxies keep it.
- **One request per message**: every recipient in `mocean-to`, comma separated, at most 500
  (`SMS_MOCEAN_MAX_RECIPIENTS`).
- **Form**: `mocean-api-key` and `mocean-api-secret` (key authentication only), `mocean-from`
  (a sender id as it is, a phone number without `+`), `mocean-to` (numbers with their country
  code, without `+`), `mocean-text`, `mocean-charset=UTF-8` (Mocean switches a non-GSM text to
  UCS-2 itself), `mocean-validity` (`validityMs` in seconds, rounded up, at least 1),
  `mocean-schedule` (`sendAt` as `YYYY-MM-DD hh:mm:ss` on the wall clock of Malaysia, GMT+8;
  Mocean schedules on a best-effort basis), `mocean-dlr-mask=1` and `mocean-dlr-url` (with
  `notifyUrl`), `mocean-resp-format=JSON`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                 | `field`    |
  | ------------------------------------ | ---------- |
  | no sender: `mocean-from` is required | `from`     |
  | a `template`: the SMS API has none   | `template` |
  | more than 500 recipients (status 27) | `to`       |

- **Dropped**: `reference` and `tags` (the API carries neither).
- **Answer** (HTTP 202): an entry per recipient, `status`, `receiver` and `msgid`; the `msgid` is
  the recipient's `messageId`. An entry with a non-zero status is a refused result with the reason
  `mocean-status-<status>`; when every recipient is refused (status 1 answers one entry for the
  whole request), the send fails with the class of the first status. An answer without entries
  fails with `SmsProviderError`. There is no batch id.
- **Parts**: the answer has no count, so `segments` is the base's count.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the reports Mocean sends to `mocean-dlr-url` (a `PUT` with a form body), checked by
the secret of the address: give `notifyUrl` with `?secret=<reportSecret>`
(`SMS_MOCEAN_REPORT_SECRET`), since Mocean signs no report. The `messageId` is `mocean-msgid`;
`mocean-dlr-status` `1` is `delivered`, `2` `failed`, `3` `expired`, anything else `unknown`;
`mocean-error-code` other than `000` is the reason. The recipient is `mocean-from` (the docs call
it the original recipient; `mocean-to` is the sender). The report carries no time. Mocean sends a
report again for up to 36 hours until it gets 200.

## Errors

The `status` of the answer first (in a 202, or in the body of an error answer), then the HTTP
status (`classOfStatus` of the base):

| Mocean status                                                                                                                | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 1 (authorization failed), 4 (destination not on the allowlist), 8, 44 (sender id), 48, 49 (sender block/allowlist); 401, 403 | `SmsAuthenticationError` |
| 6 (no destination), 28 (invalid destination), 65 (destination not found)                                                     | `SmsInvalidNumberError`  |
| 5, 9, 10, 17, 19, 20, 23, 26, 27, 29, 34, 37, 50, 69, 70, 73, another status of an entry; another 4xx                        | `SmsRejectedError`       |
| 2 (insufficient balance), 32 (throttled), 43 (flooding); 429                                                                 | `SmsQuotaError`          |
| 40 (maintenance); 502, 503; not reached                                                                                      | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                              | `SmsTimeoutError`        |
| 24 (unknown error), 45 (system error); another 5xx; an answer without entries                                                | `SmsProviderError`       |

Relied on: [Mocean API documentation](https://moceanapi.com/docs/#send-sms) (the endpoint, the
API token as `Bearer`, every form field, the 500 recipients of a request, Malaysia time of
`mocean-schedule`, validity in seconds, the JSON answer, the status codes, the delivery report
and its codes, the balance) and its [key and secret version](https://moceanapi.com/docs/v2/)
(`mocean-api-key` and `mocean-api-secret` in the form), read 2026-12-18. The docs name no HTTP
status of an error and no limit of the sender or the text; the statuses above are the base's
reading of an error answer.

## Tests

`smsSuite` and the driver's own checks run against a fake of the Mocean API on a local HTTP
server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches
the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it waits for
an account and prints no value:

```sh
SMS_MOCEAN_API_TOKEN=<an API token> \
SMS_MOCEAN_FROM=<a sender id of the account> \
SMS_MOCEAN_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_MOCEAN_API_KEY` and `SMS_MOCEAN_API_SECRET` may stand for the token.

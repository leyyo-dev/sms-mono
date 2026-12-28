<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                     ░██                    ░██
                                     ░██                    ░██
 ░███████  ░███████ ░████████  ░████████░████████ ░██    ░██░██ ░███████  ░███████
░██       ░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██░██░██       ░██    ░██
 ░███████ ░█████████░██    ░██░██    ░██░██    ░██░██    ░██░██ ░███████ ░█████████
       ░██░██       ░██    ░██░██   ░███░███   ░██░██   ░███░██       ░██░██
 ░███████  ░███████ ░██    ░██ ░█████░██░██░█████  ░█████░██░██ ░███████  ░███████
                                        ░██
                                        ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sendpulse
🟩 ukraine
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sendpulse

The [SendPulse](https://sendpulse.com) (Ukraine) driver of the Leyyo SMS senders: `POST /sms/send`
of its API through `HttpClient` of `@leyyo/http`, without an SDK, with a token of the account's
OAuth 2.0 client credentials. SMS only: none of SendPulse's other channels. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SENDPULSE_CONFIG, SmsSendpulse } from '@leyyo/sms-sendpulse';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsSendpulse.configure(SMS_SENDPULSE_CONFIG); // `main`, SMS_SENDPULSE_*
```

| Option          | `SMS_SENDPULSE_*` | Default                     | What it is                                                                                                      |
| --------------- | ----------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `clientId`      | `CLIENT_ID`       | required                    | the client ID of the account ("Settings > API > Client credentials")                                            |
| `clientSecret`  | `CLIENT_SECRET`   | required                    | the client secret of the account                                                                                |
| `from`          | `FROM`            | none                        | the sender of the messages that give none, at most 11 characters; SendPulse needs one                           |
| `route`         | `ROUTE`           | none                        | `national` or `international` per country (`UA=national;BY=international`); SendPulse's own choice when missing |
| `baseUrl`       | `BASE_URL`        | `https://api.sendpulse.com` | the address of the API and its token endpoint: a proxy, a test                                                  |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                                 |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                   |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SENDPULSE_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`clientId`, `clientSecret` and `baseUrl` are sealed, `clientSecret` is secret. A missing one of the
two stops the connect (`leyyo.sms.sendpulse.missing-credentials`). The client sends no correlation
id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

## The token

The first send or ping trades the credentials for an access token (`POST /oauth/access_token`),
which SendPulse keeps valid for an hour; the driver keeps it in memory and takes a new one before it
ends. When SendPulse refuses the token of a send (401), that send fails with
`SmsAuthenticationError`, its recipient `unsent`, and the next one takes a new token. When no token
comes, nothing was sent: every recipient is `unsent`. A static API key of SendPulse is not
supported.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`GET /user/balance/detail`), which proves
  the credentials and sends nothing.
- **One campaign per recipient**, at most 4 calls at a time (`deliverEach`): `/sms/send` takes a list, but its answer only counts the numbers
  it did not take (`exceptions`), without naming them. An error of the account (credentials,
  balance), a timeout or a 5xx stops the send; the recipients not called yet are `unsent`. SendPulse takes
  10 requests per second (more is `SmsQuotaError`), so this driver is not one for bulk lists.
- **JSON body**: `sender`, `phones` with the one number in E.164 without `+` (`380…`), `body`, and
  `route` when the connection has one. SendPulse documents no flag for Unicode.
- **Checked by SendPulse**: every message goes through an automated check first and may leave some
  minutes later. An accepted recipient is a campaign that was made, not a message that was sent.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                    | `field`    |
  | --------------------------------------------------------------------------------------- | ---------- |
  | a message without a sender, or a phone number as the sender                             | `from`     |
  | a `template`: a campaign takes a text                                                   | `template` |
  | a `sendAt`: `date` (`YYYY-MM-DD HH:MM:SS`) names no time zone, so it could go hours off | `send-at`  |
  | a `validityMs`: the API has none                                                        | `validity` |

- **Dropped**: `reference` and `tags`; the API has no field for them.
- **Answer**: `campaign_id` is the `messageId` of the recipient. It is accepted when `result` is
  `true` and `counters.sends` counts it; one among the `exceptions` is a refused result with the
  reason `exception`. Any other `200` is no success: with an `error_code` it is that error, else
  `SmsProviderError`, the recipient `unknown`: its message may have gone, so do not send it again
  blindly.
- No retries (`retry: false`).

## Delivery reports

None: SendPulse documents no callback for SMS, only a query of a campaign
(`GET /sms/campaigns/info/{id}`, with the `messageId`), so `report` fails with
`leyyo.sms.report.unsupported`.

## Errors

The `error_code` of the answer first (also in a `200`), then the status (`classOfStatus` of the
base); the code is the `reason`:

| SendPulse                                                                                                                                                                         | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| a token refused (4xx of the token endpoint); 401, 403                                                                                                                             | `SmsAuthenticationError` |
| `707` (the balance), `708` (more recipients than the plan has), `2020202020` (more than 10 requests per second); 429                                                              | `SmsQuotaError`          |
| `8` (no data), `11` (no recipients), `701`, `704`, `901`, `1003` (the sender), `721` (an empty text), `799` (the date), `800` (an invalid operation); another 4xx; an `exception` | `SmsRejectedError`       |
| 502, 503; SendPulse not reached                                                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                   | `SmsTimeoutError`        |
| any other code in a `200`; another 5xx; an answer without a campaign; a token answer without a token                                                                              | `SmsProviderError`       |

SendPulse has no error of its own for a number that is not valid, so there is no
`SmsInvalidNumberError` from it.

Relied on: [the SMS API](https://sendpulse.com/integrations/api/bulk-sms) and
[the API's basics](https://sendpulse.com/integrations/api) (authentication, limits, error codes),
and SendPulse's own
[PHP SDK](https://github.com/sendpulse/sendpulse-rest-api-php) for the token request, which it posts
as a form while the documentation shows JSON; read 2026-12-28. Left open by them:

- the time zone of `date`, so `sendAt` is refused;
- what an `exception` is, and which number it was;
- the body of an SMS error: the table of codes covers the whole API, and the driver reads
  `{ error_code, message }`, the form SendPulse shows for its other channels. The codes `400` and
  `502` of the table (SMTP, e-mail) are read as HTTP statuses;
- the longest text.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SENDPULSE_CLIENT_ID=<the client ID of the account> \
SMS_SENDPULSE_CLIENT_SECRET=<its client secret> \
SMS_SENDPULSE_FROM=<a sender of the account> \
SMS_SENDPULSE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

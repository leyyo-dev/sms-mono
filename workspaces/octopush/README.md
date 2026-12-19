<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                      ░██                                          ░██
                      ░██                                          ░██
 ░███████  ░███████░████████░███████ ░████████ ░██    ░██ ░███████ ░████████
░██    ░██░██    ░██  ░██  ░██    ░██░██    ░██░██    ░██░██       ░██    ░██
░██    ░██░██         ░██  ░██    ░██░██    ░██░██    ░██ ░███████ ░██    ░██
░██    ░██░██    ░██  ░██  ░██    ░██░███   ░██░██   ░███       ░██░██    ░██
 ░███████  ░███████    ░████░███████ ░██░█████  ░█████░██ ░███████ ░██    ░██
                                     ░██
                                     ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 octopush
🟩 france
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-octopush

The [Octopush](https://www.octopush.com) driver of the Leyyo SMS senders:
`POST /v1/public/sms-campaign/send` of its HTTP API through `HttpClient` of `@leyyo/http`, without
an SDK, the API login and key of the account in the headers `api-login` and `api-key`. It extends
`SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as
every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_OCTOPUSH_CONFIG, SmsOctopush } from '@leyyo/sms-octopush';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsOctopush.configure(SMS_OCTOPUSH_CONFIG); // `main`, SMS_OCTOPUSH_*
```

Marketing campaigns:

```ts
import { SmsOctopush } from '@leyyo/sms-octopush';

SmsOctopush.named('marketing').configure({
  login: process.env.OCTOPUSH_LOGIN ?? '',
  apiKey: process.env.OCTOPUSH_API_KEY ?? '',
  purpose: 'wholesale', // every text ends with "STOP au 30101"
});
```

| Option          | `SMS_OCTOPUSH_*`  | Default                    | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `login`         | `LOGIN`           | required                   | the API login of the account (its e-mail address), sent as the header `api-login`                            |
| `apiKey`        | `API_KEY`         | required                   | the API key of the account, sent as the header `api-key`                                                     |
| `purpose`       | `PURPOSE`         | Octopush's                 | `purpose` of every campaign: `alert` (transactional) or `wholesale` (marketing)                              |
| `smsType`       | `SMS_TYPE`        | `sms_premium` (Octopush's) | `type` of every campaign: `sms_premium` or `sms_low_cost`                                                    |
| `baseUrl`       | `BASE_URL`        | `https://api.octopush.com` | the address of the API: a proxy, a test                                                                      |
| `reportSecret`  | `REPORT_SECRET`   | none                       | the secret of the address of the delivery receipts (`?secret=`), checked by `report`                         |
| `insecure`      | `INSECURE_REASON` | none                       | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's sender       | the sender of the messages that give none: 3 to 11 letters and digits, when the account may set one          |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                   | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                        | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_OCTOPUSH_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`login`, `apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty
login or key stops the connect (`leyyo.sms.octopush.missing-credentials`). The client sends no
correlation id, no baggage and no `Authorization`; the credentials go only in their two headers.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. **`ping`** reads the SMS balance of the account
  (`GET /v1/public/wallet/check-balance`), which proves the credentials and sends nothing.
- **One campaign per message**: `recipients` holds every recipient as `{ phone_number }` in E.164
  (with `+`), at most 500 (`SMS_OCTOPUSH_MAX_RECIPIENTS`; Octopush advises 200 to 500 per request
  and answers error 474 above 500).
- **JSON body**: `text`, `recipients`, `sender` (the sender; only when the account may set one),
  `send_at` (`sendAt`, ISO 8601 in UTC), `purpose` and `type` from the options. `with_replies`,
  `simulation_mode`, `recipient_tracking`, `list_name` and `auto_optimize_text` are not sent, so
  Octopush may shorten a text it can optimize (its default).
- **Marketing**: with `purpose: 'wholesale'`, French rules apply: the text must carry the mention
  `STOP au 30101`, or Octopush refuses the campaign (code 121, `SmsRejectedError`). The driver
  does not add or check the mention; the application writes it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                      | `field`    |
  | ------------------------------------------------------------------------- | ---------- |
  | a `template`: the SMS campaign takes a text                               | `template` |
  | a text of more than 1224 characters                                       | `text`     |
  | a sender that is not 3 to 11 letters and digits (a phone number, a space) | `from`     |
  | more than 500 recipients                                                  | `to`       |
  | a `validityMs`: a campaign has no validity                                | `validity` |
  | a `sendAt` more than 365 days ahead (error 140)                           | `send-at`  |

- **Dropped**: `reference` and `tags` (the campaign carries neither).
- **Answer**: the `ticket_number` of the campaign is the send's `batchId` and `messageId`;
  Octopush gives no id per recipient, so every recipient is accepted without one. Each
  recipient's `segments` is `number_of_sms_needed` shared by `number_of_contacts` when the
  campaign took every recipient and the parts divide evenly, else the count of the base. An
  answer without a ticket fails with the class of its `code`, else `SmsProviderError`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the delivery receipts Octopush posts to the "SMS deliveries" callback address set
in the back office of the account (there is no per-request address), checked by the secret of
that address: give Octopush the address with `?secret=<reportSecret>`
(`SMS_OCTOPUSH_REPORT_SECRET`), since Octopush signs no callback. A receipt is a JSON object
(`channel`, `ticket_number`, `number`, `status`, `delivery_date`, ...; a list of them is read too,
and a form body with `message_id` of the older callbacks); a receipt of another channel is
skipped. The `messageId` is `ticket_number`, the ticket of the campaign (the same for every
recipient of a send), so a receipt is told apart by its `to` (`number`). `delivery_date` has no
time zone, so `at` is left out.

`ACK` is `sent`, `DELIVERED` and `READ` `delivered`, `NOT_DELIVERED`, `NOT_DELIVERABLE` and
`TIMEOUT` `failed`, `EXPIRED` `expired`, `BAD_DESTINATION`, `UNFOUND_DESTINATION`,
`BLACKLISTED_NUMBER`, `NOT_ALLOWED`, `ANTI_FLOODING` and `EMPTY_TEXT` `rejected`, `UNDEFINED`,
`UNKNOWN_DELIVERY` and any other `unknown`; the status is the reason of the ones not on their way.

## Errors

The `code` of the answer first (also in a `200`), then the status (`classOfStatus` of the base):

| Octopush code                                                                                                                                | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `106` (sender), `113` (account not validated), `136`, `142` (free credit pack), `155`, `401`, `403`, `470`, `1340`; 401, 403                 | `SmsAuthenticationError` |
| `103` (no valid recipient), `181` (a phone number that is not valid)                                                                         | `SmsInvalidNumberError`  |
| `107`, `108`, `121` (STOP mention), `134`, `139`, `140`, `183`, `184`, `189`, `208`, `212`, `400`, `445`, `474`, `1341`, `1343`; another 4xx | `SmsRejectedError`       |
| `104` (credit), `133`, `475` (too many API errors), `2024` (too many requests); 429                                                          | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                        | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                              | `SmsTimeoutError`        |
| `500`, another code in a `200`; another 5xx; an answer without a ticket                                                                      | `SmsProviderError`       |

Relied on: [Octopush API documentation](https://octopush-api.readme.io/) ("Send an SMS campaign",
"Check SMS balance", "List of return codes", "Callbacks - Statuses") and the older
[SMS gateway API documentation](https://dev.octopush.com/en/sms-gateway-api-documentation/)
(acknowledgement-receipt callbacks; its pages answer 404 now, the readme.io docs replace them),
read 2026-12-18. The docs give `200` for a sent campaign (a `201` is taken too), list
`recipients` up to 100,000 while the return codes limit a request to 500 contacts, and give no
signature of the callbacks; the STOP rule is from code 121.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_OCTOPUSH_LOGIN=<the API login of the account> \
SMS_OCTOPUSH_API_KEY=<the API key of the account> \
SMS_OCTOPUSH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_OCTOPUSH_FROM` sets the sender (when the account may set one).

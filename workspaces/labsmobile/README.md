<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██          ░██                                          ░██       ░██░██
░██          ░██                                          ░██          ░██
░██ ░██████  ░████████  ░███████ ░█████████████  ░███████ ░████████ ░██░██ ░███████
░██      ░██ ░██    ░██░██       ░██   ░██   ░██░██    ░██░██    ░██░██░██░██    ░██
░██ ░███████ ░██    ░██ ░███████ ░██   ░██   ░██░██    ░██░██    ░██░██░██░█████████
░██░██   ░██ ░███   ░██       ░██░██   ░██   ░██░██    ░██░███   ░██░██░██░██
░██ ░█████░██░██░█████  ░███████ ░██   ░██   ░██ ░███████ ░██░█████ ░██░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 labsmobile
🟩 spain
🟩 latin-america
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-labsmobile

The [LabsMobile](https://www.labsmobile.com) driver of the Leyyo SMS senders: `POST /json/send` of
its http/POST JSON API through `HttpClient` of `@leyyo/http`, without an SDK, with Basic
authentication of the username and an API token. It extends `SmsBase` of `@leyyo/sms`, so it has
the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_LABSMOBILE_CONFIG, SmsLabsmobile } from '@leyyo/sms-labsmobile';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsLabsmobile.configure(SMS_LABSMOBILE_CONFIG); // `main`, SMS_LABSMOBILE_*
```

With the options in code and delivery reports:

```ts
import { SmsLabsmobile } from '@leyyo/sms-labsmobile';

SmsLabsmobile.named('otp').configure({
  username: process.env.LABSMOBILE_USERNAME ?? '',
  apiToken: process.env.LABSMOBILE_TOKEN ?? '',
  callbackUrl: `https://hooks.velo.example/sms/labsmobile?secret=${process.env.LABSMOBILE_HOOK ?? ''}`,
  reportSecret: process.env.LABSMOBILE_HOOK,
});
```

| Option          | `SMS_LABSMOBILE_*` | Default                      | What it is                                                                                                   |
| --------------- | ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`         | required                     | the username of the account (its registration e-mail address), the user of Basic                             |
| `apiToken`      | `API_TOKEN`        | required                     | an API token made in the API Settings of the account, the password of Basic                                  |
| `callbackUrl`   | `CALLBACK_URL`     | the account's                | `ackurl` of every request: the address of the delivery reports, with `?secret=<reportSecret>`                |
| `reportSecret`  | `REPORT_SECRET`    | none                         | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `baseUrl`       | `BASE_URL`         | `https://api.labsmobile.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON`  | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`             | the account's sender         | the sender of the messages that give none (`tpoa`)                                                           |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`  | 1 minute                     | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`            | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_LABSMOBILE_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `apiToken` and `baseUrl` are sealed; `apiToken`, `callbackUrl` (it holds the secret) and
`reportSecret` secret. A missing or empty username or token stops the connect
(`leyyo.sms.labsmobile.missing-credentials`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credits of the account (`GET /json/balance`),
  which proves the credentials and sends nothing.
- **One request per message**: `recipient` holds every recipient as `{ msisdn }`, the number
  without `+`, at most 10,000 (`SMS_LABSMOBILE_MAX_RECIPIENTS`, LabsMobile's default limit per
  request; an account may set a lower one, code 24).
- **JSON body**: `message`, `recipient`, `tpoa` (the sender, a number without `+`), `scheduled`
  (`sendAt`, `YYYY-MM-DD HH:MM:SS` in GMT, rounded up to the second), `label` (the `reference`, when
  it has at most 255 characters), `ackurl` (`callbackUrl`). `ucs2: 1` goes with a text that needs
  UCS-2, `long: 1` with one of more than one part, both from the count of the base.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                        | `field`    |
  | ------------------------------------------- | ---------- |
  | a `template`: the API takes a text          | `template` |
  | a `validityMs`: the request has no validity | `validity` |
  | more than 10,000 recipients                 | `to`       |

- **Dropped**: `tags`, and a `reference` of more than 255 characters. The reference never goes as
  `subid`: that is the id of the request (at most 20 characters), which LabsMobile gives.
- **Answer**: the `subid` of the request is the send's `batchId` and `messageId`. LabsMobile
  answers for the request as a whole and says nothing about a single recipient, so every recipient
  of an accepted request is accepted without an id; the ones it cannot reach show in the delivery
  reports. It answers no parts, so `segments` is the count of the base.
- **Settings of the account that change a send**: the filter of duplicates (the same text to the
  same recipient), the country filter, the daily limit and the replacement of links. The docs don't
  say how a filtered recipient is answered.
- LabsMobile takes at most 10 requests per second and may block an account above it; the driver
  does not slow down the application.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the status reports LabsMobile sends as a GET to `callbackUrl`, or to the address of
the account's API Settings, checked by the secret of that address: give the address with
`?secret=<reportSecret>` (`SMS_LABSMOBILE_REPORT_SECRET`), since LabsMobile signs no report. The
`messageId` is `subid`, the same for every recipient of a send, so a report is told apart by its
`to` (`msisdn`); `at` is `timestamp`, which is in GMT. A report of another `type` than `sms` is
skipped. Click events and received messages are not read.

| `acklevel`                       | `status` / `desc`                     | Status      |
| -------------------------------- | ------------------------------------- | ----------- |
| `operator`                       |                                       | `sent`      |
| `handset`                        |                                       | `delivered` |
| `error`, or any with `status=ko` | `REJECTD`, `BLOCKED`                  | `rejected`  |
| `error`, or any with `status=ko` | `EXPIRED`                             | `expired`   |
| `error`, or any with `status=ko` | `UNDELIV`, `UNKNOWN`, another or none | `failed`    |
| `gateway`, another               |                                       | `unknown`   |

`providerStatus` is the `acklevel`; the `reason` of a failure is its `desc`.

## Errors

The `code` of the answer first (also in a `200`), then the status (`classOfStatus` of the base):

| LabsMobile code                                                                                                    | Error                    |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `401`, `403` (IP filter, usage policy); 401, 403                                                                   | `SmsAuthenticationError` |
| `23` (no recipients)                                                                                               | `SmsInvalidNumberError`  |
| `10`, `11`, `20`, `21`, `24` (too many recipients), `27` (invalid characters), `28`, `39`, `41`, `51`; another 4xx | `SmsRejectedError`       |
| `35`, `402` (no credit); 402, 429                                                                                  | `SmsQuotaError`          |
| 502, 503; not reached                                                                                              | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                    | `SmsTimeoutError`        |
| `30` (an error while sending), another code in a `200`; another 5xx; an answer without a code or a `subid`         | `SmsProviderError`       |

Relied on: LabsMobile's
[http/POST JSON API](https://www.labsmobile.com/en/sms-api/api-versions/http-rest-post-json)
(sending, balance inquiry, receipt of statuses, errors), read 2026-12-28. What it leaves open, and
how the driver reads it:

- `23` is "There are no recipients"; the driver always sends one, so it is read as none of the
  numbers being usable. No other code names an invalid number.
- `acklevel=gateway` stands in the form of the address only, without a meaning: `unknown`.
- The docs show the reports appended as `?acklevel=...`. How they join an address that already has
  a query is not said; if `report` refuses the secret of a real report, look at the address first.
- `code` is an integer in the text and a string in the examples; both are read, and so is a JSON
  answer sent as `text/html`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_LABSMOBILE_USERNAME=<the username of the account> \
SMS_LABSMOBILE_API_TOKEN=<an API token of the account> \
SMS_LABSMOBILE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_LABSMOBILE_FROM` sets the sender (where the country allows one).

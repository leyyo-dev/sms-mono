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
░██    ░██░██████ ░██    ░██ ░███████ ░████████  ░███████  ░████████ ░██████  ░██░████
░██   ░██      ░██░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██      ░██ ░███
░███████  ░███████ ░██  ░██ ░█████████░██    ░██░█████████░██    ░██ ░███████ ░██
░██   ░██░██   ░██  ░██░██  ░██       ░██    ░██░██       ░██   ░███░██   ░██ ░██
░██    ░██░█████░██  ░███    ░███████ ░██    ░██ ░███████  ░█████░██ ░█████░██░██
                                                                 ░██
                                                           ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 kavenegar
🟩 iran
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-kavenegar

The [Kavenegar](https://kavenegar.com) driver of the Leyyo SMS senders: the REST API
(`/v1/<key>/sms/send.json`) of the Iranian provider through `HttpClient` of `@leyyo/http`, without
an SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_KAVENEGAR_CONFIG, SmsKavenegar } from '@leyyo/sms-kavenegar';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsKavenegar.configure(SMS_KAVENEGAR_CONFIG); // `main`, SMS_KAVENEGAR_*
```

A verification code, through a template of the panel:

```ts
await sms.send({ to: '+989120000001', template: { id: 'rental-code', data: { token: '852596' } } });
```

| Option          | `SMS_KAVENEGAR_*` | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                    | the API key of the account, sent in the path of every call (see below)                                       |
| `from`          | `FROM`            | the account's line          | the line of the messages that give none, a number (`10004346`)                                               |
| `baseUrl`       | `BASE_URL`        | `https://api.kavenegar.com` | the address of the API: a proxy, a test; never with the key in it                                            |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_KAVENEGAR_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty key stops the connect
(`leyyo.sms.kavenegar.missing-credentials`). The client sends no correlation id, no baggage and no
`Authorization`. `connectTimeoutMs` is not used: opening makes no call.

## The API key in the address

Kavenegar takes the API key only in the path of the address, `/v1/<key>/...`, and an error of
`HttpClient` holds the address of its call. So the driver lets no such error out: `send`, `ping` and
`mapError` throw a new error with Kavenegar's code as its `reason`, the HTTP status and the network
code in `sensitive`, and at most the error of the system (`ECONNREFUSED`, which knows a host and no
path) as its cause. The metrics of the client have no address. A test makes every kind of call fail
and looks for the key in the errors, their causes, the log lines and the metrics.

What the driver cannot cover, since it sees the address outside the driver: errors of calls the
application makes itself through `native` (give them to `mapError` before logging them), a tracing
tool that records the URL of outgoing calls (`url.full`), and the access log of a proxy. Mask
`/v1/<key>/` there. When the key was in a log, make a new one in the panel.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the account (`account/info.json`), which proves the
  key and sends nothing.
- **A text** goes as one call (`sms/send.json`) to at most 200 recipients
  (`SMS_KAVENEGAR_MAX_RECIPIENTS`). Form body: `receptor` (`00`, the country code and the number,
  comma-separated), `message`, `sender` (only when there is one) and `date` (`sendAt` in Unix time,
  whole seconds, rounded up).
- **A template** goes through `verify/lookup.json`, one recipient per call, at most 4 at a time
  (`deliverEach`): `receptor`, `template` (its name in the panel), `type=sms` and the values. Its
  values are named `token` (required), `token2`, `token3` (no spaces), `token10` (up to 5 spaces)
  and `token20` (up to 8), at most 100 characters each. Kavenegar picks the line, so `from` is not
  sent. It needs the advanced service of the account (error 426), and Kavenegar turns the message
  into a voice call when the recipient is an Iranian landline.
- **Sender**: a line of the account, given as a number (`10004346`, `+9810004346`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                        | `field`    |
  | ----------------------------------------------------------------------------------------------------------- | ---------- |
  | an alphanumeric sender (for a text)                                                                         | `from`     |
  | a text of more than 1800 characters (`SMS_KAVENEGAR_MAX_TEXT`; the 4000 of messenger lines are not for SMS) | `text`     |
  | a text to more than 200 recipients                                                                          | `to`       |
  | a template without `token`, with another name, or with a value too long or with too many spaces             | `template` |
  | a `sendAt` with a template: `verify/lookup` sends at once                                                   | `send-at`  |
  | a `validityMs`: the API has no validity                                                                     | `validity` |

- **Dropped**: `reference` (`localid` is a number, and Kavenegar answers the old message for one it
  knows instead of sending) and `tags` (a `tag` must exist in the panel, else error 607).
- **Answer**: every message of `entries` is matched to its recipient by `receptor`, never by
  position; `messageid` is its `messageId`. Status `1`, `2`, `4`, `5` and `10` is accepted; `6`
  (failed), `11` (undelivered), `13` (cancelled) and `14` (blocked by the recipient) is refused with
  `status-<n>` as the reason. One without an answer, an id or a known status has the reason
  `not-answered`: its message may have gone, so do not send it again blindly. When no recipient was
  accepted and one is `not-answered`, the send fails with `SmsProviderError` and all are `unknown`.
- **Parts and encoding**: the API has no field for the encoding and answers only a price (`cost`, in
  rials), so `segments` is the count of the base.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. Kavenegar can call an address set on a line of the panel, but its
docs do not say what the call carries. Its status method (`sms/status.json`) is not used either.

## Errors

The code of the answer (`return.status`) first, also in a `200`, then the status (`classOfStatus`
of the base); a 4xx without a body is read as its code, since Kavenegar answers its codes as the
HTTP status too. The `reason` is `kavenegar-<code>`:

| Kavenegar code                                                                                                                                                                                             | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `401` (account disabled), `403` (key), `407` (no access), `416` (source IP), `426` (advanced service), `427` (access level of the line), `501` (a test account sends only to its owner)                    | `SmsAuthenticationError` |
| `411` (recipient)                                                                                                                                                                                          | `SmsInvalidNumberError`  |
| `400`, `404`, `406`, `412` (sender), `413` (text), `414`, `415`, `417` (date), `419`, `420` (a link in the text), `422`, `424` (template), `428`, `431`, `432` (template values), `607` (tag); another 4xx | `SmsRejectedError`       |
| `418` (credit), `429` (IP limited), `451` (too many calls)                                                                                                                                                 | `SmsQuotaError`          |
| `409` (try later); 502, 503; not reached                                                                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                            | `SmsTimeoutError`        |
| `402` (operation failed), `405`, another code in a `200`; another 5xx; an answer without a code                                                                                                            | `SmsProviderError`       |

`fetch` itself turns an HTTP 407 into a network error, so with `@leyyo/http-fetch` code `407` sent
as the status comes out as `SmsUnavailableError`.

Relied on: the [Kavenegar REST documentation](https://kavenegar.com/rest.html) (in Persian: "Send",
"Lookup", "Info", the tables of return codes and message statuses), read 2026-12-28.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Iranian numbers of the tests (`+98 912 000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_KAVENEGAR_API_KEY=<the API key of the account> \
SMS_KAVENEGAR_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_KAVENEGAR_FROM` sets the sender (a line of the account).

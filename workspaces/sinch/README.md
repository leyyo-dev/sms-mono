<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                             ░██                    ░██
                                                                    ░██
 ░███████ ░█████████████  ░███████  ░███████ ░██░████████  ░███████ ░████████
░██       ░██   ░██   ░██░██░██████░██       ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██░██    ░██░██       ░██    ░██
       ░██░██   ░██   ░██       ░██       ░██░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██░██    ░██ ░███████ ░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sinch
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sinch

The [Sinch](https://sinch.com) driver of the Leyyo SMS senders: `POST
/xms/v1/{service_plan_id}/batches` of its SMS REST API through `HttpClient` of `@leyyo/http`,
without Sinch's SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

> Sinch put the standalone SMS REST API on end of sale on 15 April 2026: it serves existing
> integrations, and new ones are pointed to the SMS channel of the Conversation API. Projects
> created after that date cannot use access keys (OAuth 2.0) on it.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SINCH_CONFIG, SmsSinch } from '@leyyo/sms-sinch';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSinch.configure(SMS_SINCH_CONFIG); // `main`, SMS_SINCH_*
```

| Option           | `SMS_SINCH_*`     | Default                               | What it is                                                                                                   |
| ---------------- | ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `servicePlanId`  | `SERVICE_PLAN_ID` | none                                  | the service plan, a part of every address with an API token                                                  |
| `apiToken`       | `API_TOKEN`       | none                                  | the API token of the service plan, sent as `Bearer`                                                          |
| `projectId`      | `PROJECT_ID`      | none                                  | the project of an access key, a part of every address with OAuth 2.0                                         |
| `keyId`          | `KEY_ID`          | none                                  | the key id of the access key (the client of the grant)                                                       |
| `keySecret`      | `KEY_SECRET`      | none                                  | the key secret of the access key                                                                             |
| `region`         | `REGION`          | `us`                                  | `us`, `eu`, `au`, `br` or `ca`; OAuth 2.0 takes `us` and `eu` only                                           |
| `deliveryReport` | `DELIVERY_REPORT` | the plan's (`none`)                   | `none`, `summary`, `full`, `per_recipient`, `per_recipient_final`                                            |
| `callbackUrl`    | `CALLBACK_URL`    | the plan's                            | where Sinch posts the delivery reports                                                                       |
| `maxParts`       | `MAX_PARTS`       | none                                  | Sinch drops a text that takes more parts                                                                     |
| `baseUrl`        | `BASE_URL`        | the region's                          | the address of the API (a proxy, a test)                                                                     |
| `insecure`       | `INSECURE_REASON` | none                                  | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `tokenUrl`       | `TOKEN_URL`       | `https://auth.sinch.com/oauth2/token` | the token endpoint of OAuth 2.0 (a proxy, a test)                                                            |
| `from`           | `FROM`            | none                                  | the sender of the messages that give none                                                                    |
| `callTimeoutMs`  | `CALL_TIMEOUT_MS` | 1 minute                              | one send; also the client's limit; `0` for none                                                              |
| `eager`          | `EAGER`           | off                                   | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_SINCH_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`servicePlanId`, `apiToken`, `projectId`, `keyId`, `keySecret`, `region`, `baseUrl` and `tokenUrl`
are sealed. Either `servicePlanId` with `apiToken`, or `projectId` with `keyId` and `keySecret`, is
required (`leyyo.sms.sinch.missing-credentials`); with both, the API token is used. A region Sinch
does not have, or OAuth 2.0 in `au`, `br` or `ca`, stops the connect
(`leyyo.sms.sinch.invalid-region`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

The package exports the addresses: `SMS_SINCH_BASE_URLS` (`https://{region}.sms.api.sinch.com`
per region), `SMS_SINCH_BASE_URL` (the US one), `SMS_SINCH_OAUTH_BASE_URLS`
(`https://zt.{us|eu}.sms.api.sinch.com`) and `SMS_SINCH_TOKEN_URL`.

## Authentication

- **API token** (the usual one): the token of the service plan goes as `Authorization: Bearer`
  (`tokenProvider` of `HttpClient`), the service plan in the address.
- **Access key** (OAuth 2.0): `oidcClientCredentials` of `@leyyo/http` posts
  `grant_type=client_credentials` to `https://auth.sinch.com/oauth2/token` with Basic of the key id
  and secret, keeps the token until shortly before `expires_in` (one hour) and shares one request
  among concurrent sends; the token goes as `Bearer` to `https://zt.{region}.sms.api.sinch.com`,
  the project in the address. A token endpoint that refuses the key is an
  `SmsAuthenticationError`.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One batch** carries every recipient (`to`, up to 1,000): one call per message.
- **Batch**: `type: 'mt_text'`, `to` (E.164 with `+`), `from` (the message's or the connection's
  sender; without one, the plan's default originator), `body`, `send_at` (ISO 8601),
  `expire_at` (`sendAt`, or now, plus `validityMs`), `client_reference` (the `reference`),
  `delivery_report`, `callback_url` and `max_number_of_message_parts` from the options.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                         | `field`    |
  | -------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: a text batch has no provider templates (its `parameters` fill the text itself) | `template` |
  | more than 1,000 recipients                                                                   | `to`       |
  | a text over 2,000 characters                                                                 | `text`     |
  | a `validityMs` above 3 days (`expire_at` is at most 3 days after `send_at`)                  | `validity` |

- **Dropped**: `tags` (a batch keeps none). A `reference` over 2,048 characters is refused by Sinch
  (400).
- **Answer**: `201` with the batch; its `id` is the message's `messageId` (`batchId`). Sinch gives
  no status or id per recipient, so every recipient is accepted, with the base's count of parts.
- A text with `${name}` is a parameterized body for Sinch; without `parameters` it is expected to
  go as written (not verified).
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the recipient delivery reports (`delivery_report: per_recipient` or
`per_recipient_final`), checked by the secret of their address: give Sinch the callback address
with `?secret=<reportSecret>` (`SMS_SINCH_REPORT_SECRET`), since Sinch signs no report. The
`messageId` is the `batch_id` (as `send` answers); `Dispatched` is `sent`, `Aborted`, `Cancelled`
and `Deleted` are `failed`; `code` is the reason, `operator_status_at` (else `at`) the time. A batch
report gives none.

## Errors

The `code` of Sinch's answer (`{ code, text }`) first, then the status (`classOfStatus` of the
base):

| Sinch `code`                                                                                                                                  | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `blocked_account`; 401 (a wrong token, an expired OAuth token), another 403; a refused access key                                             | `SmsAuthenticationError` |
| `illegal_number_type` (a number type the region does not take)                                                                                | `SmsInvalidNumberError`  |
| `syntax_constraint_violation`, `syntax_invalid_json`, `syntax_invalid_parameter_format`, `missing_callback_url`, `unknown_group`; another 4xx | `SmsRejectedError`       |
| 429 (too many outstanding requests)                                                                                                           | `SmsQuotaError`          |
| 502, 503; Sinch not reached                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                               | `SmsTimeoutError`        |
| 500, another 5xx; an answer without an `id`; a token answer without a token                                                                   | `SmsProviderError`       |

Relied on: [Send](https://developers.sinch.com/docs/sms/api-reference/sms/batches/sendsms) and
[the OpenAPI document of the SMS API](https://developers.sinch.com/_bundle/docs/sms/api-reference/sms.json?download)
(regions, `to` 1 to 1,000, `body` up to 2,000, `expire_at` at most 3 days after `send_at`,
`client_reference` and `callback_url` up to 2,048, `delivery_report` values, the `201` batch),
[status codes](https://developers.sinch.com/docs/sms/api-reference/status-codes),
[rate limits](https://developers.sinch.com/docs/sms/resources/message-info/rate-limits),
[OAuth 2.0](https://developers.sinch.com/docs/identity-access-management/authenticate/oauth2) and
[the SMS SDK for Node.js](https://www.npmjs.com/package/@sinch/sms) (the `zt.{region}` hosts and
`/xms/v1/{projectId}` for OAuth 2.0, US and Europe only), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the batches API and of the token
endpoint on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`) through
`@leyyo/http-fetch`; no test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SINCH_SERVICE_PLAN_ID=<service plan id> \
SMS_SINCH_API_TOKEN=<API token> \
SMS_SINCH_REGION=<us, eu, au, br or ca> \
SMS_SINCH_FROM=<a number or sender id of the plan> \
SMS_SINCH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SINCH_PROJECT_ID` with `SMS_SINCH_KEY_ID` and `SMS_SINCH_KEY_SECRET` may stand for the
service plan and its token; `SMS_SINCH_FROM` may be left out when the plan has a default
originator.

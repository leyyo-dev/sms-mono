<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████  ░██████  ░███████  ░███████
░██       ░██   ░██   ░██░██░██████      ░██░██    ░██░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████░██        ░███████
       ░██░██   ░██   ░██       ░██░██   ░██░██    ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████  ░█████░██░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 azure
🟩 acs
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-acs

The [Azure Communication Services](https://learn.microsoft.com/azure/communication-services/concepts/sms/concepts)
SMS driver of the Leyyo SMS senders: `POST {endpoint}/sms` of its REST API through `HttpClient` of
`@leyyo/http`, without the Azure SDK. The access key signs every request with HMAC-SHA256 in the
`Authorization` header (`azureHmacSigner` of `@leyyo/http-signers`); an Entra ID token goes as a
bearer token. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver.

```ts
import { SMS_ACS_CONFIG, SmsAcs } from '@leyyo/sms-acs';

SmsAcs.configure(SMS_ACS_CONFIG); // `main`, SMS_ACS_*
```

With Entra ID instead of the access key, `@leyyo/cloud-azure` (`@azure/identity`) takes the
tokens.

| Option                      | `SMS_ACS_*`                   | Default                              | What it is                                                                                                    |
| --------------------------- | ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `connectionString`          | `CONNECTION_STRING`           | none                                 | `endpoint=https://<resource>.communication.azure.com/;accesskey=<key>`                                        |
| `endpoint`                  | `ENDPOINT`                    | none                                 | the endpoint of the resource, with Entra ID                                                                   |
| `insecure`                  | `INSECURE_REASON`             | none                                 | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` endpoint off loopback |
| `tenantId`                  | `TENANT_ID`                   | none                                 | the tenant of the Entra ID application                                                                        |
| `clientId`                  | `CLIENT_ID`                   | none                                 | the application (client) id                                                                                   |
| `clientSecret`              | `CLIENT_SECRET`               | none                                 | a client secret of the application (secret)                                                                   |
| `clientCertificatePath`     | `CLIENT_CERTIFICATE_PATH`     | none                                 | a PEM or PFX client certificate instead of the secret                                                         |
| `clientCertificatePassword` | `CLIENT_CERTIFICATE_PASSWORD` | none                                 | the password of the certificate (secret)                                                                      |
| `federatedTokenFile`        | `FEDERATED_TOKEN_FILE`        | none                                 | the token file of an AKS workload identity                                                                    |
| `managedIdentityClientId`   | `MANAGED_IDENTITY_CLIENT_ID`  | none                                 | a user-assigned managed identity                                                                              |
| `authorityHost`             | `AUTHORITY_HOST`              | the global cloud's                   | the Entra ID of a national cloud                                                                              |
| `apiVersion`                | `API_VERSION`                 | `2026-01-23` (`SMS_ACS_API_VERSION`) | the version of the SMS API                                                                                    |
| `isDeliveryReportEnabled`   | `IS_DELIVERY_REPORT_ENABLED`  | `false`                              | `enableDeliveryReport`: delivery reports to Event Grid                                                        |
| `deliveryReportTimeoutS`    | `DELIVERY_REPORT_TIMEOUT_S`   | ACS's                                | `deliveryReportTimeoutInSeconds`, 60 to 43,200                                                                |
| `from`                      | `FROM`                        | none                                 | the sender of the messages that give none                                                                     |
| `connectTimeoutMs`          | `CONNECT_TIMEOUT_MS`          | 10 seconds                           | the first Entra ID token at connect                                                                           |
| `callTimeoutMs`             | `CALL_TIMEOUT_MS`             | 1 minute                             | one send or ping; also the request's limit; `0` for none                                                      |
| `eager`                     | `EAGER`                       | off                                  | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                 |

Since 2026-12-02 (common-1660) an `http://` `endpoint` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_ACS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

The credentials, `endpoint` and `apiVersion` are sealed. Either `connectionString` or `endpoint`
is required (`leyyo.sms.acs.missing-credentials`). With `endpoint` the Entra ID options are those
of `@leyyo/cloud-azure`: one source (a client secret or certificate with `tenantId` and
`clientId`, a federated token file, a managed identity), or `DefaultAzureCredential` without one.
A connection string together with an Entra ID source is `leyyo.sms.acs.repeated-credential`;
options that don't fit together are `leyyo.cloud.azure.*`. `loginUrl` (`SMS_ACS_LOGIN_URL`) was
replaced by `authorityHost` (2026-11-22).

## How it sends

- **Authentication**: with the connection string, `azureHmacSigner` of `@leyyo/http-signers`
  signs every request (`x-ms-date`, `x-ms-content-sha256`,
  `Authorization: HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=...`).
  With Entra ID, `azureCredentials.bearerOf` of `@leyyo/cloud-azure` takes the token through
  `@azure/identity` (scope `https://communication.azure.com/.default`, kept until five minutes
  before it expires) and the client sends it as a bearer token (`tokenProvider`). A refused
  identity (`AuthenticationError`, `AggregateAuthenticationError`, `CredentialUnavailableError`)
  is `SmsAuthenticationError`.
- **The client** sends no correlation id and no baggage and never retries (`docs/design.md`, sms-t323);
  the send's `AbortSignal` and `callTimeoutMs` go on the request. Plain `http:` off loopback is refused at
  attach, or at start for a config, by the transport policy of `@leyyo/core`
  (`leyyo.core.transport.refused`; until 2026-12-02 the driver's own
  `leyyo.sms.acs.insecure-endpoint` at connect), unless the connection has `insecure: { reason }`
  (`SMS_ACS_INSECURE_REASON`) or its host is in `TRANSPORT_TRUSTED_HOSTS`.
- **Why not `@azure/communication-sms`**: its `SmsClient` runs on the default pipeline of the Azure
  SDK's `core-client`, which retries failed requests (three times by default) and adds logging and
  telemetry; a retried send may reach the recipient twice. The request is small, so the driver
  writes it itself, like `@leyyo/email-acs`.
- **Connect**: with the key, no call; with Entra ID, the first token within `connectTimeoutMs` (a
  wrong tenant, client or secret stops the open: the first send, or the start for an eager
  connection). `ping` asks the token provider again with Entra
  ID, else only checks that the connection is open.
- **One request for every recipient** (a batch API, up to 100): `from` (the message's, else the
  connection's: a number in E.164, a short code or an alphanumeric sender id of the resource),
  `smsRecipients` (`to` in E.164, each with its `repeatabilityRequestId`, a new UUID, and
  `repeatabilityFirstSent`, the time of the send, as the Azure SDK sends them), `message`, and
  `smsSendOptions` (`enableDeliveryReport`, `deliveryReportTimeoutInSeconds`, `tag`).
- **Repeatability**: ACS sends a recipient only once for the same id; since the driver never
  resends (sms-t323), it guards only against a resend below it (a proxy). A new `send` gets new ids, so a
  caller that sends again sends again.
- **`tag`** (sent back in the delivery report): the `reference`, else the first tag; the other
  tags are dropped (ACS keeps one).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                | `field`    |
  | ------------------------------------------------------------------- | ---------- |
  | no sender: neither the message's `from` nor the connection's        | `from`     |
  | more than 100 recipients (`SMS_ACS_MAX_RECIPIENTS`)                 | `to`       |
  | a text longer than 2,048 characters (`message`, `SMS_ACS_MAX_TEXT`) | `text`     |
  | a `template`: the SMS API has none                                  | `template` |
  | a `sendAt`: the SMS API does not schedule                           | `send-at`  |
  | a `validityMs`: the SMS API takes none                              | `validity` |

- **Answer**: `202` with `value`, a result per recipient: `successful` with its `messageId`, or
  refused with `errorMessage` (else its `httpStatusCode`) as `reason`. When ACS refused every
  recipient, the send fails with the class of the first one's status: 400 (a refusal of the
  number) `SmsInvalidNumberError`, the others as `classOfStatus` of the base. The first accepted
  `messageId` is the message's; ACS answers no batch id and no segment count, so `segments` is the
  base's count.

## Errors

A whole request ACS refuses: its `error.code` first, a validation answer
(`errors` by field) that names the recipients next, then the status (`classOfStatus` of the base):

| ACS / Entra ID                                                                       | Error                    |
| ------------------------------------------------------------------------------------ | ------------------------ |
| a refused token request of Entra ID; `Unauthorized`, `Denied`, `Forbidden`; 401, 403 | `SmsAuthenticationError` |
| a validation answer of `SmsRecipients` or `...To`; a recipient refused with 400      | `SmsInvalidNumberError`  |
| `TooManyRequests`; 429                                                               | `SmsQuotaError`          |
| another 4xx (`BadRequest`, another validation answer)                                | `SmsRejectedError`       |
| `ServiceUnavailable`; 502, 503; ACS or Entra ID not reached                          | `SmsUnavailableError`    |
| `InternalServerError`; another 5xx; a `202` without a result or an id                | `SmsProviderError`       |
| 408, 504; the request's, the call's or the connect's time limit                      | `SmsTimeoutError`        |

Microsoft documents only `400` (a validation answer or `error`) and `401` (`Unauthorized`) for
this call; the other codes are those of the e-mail API of ACS, and the reading of a per-recipient
400 as a refused number follows Microsoft's sample (`Invalid To phone number format.`).

Relied on: [Sms - Send](https://learn.microsoft.com/rest/api/communication/sms/sms/send)
(`2026-01-23`, the latest GA: the body, up to 100 recipients, `message` up to 2,048 characters,
`deliveryReportTimeoutInSeconds` 60 to 43,200, the repeatability fields, the `202` answer per
recipient, the error answers), [the SMS overview](https://learn.microsoft.com/azure/communication-services/concepts/sms/concepts)
(the sender types: numbers, short codes, alphanumeric sender ids), the code of
`@azure/communication-common` 2.5.0 (the HMAC policy, whose signature `azureHmacSigner` matches)
and of `@azure/communication-sms`
(`generateSendMessageRequest`: a UUID and the time per recipient, `enableDeliveryReport` false by
default), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against fakes of the SMS API and of Entra ID's token
endpoint on local HTTP servers (`vitestKit.useHttpServer` of `@leyyo/test`); the fake checks the
HMAC-SHA256 signature again apart from the driver's code. No test reaches the network.
`test/hmac-vector.test.ts` keeps the headers that the Azure SDK's policy gave for a fixed request,
key and time; `azureHmacSigner` must give the same.

`test/live.test.ts` sends one real SMS through ACS when these are set, and is skipped otherwise;
it prints no value:

```sh
SMS_ACS_CONNECTION_STRING="endpoint=https://<resource>.communication.azure.com/;accesskey=<key>" \
SMS_ACS_FROM=<a number or sender id of the resource> \
SMS_ACS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

With Entra ID, `SMS_ACS_ENDPOINT` with `SMS_ACS_TENANT_ID`, `SMS_ACS_CLIENT_ID` and
`SMS_ACS_CLIENT_SECRET` (or a signed-in Azure CLI, through `DefaultAzureCredential`) instead of the
connection string. Run it in `workspaces/acs`.

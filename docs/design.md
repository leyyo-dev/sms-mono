# Design

SMS senders of the Leyyo platform: the HTTP APIs of SMS providers and the messaging services of
the clouds, in the same shape as the other leyyo data-source repos (`dsr`) and as leyyo/email-mono:
a named connection set up with `.configure(...)`, opened on its first send (at start when it is
eager) and closed by the lifecycle, in a pool and in DI, with a health check, metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                      | Package                     | Class               | Library                                    | State |
| --------------------------- | --------------------------- | ------------------- | ------------------------------------------ | ----- |
| `workspaces/base`           | `@leyyo/sms`                | `SmsBase`           | none                                       | built |
| `workspaces/twilio`         | `@leyyo/sms-twilio`         | `SmsTwilio`         | `HttpClient` (no SDK)                      | built |
| `workspaces/vonage`         | `@leyyo/sms-vonage`         | `SmsVonage`         | `HttpClient` (no SDK)                      | built |
| `workspaces/plivo`          | `@leyyo/sms-plivo`          | `SmsPlivo`          | `HttpClient` (no SDK)                      | built |
| `workspaces/telnyx`         | `@leyyo/sms-telnyx`         | `SmsTelnyx`         | `HttpClient` (no SDK)                      | built |
| `workspaces/sinch`          | `@leyyo/sms-sinch`          | `SmsSinch`          | `HttpClient` (no SDK)                      | built |
| `workspaces/clicksend`      | `@leyyo/sms-clicksend`      | `SmsClicksend`      | `HttpClient` (no SDK)                      | built |
| `workspaces/infobip`        | `@leyyo/sms-infobip`        | `SmsInfobip`        | `HttpClient` (no SDK)                      | built |
| `workspaces/aws`            | `@leyyo/sms-aws`            | `SmsAws`            | `@aws-sdk/client-pinpoint-sms-voice-v2`    | built |
| `workspaces/acs`            | `@leyyo/sms-acs`            | `SmsAcs`            | `HttpClient`, `azureHmacSigner`            | built |
| `workspaces/alibaba`        | `@leyyo/sms-alibaba`        | `SmsAlibaba`        | `HttpClient`, `alibabaCloudSigner`         | built |
| `workspaces/tencent`        | `@leyyo/sms-tencent`        | `SmsTencent`        | `HttpClient`, `tencentCloudSigner`         | built |
| `workspaces/huawei`         | `@leyyo/sms-huawei`         | `SmsHuawei`         | `HttpClient`, `huaweiWsseSigner`           | built |
| `workspaces/netgsm`         | `@leyyo/sms-netgsm`         | `SmsNetgsm`         | `HttpClient`                               | built |
| `workspaces/iletimerkezi`   | `@leyyo/sms-iletimerkezi`   | `SmsIletimerkezi`   | `HttpClient`                               | built |
| `workspaces/verimor`        | `@leyyo/sms-verimor`        | `SmsVerimor`        | `HttpClient`                               | built |
| `workspaces/mutlucell`      | `@leyyo/sms-mutlucell`      | `SmsMutlucell`      | `HttpClient` (XML built without a library) | built |
| `workspaces/mobildev`       | `@leyyo/sms-mobildev`       | `SmsMobildev`       | `HttpClient` (XML built without a library) | built |
| `workspaces/clickatell`     | `@leyyo/sms-clickatell`     | `SmsClickatell`     | `HttpClient` (no SDK)                      | built |
| `workspaces/smsto`          | `@leyyo/sms-smsto`          | `SmsSmsto`          | `HttpClient` (no SDK)                      | built |
| `workspaces/smsapi`         | `@leyyo/sms-smsapi`         | `SmsSmsapi`         | `HttpClient` (no SDK)                      | built |
| `workspaces/mocean`         | `@leyyo/sms-mocean`         | `SmsMocean`         | `HttpClient` (no SDK)                      | built |
| `workspaces/msg91`          | `@leyyo/sms-msg91`          | `SmsMsg91`          | `HttpClient` (no SDK)                      | built |
| `workspaces/ovh`            | `@leyyo/sms-ovh`            | `SmsOvh`            | `HttpClient`, its own `X-Ovh-*` signer     | built |
| `workspaces/smsfactor`      | `@leyyo/sms-smsfactor`      | `SmsSmsfactor`      | `HttpClient` (no SDK)                      | built |
| `workspaces/websms`         | `@leyyo/sms-websms`         | `SmsWebsms`         | `HttpClient` (no SDK)                      | built |
| `workspaces/cellsynt`       | `@leyyo/sms-cellsynt`       | `SmsCellsynt`       | `HttpClient` (no SDK)                      | built |
| `workspaces/cm`             | `@leyyo/sms-cm`             | `SmsCm`             | `HttpClient` (no SDK)                      | built |
| `workspaces/textmagic`      | `@leyyo/sms-textmagic`      | `SmsTextmagic`      | `HttpClient` (no SDK)                      | built |
| `workspaces/bandwidth`      | `@leyyo/sms-bandwidth`      | `SmsBandwidth`      | `HttpClient`, `oidcClientCredentials`      | built |
| `workspaces/messente`       | `@leyyo/sms-messente`       | `SmsMessente`       | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/smsru`          | `@leyyo/sms-smsru`          | `SmsSmsru`          | `HttpClient` (no SDK)                      | built |
| `workspaces/kaleyra`        | `@leyyo/sms-kaleyra`        | `SmsKaleyra`        | `HttpClient` (no SDK)                      | built |
| `workspaces/octopush`       | `@leyyo/sms-octopush`       | `SmsOctopush`       | `HttpClient` (no SDK)                      | built |
| `workspaces/mitto`          | `@leyyo/sms-mitto`          | `SmsMitto`          | `HttpClient` (no SDK)                      | built |
| `workspaces/seven`          | `@leyyo/sms-seven`          | `SmsSeven`          | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/esms`           | `@leyyo/sms-esms`           | `SmsEsms`           | `HttpClient` (no SDK)                      | built |
| `workspaces/spirius`        | `@leyyo/sms-spirius`        | `SmsSpirius`        | `HttpClient` (no SDK)                      | built |
| `workspaces/bulksmsnigeria` | `@leyyo/sms-bulksmsnigeria` | `SmsBulksmsnigeria` | `HttpClient` (no SDK)                      | built |
| `workspaces/dexatel`        | `@leyyo/sms-dexatel`        | `SmsDexatel`        | `HttpClient` (no SDK)                      | built |
| `workspaces/tyntec`         | `@leyyo/sms-tyntec`         | `SmsTyntec`         | `HttpClient` (no SDK)                      | built |
| `workspaces/smsglobal`      | `@leyyo/sms-smsglobal`      | `SmsSmsglobal`      | `HttpClient`, its own MAC signer           | built |
| `workspaces/skebby`         | `@leyyo/sms-skebby`         | `SmsSkebby`         | `HttpClient` (no SDK)                      | built |
| `workspaces/gatewayapi`     | `@leyyo/sms-gatewayapi`     | `SmsGatewayapi`     | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/bird`           | `@leyyo/sms-bird`           | `SmsBird`           | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/yandex`         | `@leyyo/sms-yandex`         | `SmsYandex`         | `HttpClient`, `awsSigV4Signer`             | built |

## The base

- `SmsBase<N, O, C>` has one operation, `send(message)`, besides `connect`, `close` and `ping`,
  like `EmailBase`: every provider does the same thing, so the operation lives in the base and a
  driver only delivers.
- `send` checks the message and builds a `WireSms` before the driver sees it: the numbers in E.164
  (separators removed, once each, in order), the sender with its kind, the text with its count, or
  the template. An invalid message (`SmsInvalidError`, 400, with the `field`) never reaches a
  provider, never costs money and never changes the state of the connection.
- The driver implements `open`, `disconnect`, `deliver(native, wire, signal)`, `errorClassOf` and
  optionally `pingServer`; `deliver` answers `SmsDelivery` (`results` per recipient, `batchId`).
  The base turns it into `SmsSent` (`messageId`, `results`, `accepted`, `refused`).
- The options every driver shares: `from`, `connectTimeoutMs`, `callTimeoutMs` (1 minute, `0`
  off) and `eager` (off). Each driver has its own config class (`SMS_{DRIVER}_*`); the base has
  `SmsConfig` (`SMS_CONFIG`) for the area's one key, `SMS_EAGER`, which wins over a connection's
  `eager`.
- Errors, one class each: `SmsUnavailableError` (503, the only one that marks an optional
  connection down), `SmsAuthenticationError` (500), `SmsQuotaError` (429), `SmsTimeoutError`
  (504), `SmsRejectedError` (422), `SmsInvalidNumberError` (422), `SmsInvalidError` (400) and
  `SmsProviderError` (502). `classOfStatus(status)` maps HTTP statuses after the provider's codes.
- Metrics: `sms_sent_total{connection, outcome}`, `sms_send_duration_seconds{connection, outcome}`
  and `sms_segments_total{connection}`.
- `SmsMemory` (`prv.6.8`) keeps what it was asked to send and can refuse numbers, fail the next
  send or every open; it opens at start unless `eager: false`; `smsSuite` of `@leyyo/sms-testing` (a test-only package: a dev dependency, with Vitest) is the behaviour every driver must pass.

- `@leyyo/sms/notification` is the SMS channel of the notifications of `@leyyo/entity`
  (entity-970, 2026-12-18): a subpath of the base, like `/delayed`, with `@leyyo/entity` an
  optional peer of which it imports only types, so no package of its own. It rethrows every
  failed send, so the delivery stays in the outbox and is parked after its tries; it never drops
  one, as a dropped notification is lost without a trace.

## Decisions

1. **SMS is a data-source area** (2026-11-21, `prv.6.1`): named connections (`main`, `otp`,
   `marketing`), several providers side by side (a Turkish operator for local numbers, Twilio for
   the rest), not one provider of the application. The pool is `smses` (`sqls`, `caches`, ...).
2. **The message** (2026-11-21): `to` (one or a list), exactly one of `text` and `template`,
   `from`, `reference`, `sendAt`, `validityMs`, `tags`: what most providers share. Left out:
   flash messages (a class-0 SMS; Vonage, Infobip and Sinch have it, the networks often drop it),
   MMS and media, a per-message encoding choice (the base decides from the text; a driver may
   offer an option), message types such as transactional or promotional (an option of the
   drivers that have one: AWS, Alibaba, the Turkish İYS flags).
3. **Numbers in E.164 only** (2026-11-21): a national number (`05321234567`) is refused; the base
   does not guess a country. Spaces, `-`, `.` and parentheses are removed. A driver converts to
   its provider's form (without `+`, `90...`, `00...`).
4. **The sender has a kind** (2026-11-21): alphanumeric (1 to 11 characters, a letter among
   them), a phone number in E.164 or a short code (3 to 8 digits); which kind works where is the
   provider's and the country's business. A message without `from` and a connection without one
   go from the provider's default (a Messaging Service, a pool, the account's header) where it
   has one; a driver whose provider needs one refuses `from`.
5. **Templates** (2026-11-21): `template: { id, data? }`, exclusive with `text`, like the
   template work of leyyo/email-mono. Alibaba Cloud's `SendSms` and Tencent Cloud send only
   templates; Tencent's variables are numbered, so its `data` keys are `1`, `2`, ... A driver
   whose provider has no templates refuses `template`; one that has only templates refuses `text`.
6. **Results per recipient** (2026-11-21): a provider may take some recipients and refuse others
   (an unreachable number, a recipient who sent STOP), so `send` answers a result per recipient
   (`isAccepted`, `messageId`, `segments`, `reason`) and fails only when none was accepted
   (`SmsRejectedError`) or the whole call failed. A driver whose provider takes one number per
   call uses `deliverEach`: four calls at a time, a refused number a refused result, any other
   error stops the send (the numbers sent before it were sent), and when every number fails the
   first error is thrown, so a send to one number fails with its real class. An error of `send`
   says what became of each recipient (2026-12-02, common-1597, review 2 16c-01): `accepted`,
   `refused`, `unknown` (a timeout, a 5xx, a connection broken once made, a call still running)
   and `unsent`, the numbers in `sensitive['recipients']`, the counts in `params.recipients`.
   `deliverEach` lets the calls on their way end before it throws, so they are known. The error
   keeps its class (and so its effect on the connection); the contract of `send` is unchanged.
   `SmsSendJob` (16c-02) tries a send again only when nothing may have gone; after a send that
   failed halfway it schedules the `unsent` in a job of their own and parks itself with
   `SmsUncertainSendError` (422) when some are `unknown`.
7. **Segments in the base** (2026-11-21): `smsSegmentTool.of(text)` counts GSM-7 with the
   extension table (160 / 153) and UCS-2 (70 / 67, surrogate pairs whole). The provider's own count
   wins where it answers one (Twilio, Vonage, Telnyx, Tencent, ClickSend, Infobip, Alibaba's
   texts). With `{ shift: 'turkish' }` it counts the Turkish single shift table (155 / 149), and a
   driver whose provider sends that way sets `shiftTable` (Netgsm, Verimor, Mutlucell; sms-11,
   2026-12-17); the locking shift tables are not counted. The national tables are sub-entries of
   the base, one per language (`@leyyo/sms/shift/turkish`, `/spanish`, `/portuguese`; sms-632,
   2026-12-19), each a frozen `{ name, single }` attached once with `smsShiftTables.attach(table)`:
   a process holds only the tables it counts with, a driver that sets `shiftTable` attaches its
   own in its constructor, and a count with a table that is not attached is a developer error
   (`leyyo.sms.shift.not-attached`), never a silent UCS-2 count. The Indian languages' tables are
   not built: no driver sends with them.
8. **`reference` and tags are dropped, the rest refused** (2026-11-21): what only helps the
   caller's bookkeeping (a reference, tags) is dropped by a driver that cannot carry it, as
   email-mono drops tags; what changes what the recipient gets or when (`sendAt`, `validityMs`,
   `template`, `text`, the sender) is refused with `SmsInvalidError` before the call. `smsSuite`
   takes the refused fields (`refuses`) and checks each one.
9. **No retries** (2026-11-21): a send that failed may have been delivered and costs money twice;
   no driver retries, and the SDKs run one attempt. ACS gets repeatability ids per recipient,
   which only guard a resend lower in the stack.
10. **`HttpClient` first** (2026-11-21, changed 2026-11-22), as decision 15 of leyyo/email-mono:
    Twilio, Vonage, Plivo, ClickSend and Infobip use Basic; Telnyx and Sinch a bearer token; Netgsm
    a bearer token from its own login; İletimerkezi, Verimor, Mutlucell and Mobildev carry the
    credentials in the body. The schemes that sign the request go through the `signer` of
    `HttpClient` (`@leyyo/http` 2.0.23) and `@leyyo/http-signers` 0.1.0: Tencent (TC3-HMAC-SHA256),
    ACS (HMAC-SHA256 of the access key; Entra ID stays a bearer token through `tokenProvider`, from
    `@leyyo/cloud-azure` since 2026-11-22),
    Alibaba (ACS3-HMAC-SHA256) and Huawei (X-WSSE). Only AWS keeps its SDK (SigV4, with the
    credentials of `@leyyo/cloud-aws`: keys, profile, role, web identity, else the SDK's chain).
    The drivers that dropped an SDK lost its native client, so their
    native client is `HttpClient` (Alibaba: one per action, as ACS3 signs the action in a header).
11. **The Authorization finding for SMS** (2026-11-21): Infobip's API key goes only as
    `Authorization: App <key>`, so the driver uses Basic (username and password; OAuth needs
    `client_secret_post`, which `oidcClientCredentials` lacks); Bird's legacy MessageBird API takes
    only `AccessKey <key>` (its new platform takes `Bearer`); Huawei Cloud MSGSMS takes only WSSE
    or AK/SK signatures in `Authorization` and its Node SDK has no send operation; Alibaba's
    HMAC-SHA1 RPC signature (V2) is marked discontinued and its successor (V3) signs in
    `Authorization`. The request signer of `HttpClient` (decision 10) now serves Huawei, Alibaba V3,
    Tencent and ACS, and since 2026-12-16 Infobip's API key (`apiKey`, beside Basic); Bird's legacy
    API is not moved yet.
12. **No call at connect without a free one** (2026-11-21, decision 11 of email-mono): only
    İletimerkezi (`get-balance`), Mutlucell and Mobildev (their credit queries) have a free call
    every sending account may make, so only they ping the provider; ACS with Entra ID takes its
    token at connect and at `ping`, as email-acs; Netgsm logs in when the first send needs a token;
    the others make no call, and a wrong key shows at the first send.
13. **Verification is an area of its own, in the base's `/verify` entry** (2026-11-21, changed
    2026-12-19, sms-10): the verification APIs (Twilio Verify, Vonage Verify, Infobip 2FA, Sinch
    Verification) make, send, keep and check the code at the provider, so they are no `send` of an
    SMS connection: the channel may be a call or an e-mail, there is no sender and no text, and
    the answers differ. `@leyyo/sms/verify` has `SmsVerifyBase` (`sendCode({ to, channel?,
locale? })` answers `{ verificationId, to, channel, status: 'pending' }`; `checkCode({
verificationId, code })` answers `{ verificationId, status, isApproved }`), its setup, the
    pool `smsVerifies`, `SmsVerifyHost`, `InjectSmsVerify`, `SmsVerifyConfig` (`SMS_VERIFY_EAGER`)
    and the hooks and metrics of the area `smsverify` (`smsverify_calls_total`,
    `smsverify_call_duration_seconds`, `smsverify_checks_total`). The rules:
    - A wrong code is an answer, never an error: `pending` while it may be tried again, `failed`
      when no try is left, `expired` when its time ran out. Only a verification the provider no
      longer knows is an error (`SmsVerifyNotFoundError`), which tells the caller to start anew.
    - The literals are `SmsVerifyChannel` (`sms`, `voice`, `email`; a driver lists its own in
      `channels`, another is refused before the call) and `SmsVerifyStatus` (`pending`,
      `approved`, `expired`, `failed`).
    - The base checks the request before the driver (`SmsVerifyInvalidError` with the field: `to`
      in E.164 or an e-mail address for `email`, `channel`, `locale`, `verification-id`, `code`)
      and maps the library's errors to the family `SmsVerifyUnavailableError` (503),
      `...AuthenticationError`, `...QuotaError` (429), `...TimeoutError` (504), `...RejectedError`
      (422), `...NotFoundError` (404), `...InvalidError` (400), `...ProviderError` (502), whose
      texts are under `leyyo.sms.error`.
    - A driver is `SmsVerify{Driver}` in the `/verify` entry of the provider's SMS package
      (`@leyyo/sms-twilio/verify`), with its own config `SMS_VERIFY_{DRIVER}_*`: the same
      credentials family and fake-API tests as the SMS driver, and no package per provider twice.
      This reads `dsr.3.3` (one DI class per driver package) as one per entry; it is a decision
      taken in the sms-10 round and open to review.
    - `SmsVerifyMemory` (`@leyyo/sms/testing`) keeps the codes for tests (`codeOf(id)`), and
      `smsVerifySuite` of `@leyyo/sms-testing` is the behaviour every verification driver has.
      Delivery reports stay with the SMS drivers (`reportsOf`), each provider's shape and signature
      read by its driver.
14. **Every signature checked against the vendor's own code** (2026-11-22): before a driver left
    its SDK, the signer of `@leyyo/http-signers` was run next to the SDK's own signing code on the
    same request, key and time, and gave the identical header: Tencent `Sign.sign3` of
    `tencentcloud-sdk-nodejs-common` 4.1.220, ACS `createCommunicationAccessKeyCredentialPolicy` of
    `@azure/communication-common` 2.5.0, Alibaba `getAuthorization` of `@alicloud/openapi-util`
    0.3.3 (what `@alicloud/openapi-client` calls for V3, with a form body). Each driver keeps that
    vector as a test (`tc3-vector`, `hmac-vector`, `acs3-vector`), so a change of the signer that
    breaks the provider fails here. Alibaba's ACS3 takes the parameters of an RPC API in a form
    body (`x-acs-content-sha256` the SHA-256 of the body, `content-type` signed), as Alibaba's V3
    page says and the SDK does for `formData`; the form keeps a `SendSms` to 1,000 numbers out of
    the URL. `RegionId` is gone with the RPC signature: the address names the region.
15. **Huawei's PasswordDigest is the base64 of the raw SHA-256** (2026-11-22): `PasswordDigest` =
    Base64(SHA-256(Nonce + Created + App Secret)), `Created` in UTC (`YYYY-MM-DDTHH:MM:SSZ`), the
    nonce a UUID without dashes. Huawei's own samples disagree: the Java
    (<https://support.huaweicloud.com/intl/en-us/devg-msgsms/sms_04_0002.html>), Node.js
    (`sms_04_0008`) and Go (`sms_04_0012`) samples encode the raw digest, the Python (`sms_04_0004`),
    PHP (`sms_04_0003`) and C# (`sms_04_0005`) samples the hex text of it, and the example header of
    the X-WSSE reference (`api-msgsms/sms_05_0046`) decodes to hex text; the reference's formula
    itself does not say which. The driver follows `huaweiWsseSigner`, which follows the Java,
    Node.js and Go samples; both forms come from Huawei, so neither is ruled out by the documents.
    Not checked on an account yet: the live test answers `E000105` (invalid digest) if Huawei
    wants the hex form, and then `huaweiWsseSigner` of leyyo/http-mono needs that form as an option
    (`docs/todo.md` of leyyo/common-mono). Read 2026-11-22.
16. **Huawei's channel number is an option, not `from`** (2026-11-22): `from` of `batchSendSms` is
    the channel number of the signature (`csms12345678`, `isms...`), which is no sender kind of the
    base (decision 4: an alphanumeric id has at most 11 characters). So it is `channel` of the
    connection, and a message with a `from` is refused.
17. **A driver lists the extra characters of a sender id** (2026-11-22): the base takes letters
    `A-Z` / `a-z`, digits and spaces in an alphanumeric sender id, and each driver adds what its
    provider is known to take in `senderChars` (`.` for a header registered as `VELO A.S`), with
    the source in its README; a driver without a source lists nothing. The base checks the union,
    so a sender the provider would refuse fails before the call, and a `from` of the options at
    start. The application cannot widen the list: what a provider takes is the driver's
    knowledge. `smsSuite` sends one listed character through every driver and expects one that is
    not listed refused.
18. **A connection opens on its first send** (2026-11-27, `dsr.3.8`): `SmsHost` reads the config
    of every connection and checks its `from` at bootstrap, so a wrong value still stops the start,
    but the connection opens (its driver makes its client and loads its library) only on its first
    send or ping, through `connections` of `@leyyo/core`; concurrent first sends share one open,
    and a message that fails its checks never opens it. A provider that a process never uses costs
    nothing at start; a secret the provider refuses shows on the first send, as decision 12 says
    of the drivers without a free call. Its health check is `UP` with `{ connection: 'idle' }`
    until then. `eager` (`.configure({ eager: true })`, `SMS_<DRIVER>_EAGER`) opens it at
    bootstrap, and `SMS_EAGER` sets it for every SMS connection, over both; `SmsMemory` is eager
    unless told otherwise (`static defaultEager`), as it loads nothing. An SMS connection is
    outbound (`static direction = 'outbound'`): delivery reports come through the HTTP server
    (`@leyyo/sms-http`), so there is no listener key, and an inbound user on it is
    `leyyo.core.connections.inbound-on-outbound`. AWS loads its SDK in `open`
    (`await import(...)`), so importing `@leyyo/sms-aws` loads none of it.

## Drivers

Each driver's README has its options, how it sends, what it refuses and drops, its errors, the
documents it relied on and its live test. In short:

- **Twilio**: `POST .../Messages.json`, a form, one number per call; `sendAt` needs a Messaging
  Service and 15 minutes to 35 days.
- **Twilio Verify** (`@leyyo/sms-twilio/verify`, sms-10): `SmsVerifyTwilio` over the Verify API v2
  (`verify.twilio.com`), form bodies, Basic of an API key or of the account, a Verify Service
  (`serviceSid`) and no sender. `sendCode` posts `To`, `Channel` (`sms`, `call` for `voice`,
  `email`) and `Locale`; the Verification SID is the `verificationId`. A check answers `approved`,
  `pending` (a wrong code) or `expired`; `canceled`, `max_attempts_reached`, `failed` and the
  error 60202 are `failed`. Twilio deletes a verification once it is approved, expired or out of
  checks, so a later check is `SmsVerifyNotFoundError` (404/20404, `deleted`, or an id that is no
  Verification SID). A 404 of `sendCode` is the Service, hence an authentication error. `ping`
  reads the Service. The code's length, lifetime and texts are settings of the Service.
- **Vonage**: the SMS API (`rest.nexmo.com/sms/json`, still supported; the Messages API answers no
  part count), Basic of the key and secret, one number per call, `type=unicode` from the count;
  the status of every part (`"0"` ok) mapped. With `signatureSecret` (sms-12) every request is
  signed: the parameters sorted, `&name=value` joined with a leading `&` (`&` and `=` of a value
  replaced by `_`), then `signatureMethod` `md5hash` (MD5 of the string and the secret) or an HMAC
  (`md5`, `sha1`, `sha256`, `sha512`), as Vonage's guide and its PHP, Python and Java SDKs do; a
  signed delivery receipt is checked the same way, within 5 minutes.
- **Vonage Verify** (`@leyyo/sms-vonage/verify`, sms-10): `SmsVerifyVonage` over the Verify API
  v2 (`POST /v2/verify`, `POST /v2/verify/{request_id}`; v1 is marked deprecated), Basic of the
  key and secret, which the v2 document allows for its synchronous calls (JWT and the webhooks are
  not built). One workflow step (`sms`, `voice` or `email`) with the connection's `brand`; a check
  answers 200 (`approved`), 400 (`pending`) or 410 (`failed`); 404 is `SmsVerifyNotFoundError`
  (Vonage never answers `expired`). `concurrent`, `low-balance` and `throttled` are quota errors.
- **Plivo**: `POST /v1/Account/{auth_id}/Message/`, one number per call (the order of bulk uuids is
  not documented, checked again 2026-12-19: sms-16 stays open), Powerpack as the default sender.
- **Telnyx**: `POST /v2/messages`, Bearer, one number per call, `send_at` 5 minutes to 5 days.
- **Sinch**: one batch for all numbers, Bearer of the API token or OAuth of a project key
  (`oidcClientCredentials`); the standalone SMS API is on end of sale since 2026-04-15. With
  `api: 'conversation'` (sms-5) the same driver sends through the SMS channel of the Conversation
  API: `POST /v1/projects/{project_id}/messages:send`, an app and the OAuth token of the project
  key, one number per call with its own message id; templates, send times and validities refused;
  reports are `MESSAGE_DELIVERY` callbacks signed in `x-sinch-webhook-signature` (HMAC-SHA256 of
  body, nonce and timestamp, keyed with the webhook's secret).
- **Sinch Verification** (`@leyyo/sms-sinch/verify`, sms-10): `SmsVerifySinch` over
  `POST /verification/v1/verifications` and `PUT .../verifications/id/{id}`, with the key and
  secret of a Verification application: an application signed request by default (HMAC-SHA256,
  keyed with the base64-decoded secret, of the verb, the body's MD5, the content type,
  `x-timestamp` and the path, by the client's `signer`), or Basic with `auth: 'basic'`. Channels
  `sms`, `voice` (`callout`) and, with `emailTemplate`, `email`. The `verificationId` is
  `{method}:{id}`, because a report names its method. Sinch documents two answers for a wrong
  code (`FAIL` with `Invalid code`, and the error 40003) and not whether another code is taken,
  so the driver then reads the verification and answers where it stands.
- **ClickSend**: one call, a message object per number, a status per number; delivery receipts
  read with `reportSecret` (form or JSON: its docs do not say which), `status_code` 201 delivered,
  200 sent, 301 failed.
- **Infobip**: `POST /sms/3/messages`, Basic, one message with every destination, a status per
  number; the base URL is the account's own.
- **Infobip 2FA** (`@leyyo/sms-infobip/verify`, sms-10): `SmsVerifyInfobip` over
  `POST /2fa/2/pin` (`/voice`, `/email`) and `POST /2fa/2/pin/{pinId}/verify`, `App <key>` or
  Basic. The 2FA application and its message templates are made beforehand and given as
  `applicationId`, `messageId`, `voiceMessageId`, `emailMessageId`; a `locale` is refused, since
  the language is the template's. Infobip answers 200 for a wrong PIN: `WRONG_PIN` is `pending`
  (`failed` at `attemptsRemaining` 0), `NO_MORE_PIN_ATTEMPTS` `failed`, `TTL_EXPIRED` `expired`;
  404 is `SmsVerifyNotFoundError`; `MESSAGE_NOT_SENT` of a send is `SmsVerifyRejectedError`.
- **AWS End User Messaging SMS**: `SendTextMessage`, one number per call, `Context` from the
  reference and the tags; Amazon SNS `Publish` is not used (it hands SMS to End User Messaging and
  lacks configuration sets and `Context`). Reports (sms-290) are the events of its configuration
  set through an SNS topic: `reportTopicArn` names the only topic taken, the SNS signature (v1 or
  v2) is verified with a certificate fetched only from `sns.<region>.amazonaws.com(.cn)`, and a
  `SubscriptionConfirmation` is answered. The certificate's chain and the message's age are not
  checked.
- **ACS**: `POST /sms?api-version=2026-01-23`, up to 100 numbers, a result per number; `tag` is the
  reference, else the first tag. Reports (sms-290) are Event Grid events (its own and the
  CloudEvents schema) to an address with `reportSecret`; the subscription's validation is answered
  by a GET of its `validationUrl`, only to `https://rp-<region>.eventgrid.azure.net`.
- **Alibaba Cloud**: a template through `SendSms` (2017-05-25, up to 1,000 numbers, `BizId`), a text
  through `SendMessageToGlobe` (2018-05-01, outside the Chinese mainland, one number per call).
  With `templateApi: 'send-message-with-template'` (sms-14) a template goes through
  `SendMessageWithTemplate`, one number of the mainland (`+86`) per call; `send-sms` stays the
  default.
- **Tencent Cloud**: `SendSms` (2021-01-11), templates only, up to 200 numbers, `Fee` as the parts;
  its status callback (a JSON array, `sid`) is read with `reportSecret` (sms-290).
- **Huawei Cloud MSGSMS**: `POST /sms/batchSendSms/v1`, a form, X-WSSE of the App Key and App
  Secret, templates only, up to 500 numbers, the channel number as the sender, a status per
  number; the reference goes as `extend`.
- **Netgsm**: its API v3 (`ext-api.netgsm.com.tr/sms/v3/send`) with a token of `/auth/v3/token`,
  kept until 5 minutes before it expires, one login for concurrent sends; not
  `oidcClientCredentials`, since the login is no OAuth grant.
  A template goes to `/sms/v3/send/template` (2026-12-18, sms-13), one entry per recipient,
  at most 20; its id is a number. Its report webhook (`{ numbers: [{ jobid, number, status,
... }] }`) is read with `reportSecret` in the address (sms-290); Netgsm's own protection is a
  header line set when the webhook is registered, which the driver does not read yet.
- **The Turkish drivers and the BTK sender rule** (sms-22): a sender id the BTK decision
  2025/DK-YED/398 forbids is refused before the call (`from`) in Netgsm, İletimerkezi, Verimor,
  Mutlucell and Mobildev, and as the connection's own `from` it is a developer error
  (`leyyo.sms.<driver>.wrong-sender-id`). Clause (b) is read narrowly: only an id made solely of
  digits, `O`, `I` and spaces with at least one digit.
- **İletimerkezi**: `POST /v1/send-sms/json`, the key and its hash in the body, İYS options.
- **Verimor**: `POST /v2/send.json`, the credentials in the body, the campaign id as plain text.
- **Mutlucell**: the XML gateway (`smsgw-ws/sndblkex`), escaped by hand (its only REST API is for
  İYS consents); the answer is plain text (`$id#credits` or an error number), so no XML parser.
- **Mobildev**: the XML API (`xmlapi.mobildev.com`, `MainmsgBody` with `Action` 0), the user name
  and password as elements, one number per call (the separator of a list in `Numbers` is not
  documented), the answer plain text (`ID: <id>` or a two-digit code); its newer JSON API signs
  every request (`X-Signature`, HMAC-SHA256) but is documented inconsistently, so it is not used
  (still so on 2026-12-19: sms-19 stays open). Mutlucell and Mobildev document only a report
  query, no report they post, so neither reads reports.
- **Clickatell** (sms-328): the One API, `POST /v1/message`, the integration's API key as it is
  in `Authorization` (the client's `signer`), one message per recipient, at most 100 a request;
  the older SMS Gateway takes no new accounts. `ping` reads `GET /v1/balance`.
- **SMS.to** (sms-330): `POST /sms/send`, Bearer; only a send to one number answers a
  `message_id`, so one number per call; a scheduled send goes as one personalized call with a
  `campaign_id`. Errors carry only a text, mapped by it, then by status.
- **SMSAPI** (sms-332): `POST /sms.do`, a form with `format=json`, an OAuth token as Bearer;
  `api.smsapi.com` by default, `api.smsapi.pl` for Polish accounts; an id, parts and error per
  number. `ping` is `GET /profile`.
- **MoceanSMS** (sms-338): `POST /rest/2/sms`, a form, a token as Bearer or the key and secret in
  the form (never both), at most 500 numbers, a status per number.
- **MSG91** (sms-339): the Flow API (`POST /api/v5/flow`, `authkey` header), approved DLT
  templates only, so texts and validity are refused; one request id for the whole send.
- **OVHcloud** (sms-341): `POST /sms/{serviceName}/jobs` on the regional API (eu, ca, us); every
  request signed by the client's `signer` (`$1$` and SHA-1 of the secret, consumer key, method,
  URL, body and timestamp joined by `+`), the timestamp on the API's clock from `GET /auth/time`.
- **SMSFactor** (sms-347): `POST /send`, Bearer; the answer counts filtered numbers without naming
  them, so one campaign per number; `ping` is `GET /credits`.
- **websms** (sms-354): `POST /rest/smsmessaging/text`, a token as Bearer or Basic; a 200 for
  success and failure alike, told apart by `statusCode`; one `transferId` per request, no
  scheduling.
- **Cellsynt** (sms-357): `POST /sms.php`, a form so the password stays out of URLs; the answer is
  plain text (`OK: <ids>` or `Error: <text>`); one number per call, as the answer to a list is
  not documented.
- **CM.com** (sms-358): `POST /v1.0/message`, `X-CM-PRODUCTTOKEN`, `allowedChannels: ['SMS']`;
  the answer has no id of its own, so the driver sends a fresh reference as the `messageId`, the
  key of its reports.
- **Textmagic** (sms-365): `POST /api/v2/messages`, `X-TM-Username` and `X-TM-Key` (the client's
  `signer`); only a send to one number answers a `messageId`, so one number per call; a scheduled
  send is one call answered by `scheduleId`. No codes of its own: a 400 naming `phones` is an
  invalid number, else the status.
- **Bandwidth** (sms-368): `POST /api/v2/users/{accountId}/messages` with `applicationId`; OAuth
  2.0 client credentials only (`oidcClientCredentials`), since Bandwidth turned off its API users
  (Basic) on 2026-12-02; several numbers in `to` make a group MMS, so one number per call.
- **Messente** (sms-378): `POST /v1/omnimessage` with a single `sms` channel entry, so it never
  falls back to another channel; Basic; one recipient per omnimessage. Reports are signed:
  `X-Messente-Signature`, HMAC-SHA256 of the raw body keyed with the API password
  (`@leyyo/webhook-signature`).
- **SMS.ru** (sms-381): `POST /sms/send`, a form with `api_id` and `json=1` (the key never in a
  URL), up to 100 numbers, a status per number; `ping` is the free `POST /auth/check`. Its
  callback format is not documented publicly; it was read from existing handlers.
- **Kaleyra** (sms-382): `POST /v1/{SID}/messages` on the account's pod (sg, in, eu), `api-key`
  header; templates only on the Indian pod; reports through callback profiles.
- **Octopush** (sms-393): `POST /v1/public/sms-campaign/send`, `api-login` and `api-key` headers,
  one campaign per message, at most 500 numbers; the ticket is the id, no id per number.
- **Mitto** (sms-396): `POST /sms`, `X-Mitto-API-Key`, calls only from allowed IPs; one number per
  call, as its bulk answer does not say whose ids it gives; `responseCode` other than 0 is an
  error, also in a 200.
- **seven.io** (sms-408, formerly Sms77): `POST /api/sms`, a form, `X-Api-Key`; return codes 100
  and 101 per message. Webhooks are signed (`X-Signature` over timestamp, nonce, method, URL and
  the MD5 of the body), checked with a 30-second window and each nonce once.
- **eSMS** (sms-335, Vietnam): `SendMultipleMessage_V4_post_json`, the API key and secret key in
  the JSON body, a registered brand name; `CodeResult` 100 is success. Callbacks are unsigned and
  checked by the secret of their address.
- **Spirius** (sms-399, Sweden): `POST /v1/sms/mt/send`, Basic of the API account, at most 50
  numbers; the `transactionId` keys the JSON status webhooks, checked by the secret of their
  address.
- **BulkSMSNigeria** (sms-380): `POST /api/v2/sms`, Bearer; one unsigned JSON callback per
  recipient once final, checked by the secret of its address; `BSNG-*` codes mapped first.
- **Dexatel** (sms-412): `POST /v1/messages`, SMS channel only, `X-Dexatel-Key`; reports of a
  `DELIVERY` webhook signed in `X-Dexatel-Signature` (HMAC-SHA256 of the body, keyed with the
  webhook's secret).
- **tyntec** (sms-370): `POST /messaging/v1/sms`, `apikey` header, a sender required; reports are
  the message status posted to `callbackUrl`, checked by the secret of its address.
- **SMSGlobal** (sms-397): `POST /v2/sms` with its MAC authentication (HMAC-SHA256 over the
  timestamp, nonce, method, path, host and port) computed by the client's `signer`; receipts go to
  `notifyUrl`, checked by the secret of its address.
- **Skebby** (sms-373): `POST /API/v1.0/REST/sms` with the `user_key` and `Access_token` of
  `GET /token` (no expiry) given in the options, so the password never leaves the setup; reports
  to the callback address set in its panel, checked by its secret.
- **GatewayAPI** (sms-398): the Mobile Messaging API (`POST /mobile/multi`) on
  `messaging.gatewayapi.com` or `.eu`, `Authorization: Token <token>`; the legacy `/rest/mtsms`,
  which GatewayAPI deprecates, is not used. Webhook events are signed (`Signature: v1=<hex>`,
  HMAC-SHA256 of the body; `@leyyo/webhook-signature`).
- **ASPSMS** (sms-621): `POST /SendTextSMS` of its JSON API, the userkey and password in the body,
  at most 1000 numbers; one `StatusCode` for the whole request, always in a 200 sent as
  `text/html`, and no id, so the driver gives every number a transaction id of its own, the key of
  its notifications; those are unsigned calls of an address whose tags ASPSMS fills in, checked by
  its secret.
- **CPSMS.dk** (sms-456): `POST /v2/send`, Basic of the username and API key, sent and failed
  numbers in one answer, matched by number; no id, so the driver's own id of the send goes into
  `dlr_url`, checked by the secret of its address; `format` is `UNICODE` for a UCS-2 text, as
  CPSMS.dk drops what GSM cannot carry.
- **LabsMobile** (sms-618): `POST /json/send`, Basic of the username and an API token, up to 10,000
  numbers; one `subid` for the request and nothing per recipient, so it is the batch id; the
  `code` is mapped also in a `200`; reports are a GET to `ackurl`, checked by its secret.
- **Altiria** (sms-453): `POST /api/rest/sms` of `api.altiria.com`; the older `apirest/ws` gateway
  of its client libraries is not used, and an account that only has that one cannot use the
  driver. A result per number, matched by number; Altiria fills in `%` escapes in the notification
  address, so a callback address with a `%` stops the connect.
- **FireText** (sms-624): `POST /api/sendsms`, a form with the API key in the body; one number per
  call, as its answer has one status for all; its receipts carry only `reference`, so the driver's
  own is the message id; `sendAt` is refused, as `schedule` names no time zone.
- **Kavenegar** (sms-588): `POST /v1/<key>/sms/send.json`, at most 200 numbers, templates through
  `verify/lookup`; the key is in the path, so `mapError` answers a new error without the HTTP
  client's; no reports, as the callback's fields are not documented.
- **Taqnyat** (sms-423): `POST /v1/messages`, Bearer of an application, at most 1000 numbers, one
  message id for all; the numbers taken and refused come as texts, matched by number. Most errors
  carry only the text of the error table, so it is mapped to its code. `sendAt` is refused, as
  `scheduledDatetime` names no time zone; no reports, as the webhook's payload is not documented.
- **TurboSMS** (sms-615): `POST /message/send.json`, SMS only (never `viber`), at most 5000 numbers
  with a code and an id each, always in a 200. Templates are its registered patterns; `start_time`
  goes on Kyiv's clock with its offset; `sequence_id` is not used, since a repeated one sends
  nothing. The signature of a webhook covers the event's `id`, not its status.
- **EasySendSMS** (sms-401): `POST /v1/rest/sms/send`, the API key in the header `apikey`; one
  number per call, as the answer to several names none and its order is not promised; `ERR: <code>`
  in `messageIds` is mapped also in a `200`. `ping` reads the balance and passes on a 429 (2 calls
  a minute); reports are an unsigned form POST checked by the secret of its address, and the
  provider's GET and HEAD check of that address answers no report.
- **kwtSMS** (sms-422): `POST /API/send/`, the API username and password in the JSON body, at most
  200 numbers. The answer has one `msg-id` and a count, never which numbers it took, so a send to
  several asks `validate/` first and leaves out what it refuses; another count than sent leaves all
  `unknown`. Not one number per call, as an address well above 10 requests a second is blocked.
  Emoji are refused, since they stick in its queue without an error; no send time, and no reports,
  as it calls no address.
- **SendPK** (sms-607, Pakistan): `POST /api/sms.php`, a form with the API key in the body; only
  approved templates (`template_id`, the values as JSON), so a text is refused. One number per
  call, as a bulk call drops invalid numbers without saying which and answers one id; the answer is
  a line (`OK ID:29346`, or a code). `type=unicode` from the values, or always with `unicode`. No
  reports.
- **SendSMS.ro** (sms-611, Romania): the REST API of sendSMS Hub (`POST /v1/messages`), an API key
  as Bearer, one number per call with an `Idempotency-Key` of its own; the older
  `api.sendsms.ro/json`, which takes the user name and password only in the address, is not used.
  `policy_denied` stops a send, as repeated ones suspend the key. Webhooks are signed
  (`X-SendSMS-Signature: t=,v1=`, HMAC-SHA256 of `<t>.<body>`), 5 minutes, two signatures while a
  secret rotates.
- **SMSC** (sms-623, Ukraine): `POST /sys/send.php`, a form with an API key or the login and
  password in the body, SMS only: a text with a prefix of another channel (`__CALL__`, `__VIBER__`)
  or a `~~~` comment line is refused. One id for all numbers, the refused ones told per number
  (`op=1`); numbers go with `+`, else SMSC may correct them; `time` is `0` and a Unix time, so no
  time zone. A status is signed with the SHA1 of its id, number and status.
- **1s2u** (sms-400): `POST /bulksms`, a form with the username and password in the body; one
  number per call, as only the answer of one number is documented. Text outside ASCII goes as
  UTF-16 in hexadecimal (`mt=1`) and is counted so; at most 5 parts. No ping, as the balance may be
  read twice a minute only. Reports by the secret of the address, multipart too. Its FQNs are
  `leyyo.sms.sms-1s2u.*`, since a segment never starts with a digit.
- **Primotexto** (sms-461): `POST /v2/notification/messages/send`, or `/v2/marketing/...` by
  `messageType`; one number per call, the key in `X-Primotexto-ApiKey`. It sends GSM-7 only and
  replaces any other character, so such a text is refused unless `shouldReplaceChars` is on. Its
  webhook is not signed, so the address carries `reportSecret`. The docs do not show the body of an
  error; the driver reads `code`, then the status.
- **SendPulse** (sms-383): `POST /sms/send` with a token of the OAuth client credentials, posted as
  a form like its own SDK; one campaign per recipient, as the answer only counts the `exceptions`
  and names none. `sendAt` is refused, as `date` names no time zone; no reports, as no SMS callback
  is documented. The code table covers its whole API, so the e-mail codes are left out (400 and 502
  would read as statuses).
- **SMSEagle** (sms-609): `POST /api/v2/messages/sms` of a hardware gateway in the customer's own network, the key in the header `access-token`; no default address, and plain `http` to a private one needs `insecure` or a trusted host like any other. SMS only, one call to every recipient, results by number; only `queued` with an id is accepted, as the docs show no refused entry. A sender is refused (the SIM card is the sender), a validity only as one of the 13 the device lists, never rounded. Webhooks are checked by their `apikey` (`reportSecret`); the device calls only public addresses.
- **Jusibe** (sms-416, Nigeria): `POST /smsapi/send_sms`, a form with Basic of the public key and access token, Nigerian numbers only and an alphanumeric sender on every message. One number per call, as the bulk call answers one id and only counts the invalid numbers, never naming them. No codes: 401 for the credentials, 400 for anything else, so an empty account looks like refused recipients. No templates, send time, validity or reports.
- **SMS Misr** (sms-366, Egypt): the API v2 (`POST /messages`), the account ID in `X-Client-Id` and an API key as Bearer, one number per call with the required `Idempotency-Key`, never repeated. A template goes to `POST /otp` and holds one code. At most 5 parts, a line break counted as CRLF; its campaigns (preview, polling, confirmation) are not used, so no send time. No reports: it has no delivery webhook for SMS.
- **SMSMessenger** (sms-387, South Africa): `POST /sms/send`, JSON with the e-mail address and the API token in headers, one number per call, as the bulk answer names no number. No sender field, so `from` is refused; `dateToSend` names no time zone, so no send time. Reports carry `checksum`, an HMAC-SHA1 of the sorted parameters; its two documentations differ on URL-encoding, so either form is taken, and one is refused once its `nonce-date` is over in every time zone.
- **CheapGlobalSMS** (sms-405): `POST /api_v1/` (`action=send_sms`), the name and password of a sub-account in the form body; one number per call, as a report names no number and a list gets one `batch_id`; the driver's own id goes into `callback_url`, checked by the secret of its address; `send_at` is written on the clock of UTC+1 with its offset, so the account's time zone never counts.
- **iSMS** (sms-336, Malaysia): `POST /isms_send_json.php` of isms.com.my, the username and password in the body, at most 50 numbers, one code and `sms_id` each, matched by number; `type` 1 only for ASCII; the terms are accepted only by the option `agreedTerm`; `sendAt` is refused, as `sendlater` has no documented format; reports are unsigned GETs of the address set in the account, checked by its secret, and `DELIVERED` is `sent`, as iSMS says it never confirms the handset.
- **SendHub** (sms-374): `POST /v1/messages`, Basic of a line's username and API key, only `+1` numbers and no sender, as a message goes from the line; one number per call, as a list gets one `message_id`; `420` is the plan's API limit, a quota error, and `ping` makes no call, as every call counts against it; no delivery reports are documented.
- **SMSPoh** (sms-391, Myanmar): the REST API v3 (`POST /api/rest/send`), Basic of an API key and secret, one number per call, as `/send/bulk` documents only the number, the text and the sender. No error codes, only the status; a message's own `status` tells a refused one, an unknown one is `unknown`. `sendAt` is refused, as `scheduledAt` names no time zone; `encryptKey` has SMSPoh store the text encrypted, and its answer, which repeats the key, stays out of the driver's errors. Reports are unsigned POSTs checked by the secret of their address, their fields read from the body and the query; `Success`, only in its examples, is `delivered`.
- **SMS.ir** (sms-528, Iran): `POST /v1/send/bulk`, the API key in the header `X-API-KEY`, at most 100 Iranian mobile numbers. `messageIds` names no number, but the docs promise an entry per number that corresponds to it, so it is read in the order sent and only when its length fits; `0` is the blacklist, `null` a wrong number or a text too long. A line has more digits than a sender of the base, so it is the option `lineNumber` and `from` is refused. Templates go through `send/verify`, one number per call, at once; `sendAt` is 1 hour to 365 days ahead. No reports, as no delivery webhook is documented.
- **Asanak** (sms-555, Iran): `POST /webservice/v2rest/sendsms`, the username and password of the web service in the JSON body, Iranian mobile numbers only. One number per call, as the answer to several is a list of ids that names no number and promises no order. Templates go to `template`, without a line. `1008` is a wrong parameter or wrong credentials, told apart by the status 401 or its message. `sendAt` is refused, as `scheduled` names no time zone; no reports, as it pushes only received messages.
- **SMSGatewayHub** (sms-473, India): `POST /api/mt/SendSMS` in JSON, the API key in the body, at most 100 numbers, matched by `Number`; the `JobId` is the batch id. The DLT entity and template ids belong to the connection (one connection per template), and only the channel `international` needs none. No send time (`schedtime` is documented only for the GET call, with the key in the address) and no call at `ping` (the balance needs the key in the address). Webhook events are unsigned, checked by the secret of their address. Its voice, WhatsApp, RCS and e-mail APIs are not used.
- **Unisender** (sms-409, Russia and Belarus): the method `sendSms` only (`POST /en/api/sendSms`), a form with the API key in the body, at most 150 numbers, matched by `phone`; no campaigns, so no send time. A code about one number on a call to several leaves all of them unknown. Webhook notifications are signed (`auth`: the MD5 of the raw body with the API key in its place), so there is no report secret. No call at `ping`.
- **SMS Masivos** (sms-606, Mexico): `POST /sms/send`, JSON with the key in the `apikey` header, one call to at most 500 Mexican numbers (ten digits, `country_code` 52), matched to `references` by number. `success` decides, not the HTTP status. A text has 160 characters without parts and the API replaces accents, so it is counted without them; `maxTextLength` raises the limit. `date` is Mexico City's clock. Reports come by `GET` or `POST`, unsigned, so the secret of the address is checked; the webhook also needs `HEAD`. The API reference refuses automated readers: the codes are from the provider's guides and its MCP server. No templates or validity.
- **EbulkSMS** (sms-418, Nigeria): `POST /sendsms.json`, the username and API key in the JSON body, a sender on every message. One number per call, as a bulk call only counts the valid numbers, never naming the dropped ones; the driver makes the `msgid`, which is the `messageId`. The statuses come in the body (`response.status`); a `SUCCESS` with `totalsent` 0 is a refused number. The balance and the reports (`getdlr`, polled) take the key only in the address, so `ping` makes no call and there are no reports. No templates, send time or validity; Unicode is undocumented.
- A recipient the answer of a provider leaves out is a refused result with the reason
  `not-answered` when another one was accepted, so no message id is lost; with none accepted the
  send fails with `SmsProviderError` and all are `unknown`.
- The send time of a provider that takes whole seconds is rounded up, so a message never goes early.
- An address that carries the report secret (`?secret=`) is `@Secret()` in the config of its driver.
- Not built: Clockwork SMS (sms-329), merged into TextAnywhere in April 2021, its site redirects
  there; WhatsApp Business (sms-333) waits for a decision whether it belongs here.
- Not built either (checked 2026-12-18): shut down or merged (Textlocal India and UK, Zipwhip,
  Pswin into LINK Mobility, Smstrade into CM.com, Hoiio, Smsgateway.me, Upsidewireless), domains
  gone or reused (Alfa-cell, Livesms, Ozioma, Sendsms247, Vsms, Dsms, Msg360, Ra, Jolis, the
  Ooredoo one, Smss, BearSMS), and no public HTTP API (Global Voice, Thesmsworld, Yamamah, Qsms,
  Proovl, Mimsms, Torpedos, Instant Alerts, Aobox).
- The Turkish drivers choose the operators' Turkish character set when the text fits it, and say
  that the base counts Turkish letters as UCS-2.
- **Bird** (sms-4): `POST /v1/sms/messages` of the Bird platform (`{us1|eu1}.platform.bird.com`,
  not the legacy MessageBird API), Bearer of a workspace key whose prefix names the region, one
  number per call (the batch endpoint is all-or-nothing); `scheduled_at` (a preview field) and a
  validity outside 60 seconds to 2 days refused; reports are Standard Webhooks events (`sms.*`),
  signed with the endpoint's or the workspace's callback secret.
- **Yandex Cloud** (sms-3): `Publish` of Cloud Notification Service (an Amazon SNS compatible
  form, `ResponseFormat=JSON`), one number per call, Russian numbers only (another one is refused
  as `to`); an IAM token as Bearer (`tokenProvider` in code, or a fixed `iamToken`) or the static
  access key of a service account signed with `awsSigV4Signer` (`ru-central1`, `sns`); the sender
  name as `AWS.SNS.SMS.SenderID`, `smsType` as `AWS.SNS.SMS.SMSType`. No delivery reports (the
  service only logs to Cloud Logging), no call at connect. The body of a `Publish` answer is not
  documented, so `MessageId` is read at the top, in `PublishResult` or from XML; not checked on
  an account yet.

## A connection attached after `SmsHost.connect` ran (2026-12-23, record-39)

- A connection attached after `SmsHost.connect` ran (decided by proposal 2026-12-23, by the session
  that works the todo, not by the user yet; record-39 of leyyo/common-mono; the same design as
  `CacheHost` of cache-mono and `SearchHost` of search-mono): the host opens what is attached late,
  instead of the application declaring `before: [SmsHost]` on its hook (which works, and stays
  allowed). Before, such a connection was never registered with `connections`, had no health check,
  was never opened when eager, and its first send failed as unavailable. The pool tells the host of
  every attach through the pool's own watch, `smses.$leyyo.watch` (`createAttachWatch` of
  `@leyyo/core` 2.0.269, the floor of `@leyyo/sms` since; the host watches from the moment it took
  its list until its shutdown hook). The host registers it with `connections` in the attach itself,
  so its first send opens it (one shared open) whichever hook uses it first, and gives it its health
  check, `sms-<name>`; reading its config and `connections.start` (the open of an eager one) run in
  the background. `SmsHost.connectLate`, a hook of `ready` and of `verify` (after every ready hook),
  waits for them and throws the first failure, so a wrong config or an eager required one that
  cannot open fails the start with its own error, never silently. After `verify` nothing waits: the
  failure is logged as an error (`an SMS connection attached after the start failed`) and the send
  fails with it; the next one tries again. The shutdown hook closes everything attached, late ones
  included, and ends the watch: one attached after it is not opened. Not covered: a host that is
  itself first loaded inside a hook (a plain `import()` with no static import of `@leyyo/sms`
  anywhere) has no bootstrap hook in that start, so nothing watches. Known limit, kept on purpose
  (record-39): a connection attached while the application runs gets no decorated classes; what the
  start binds to the connections it finds is not bound again. Tests: sms-t1108 … sms-t1110
  (`workspaces/base/test/late-attach.test.ts`, on the fake driver).

## `@SmsReports` on a controller under a method's `@Public()` (2026-12-24)

- With `@leyyo/core` 2.0.277 an opener (`@Public` of `@leyyo/security`) drops the rules that ask
  for a caller of the levels above it and never a rule tagged `secures-itself`, whatever level it
  was put on. Before, `@SmsReports` on a controller with `@Public()` on a method left that route
  without its signature check, silently.
- Nothing changed in `@leyyo/sms-http` but its floor of `@leyyo/core` (`^2.0.277`), the README and
  the tests that pin it with the real decorator and a stand-in of the opener (sms-t1111 on the
  controller, sms-t1112 beside the rule on the route; `workspaces/http/test/opener.test.ts`, on
  the Vonage driver's secret of the address, no call to Vonage).
- The README said `@Public()` goes next to the rule on an application that secures every route;
  that starts only with `@leyyo/security` 2.0.49 or later (up to 2.0.48 its start check stopped
  with `leyyo.security.auth.no-authentication`), and the README says so now.

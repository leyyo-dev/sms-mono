# Todo

## Future providers (2026-11-21)

- [1][np] Add a Huawei Cloud Message & SMS (MSGSMS) driver once `HttpClient` can sign a request
  ([6]) or Huawei ships a send operation in its SDK. Today: `POST {app access address}/sms/batchSendSms/v1`
  (form body: `from` channel number, `to` up to 500 numbers, `templateId`, `templateParas`,
  `statusCallback`, `signature`; answer `code` `000000` and `result[]` with `smsMsgId`, `status`,
  `total` parts) authenticates only with WSSE (`Authorization: WSSE realm="SDP",profile="UsernameToken",type="Appkey"`
  and `X-WSSE`) or the AK/SK `SDK-HMAC-SHA256` signature, both in `Authorization`;
  `@huaweicloud/huaweicloud-sdk-msgsms` 3.1.223 has only management operations, and KooMessage
  has no npm SDK. Checked 2026-11-21 (`docs/design.md` decision 11).
- [2][np] Add a Google Cloud driver once Google offers a general SMS send service. Today: none;
  Identity Platform / Firebase `accounts.sendVerificationCode` sends only sign-in codes whose text
  cannot be set. Checked 2026-11-21.
- [3][low] Add a Yandex Cloud driver for Cloud Notification Service SMS (GA in Q2 2026): its
  SNS-compatible `Publish` at `https://notifications.yandexcloud.net/` (`PhoneNumber` in E.164,
  Russian numbers only, `MessageAttributes` `AWS.SNS.SMS.SenderID` and `AWS.SNS.SMS.SMSType`),
  with an IAM token as Bearer (`tokenProvider`, refreshed) or static keys with SigV4 through
  `@aws-sdk/client-sns` and its endpoint; a sandbox sends only to verified numbers, an own sender
  takes 2 to 4 weeks to register. Checked 2026-11-21.
- [4][low] Add a Bird driver (`@leyyo/sms-bird`) on the Bird platform
  (`https://{us1|eu1}.platform.bird.com/v1/sms/messages` or `/v1/sms/batches`, `Authorization:
Bearer bk_...` through `tokenProvider`; `id` and `segments.count` in the answer), not on the
  legacy MessageBird API (`rest.messagebird.com/messages`, `Authorization: AccessKey <key>` only,
  which `HttpClient` cannot send; `messagebird` npm 4.0.1 unmaintained since 2023-01). Checked
  2026-11-21.
- [5][low] Add the SMS channel of the Sinch Conversation API: Sinch put its standalone SMS REST
  API (the driver's) on end of sale on 2026-04-15; new projects are pointed to the Conversation
  API.

## The HTTP client (2026-11-21)

- [6][low] Add a request signer to `HttpClient` of leyyo/http-mono: a hook that gets the method,
  the URL, the headers and the body and returns the headers to add, `Authorization` included.
  It would bring Huawei ([1]), Infobip's API key (`App <key>`), Alibaba's V3 signature ([7]) and
  the vendor-SDK drivers of email-mono (decision 15 there) onto `HttpClient`.
- [7][low] Move `@leyyo/sms-alibaba` (and `@leyyo/email-alibaba`) from the RPC HMAC-SHA1
  signature, which Alibaba Cloud marks discontinued, to ACS3-HMAC-SHA256 once [6] exists (or
  through `@alicloud/dysmsapi20170525`).
- [8][low] Add `client_secret_post` to `oidcClientCredentials` of `@leyyo/http`, so
  `@leyyo/sms-infobip` can take an OAuth token (`POST /auth/1/oauth2/token` takes the client id and
  secret in the form body).

## Features (2026-11-21)

- [9][low] Add delivery reports: a parser per driver that turns the provider's webhook (Twilio's
  status callback, Vonage's DLR, Infobip's report, ...) into one `SmsReport` (`messageId`, `to`,
  a status literal such as `delivered`, `failed`, `expired`, the provider's reason, the time), with
  the provider's signature check (`X-Twilio-Signature`, Vonage's signed webhooks), and a route
  helper for leyyo/server-mono.
- [10][low] Add verification (OTP) through the providers' verify APIs (Twilio Verify, Vonage
  Verify, Infobip 2FA, Sinch Verification) as an area of its own (`sendCode`, `checkCode`), not on
  `SmsBase`: the provider keeps the code, the channel may be voice or e-mail, the errors differ.
- [11][low] Count the parts with the national language shift tables of 3GPP TS 23.038 (Turkish
  first) in `smsSegmentTool`, as an option, so the Turkish drivers report what the operators bill.
- [12][low] Add signed requests to `@leyyo/sms-vonage` (`signatureSecret`, `signatureMethod`) for
  accounts that require them, after settling how the string to sign is built (the docs and
  Vonage's SDK differ).
- [13][low] Map Netgsm's templates (`POST /sms/v3/send/template`) in `@leyyo/sms-netgsm`.
- [14][low] Send Alibaba Cloud templates to the Chinese mainland from international-site accounts
  through `SendMessageWithTemplate` (Dysmsapi 2018-05-01).
- [15][low] Let `@leyyo/sms-mutlucell` send to numbers outside Turkey once Mutlucell documents
  their form.
- [16][low] Send Plivo's bulk `dst` (up to 1,000 numbers, `<`-joined) in one call once Plivo
  documents that the uuids follow the order of the numbers.
- [17][low] Add an `encoding` option to `@leyyo/sms-telnyx` (`auto`, `gsm7`, `ucs2`).

## Accounts (2026-11-21)

- [18][low] Run the live tests on real accounts (`SMS_{DRIVER}_*` and `SMS_{DRIVER}_TEST_TO`, each
  README), and check what the fakes could only guess: which reason AWS answers for a bad number
  (`ValidationException` / `ConflictException`), ACS's codes besides 400 and 401, Plivo's error
  texts, Vonage's answer to wrong Basic credentials, the per-message statuses of ClickSend, the
  answers of Mutlucell and Verimor.

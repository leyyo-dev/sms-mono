<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████ ░█████████████  ░███████ ░████████  ░███████
░██       ░██   ░██   ░██░██░██████░██   ░██   ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░██    ░██░██    ░██░██    ░██
       ░██░██   ░██   ░██       ░██░██   ░██   ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

# @leyyo/sms-mono

SMS senders of the Leyyo platform for Node.js: the HTTP APIs of SMS providers and the clouds' messaging services, as named connections in the DI layer

Workspaces (each versions on its own):

| Folder                      | Package                     | What it has                                                                                                                                                                           |
| --------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspaces/base`           | `@leyyo/sms`                | `SmsBase`, the setup, pool, host, message checks (E.164, sender ids), `smsSegmentTool`, errors, metrics; `SmsMemory` under `/testing`; `SmsNotificationChannel` under `/notification` |
| `workspaces/testing`        | `@leyyo/sms-testing`        | `smsSuite`, the behaviour every driver must have, on Vitest; a dev dependency of tests only                                                                                           |
| `workspaces/http`           | `@leyyo/sms-http`           | `@SmsReports`: a route of `@leyyo/server` that takes the verified delivery reports of a connection                                                                                    |
| `workspaces/twilio`         | `@leyyo/sms-twilio`         | `SmsTwilio`: Twilio's Messages API through `HttpClient` of `@leyyo/http`, no SDK; one number per call                                                                                 |
| `workspaces/vonage`         | `@leyyo/sms-vonage`         | `SmsVonage`: Vonage's SMS API through `HttpClient`, no SDK                                                                                                                            |
| `workspaces/plivo`          | `@leyyo/sms-plivo`          | `SmsPlivo`: Plivo's Message API through `HttpClient`, no SDK                                                                                                                          |
| `workspaces/telnyx`         | `@leyyo/sms-telnyx`         | `SmsTelnyx`: Telnyx's Messaging API v2 with a bearer key, through `HttpClient`, no SDK                                                                                                |
| `workspaces/sinch`          | `@leyyo/sms-sinch`          | `SmsSinch`: Sinch's SMS REST API (batches), an API token or OAuth, through `HttpClient`, no SDK                                                                                       |
| `workspaces/clicksend`      | `@leyyo/sms-clicksend`      | `SmsClicksend`: ClickSend's REST API v3 through `HttpClient`, no SDK                                                                                                                  |
| `workspaces/infobip`        | `@leyyo/sms-infobip`        | `SmsInfobip`: Infobip's `sms/3/messages` with Basic authentication, through `HttpClient`, no SDK                                                                                      |
| `workspaces/aws`            | `@leyyo/sms-aws`            | `SmsAws`: AWS End User Messaging SMS `SendTextMessage` through `@aws-sdk/client-pinpoint-sms-voice-v2` (SigV4)                                                                        |
| `workspaces/acs`            | `@leyyo/sms-acs`            | `SmsAcs`: Azure Communication Services SMS, the access key (HMAC by `@leyyo/http-signers`) or an Entra ID token, through `HttpClient`                                                 |
| `workspaces/alibaba`        | `@leyyo/sms-alibaba`        | `SmsAlibaba`: Alibaba Cloud SMS, `SendSms` (templates) and `SendMessageToGlobe` (texts), ACS3 by `@leyyo/http-signers`, through `HttpClient`                                          |
| `workspaces/tencent`        | `@leyyo/sms-tencent`        | `SmsTencent`: Tencent Cloud SMS `SendSms` (templates), TC3 by `@leyyo/http-signers`, through `HttpClient`                                                                             |
| `workspaces/huawei`         | `@leyyo/sms-huawei`         | `SmsHuawei`: Huawei Cloud Message & SMS `batchSendSms` (templates), X-WSSE by `@leyyo/http-signers`, through `HttpClient`                                                             |
| `workspaces/netgsm`         | `@leyyo/sms-netgsm`         | `SmsNetgsm`: Netgsm's SMS API v3 with its token login, through `HttpClient`                                                                                                           |
| `workspaces/iletimerkezi`   | `@leyyo/sms-iletimerkezi`   | `SmsIletimerkezi`: İletimerkezi's `send-sms` through `HttpClient`                                                                                                                     |
| `workspaces/verimor`        | `@leyyo/sms-verimor`        | `SmsVerimor`: Verimor's `v2/send.json` through `HttpClient`                                                                                                                           |
| `workspaces/mutlucell`      | `@leyyo/sms-mutlucell`      | `SmsMutlucell`: Mutlucell's XML gateway through `HttpClient`                                                                                                                          |
| `workspaces/mobildev`       | `@leyyo/sms-mobildev`       | `SmsMobildev`: Mobildev's XML API through `HttpClient`, one number per call                                                                                                           |
| `workspaces/clickatell`     | `@leyyo/sms-clickatell`     | `SmsClickatell`: Clickatell's One API (`v1/message`) through `HttpClient`, no SDK                                                                                                     |
| `workspaces/smsto`          | `@leyyo/sms-smsto`          | `SmsSmsto`: SMS.to's `sms/send` with a bearer key, through `HttpClient`, no SDK; one number per call                                                                                  |
| `workspaces/smsapi`         | `@leyyo/sms-smsapi`         | `SmsSmsapi`: SMSAPI's `sms.do` (.com or .pl) with an OAuth token, through `HttpClient`, no SDK                                                                                        |
| `workspaces/mocean`         | `@leyyo/sms-mocean`         | `SmsMocean`: MoceanSMS's `rest/2/sms` through `HttpClient`, no SDK                                                                                                                    |
| `workspaces/msg91`          | `@leyyo/sms-msg91`          | `SmsMsg91`: MSG91's Flow API (approved templates) through `HttpClient`, no SDK                                                                                                        |
| `workspaces/ovh`            | `@leyyo/sms-ovh`            | `SmsOvh`: OVHcloud's `sms/{serviceName}/jobs`, signed `X-Ovh-*`, through `HttpClient`, no SDK                                                                                         |
| `workspaces/smsfactor`      | `@leyyo/sms-smsfactor`      | `SmsSmsfactor`: SMSFactor's `send` through `HttpClient`, no SDK; one number per call                                                                                                  |
| `workspaces/websms`         | `@leyyo/sms-websms`         | `SmsWebsms`: websms (LINK Mobility Austria) `smsmessaging/text` through `HttpClient`, no SDK                                                                                          |
| `workspaces/cellsynt`       | `@leyyo/sms-cellsynt`       | `SmsCellsynt`: Cellsynt's HTTP gateway (`sms.php`, a form) through `HttpClient`; one number per call                                                                                  |
| `workspaces/cm`             | `@leyyo/sms-cm`             | `SmsCm`: CM.com's Business Messaging API, SMS channel only, through `HttpClient`, no SDK                                                                                              |
| `workspaces/textmagic`      | `@leyyo/sms-textmagic`      | `SmsTextmagic`: Textmagic's REST API v2 (`api/v2/messages`) through `HttpClient`, no SDK; one number per call                                                                         |
| `workspaces/bandwidth`      | `@leyyo/sms-bandwidth`      | `SmsBandwidth`: Bandwidth's Messaging API v2 with an OAuth 2.0 client, through `HttpClient`, no SDK; one number per call                                                              |
| `workspaces/messente`       | `@leyyo/sms-messente`       | `SmsMessente`: Messente's Omnichannel API, SMS channel only, through `HttpClient`, no SDK; one number per call                                                                        |
| `workspaces/smsru`          | `@leyyo/sms-smsru`          | `SmsSmsru`: SMS.ru's `sms/send` through `HttpClient`, no SDK                                                                                                                          |
| `workspaces/kaleyra`        | `@leyyo/sms-kaleyra`        | `SmsKaleyra`: Kaleyra.io's `v1/{SID}/messages` on the account's pod, through `HttpClient`, no SDK                                                                                     |
| `workspaces/octopush`       | `@leyyo/sms-octopush`       | `SmsOctopush`: Octopush's SMS campaign API through `HttpClient`, no SDK                                                                                                               |
| `workspaces/mitto`          | `@leyyo/sms-mitto`          | `SmsMitto`: Mitto's SMS API through `HttpClient`, no SDK; one number per call                                                                                                         |
| `workspaces/seven`          | `@leyyo/sms-seven`          | `SmsSeven`: seven.io (formerly Sms77) `api/sms` through `HttpClient`, no SDK; signed webhooks                                                                                         |
| `workspaces/esms`           | `@leyyo/sms-esms`           | `SmsEsms`: eSMS (Vietnam) `SendMultipleMessage_V4` through `HttpClient`, no SDK                                                                                                       |
| `workspaces/spirius`        | `@leyyo/sms-spirius`        | `SmsSpirius`: Spirius's SMS REST API (`v1/sms/mt/send`) through `HttpClient`, no SDK                                                                                                  |
| `workspaces/bulksmsnigeria` | `@leyyo/sms-bulksmsnigeria` | `SmsBulksmsnigeria`: BulkSMSNigeria's API v2 (`api/v2/sms`) through `HttpClient`, no SDK                                                                                              |
| `workspaces/dexatel`        | `@leyyo/sms-dexatel`        | `SmsDexatel`: Dexatel's `v1/messages`, SMS channel only, through `HttpClient`, no SDK                                                                                                 |
| `workspaces/tyntec`         | `@leyyo/sms-tyntec`         | `SmsTyntec`: tyntec's Messaging API (`messaging/v1/sms`) through `HttpClient`, no SDK                                                                                                 |
| `workspaces/smsglobal`      | `@leyyo/sms-smsglobal`      | `SmsSmsglobal`: SMSGlobal's REST API v2 with its MAC signature, through `HttpClient`, no SDK                                                                                          |
| `workspaces/skebby`         | `@leyyo/sms-skebby`         | `SmsSkebby`: Skebby's REST API (`API/v1.0/REST/sms`) through `HttpClient`, no SDK                                                                                                     |
| `workspaces/gatewayapi`     | `@leyyo/sms-gatewayapi`     | `SmsGatewayapi`: GatewayAPI's Messaging API through `HttpClient`, no SDK; signed webhooks                                                                                             |

The decisions of the base and of each driver are in `docs/design.md`; the providers without a driver
(Google Cloud, Yandex Cloud, Bird) and the open work are in `docs/todo.md` of leyyo/common-mono.

## Commands

- `npm run check`: types, lint, format, unused code (knip) and tests; it must pass before a commit.
- `npm run fix`: formats and fixes what lint can.
- `leyyo commit "<message>"`, `leyyo publish`: the global leyyo CLI (`npm i -g @leyyo/cli-runner`).
- `leyyo generate <kind> <Name>` (`leyyo g`): new files of the leyyo kinds; `leyyo generate help`.

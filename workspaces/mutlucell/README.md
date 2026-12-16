<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                            ░██   ░██                              ░██░██
                            ░██   ░██                              ░██░██
░█████████████ ░██    ░██░████████░██░██    ░██ ░███████  ░███████ ░██░██
░██   ░██   ░██░██    ░██   ░██   ░██░██    ░██░██    ░██░██    ░██░██░██
░██   ░██   ░██░██    ░██   ░██   ░██░██    ░██░██       ░█████████░██░██
░██   ░██   ░██░██   ░███   ░██   ░██░██   ░███░██    ░██░██       ░██░██
░██   ░██   ░██ ░█████░██    ░████░██ ░█████░██ ░███████  ░███████ ░██░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 mutlucell
🟩 turkey
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-mutlucell

The [Mutlucell](https://www.mutlucell.com.tr) driver of the Leyyo SMS senders: `POST
/smsgw-ws/sndblkex` of its XML SMS gateway through `HttpClient` of `@leyyo/http`, the user name and
password as attributes of the XML. It extends `SmsBase` of `@leyyo/sms`, so it has the same
`send`, setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

Mutlucell documents only this XML interface for SMS (its İYS API is a separate one); the driver
builds the XML itself, every value escaped, without an XML library, and reads the plain-text
answer without a parser.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_MUTLUCELL_CONFIG, SmsMutlucell } from '@leyyo/sms-mutlucell';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMutlucell.configure(SMS_MUTLUCELL_CONFIG); // `main`, SMS_MUTLUCELL_*
```

| Option             | `SMS_MUTLUCELL_*`    | Default                       | What it is                                                                                                   |
| ------------------ | -------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`         | `USERNAME`           | required                      | `ka`: the user name of the account                                                                           |
| `password`         | `PASSWORD`           | required                      | `pwd`: its password, or its API key when one was created                                                     |
| `charset`          | `CHARSET`            | from the text                 | `default`, `turkish` or `unicode` for every text                                                             |
| `iysBrandCode`     | `IYS_BRAND_CODE`     | none                          | `brandCode`: the İYS brand code, for commercial messages                                                     |
| `iysRecipientType` | `IYS_RECIPIENT_TYPE` | `BIREYSEL`                    | `TACIR` checks the merchants' consents (`brandCode="..._TACIR"`)                                             |
| `baseUrl`          | `BASE_URL`           | `https://smsgw.mutlucell.com` | the address of the gateway (a proxy, a test)                                                                 |
| `insecure`         | `INSECURE_REASON`    | none                          | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`             | `FROM`               | none                          | `org`: the sender (originator) of the messages that give none                                                |
| `callTimeoutMs`    | `CALL_TIMEOUT_MS`    | 1 minute                      | one send or ping; also the client's limit; `0` for none                                                      |
| `eager`            | `EAGER`              | off                           | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_MUTLUCELL_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `password`, `iysBrandCode` and `baseUrl` are sealed. An empty user name or password
stops the connect (`leyyo.sms.mutlucell.missing-credentials`), as does a control character in
them or in the brand code (`leyyo.sms.mutlucell.wrong-option`): XML cannot carry it. The client
sends no correlation id, no baggage and no `Authorization` header. `connectTimeoutMs` is not used:
opening makes no call.

## How it sends

- **Connect** makes no call. `ping` reads the credits left (`POST /smsgw-ws/gtcrdtex`,
  `<smskredi ka pwd/>`, answered `$` and the credits), which proves the credentials.
- **One package per message**: one `mesaj` element with the text in `metin` and every recipient
  in `nums`, comma separated; `Content-Type: text/xml; charset=UTF-8`.
- **Attributes of `smspack`**: `ka`, `pwd`, `org` (the sender; Mutlucell allows none for an
  account without an originator), `charset`, `tarih` (`sendAt`) and `bitis` (`sendAt` or now,
  plus `validityMs`; Mutlucell tries a message for 24 hours without it), both as
  `yyyy-MM-dd HH:mm` on the wall clock of Istanbul, rounded up to the minute, and `brandCode`.
- **Escaping**: `& < > " '` become `&amp; &lt; &gt; &quot; &apos;` in the text and in every
  attribute; a text with a control character (but tab, line feed and carriage return) is refused,
  as XML 1.0 cannot carry it.
- **Numbers**: Turkish numbers only, as `90` and ten digits; the gateway's documents describe no
  number abroad.
- **Character set**: `charset` of the options, else from the text: none (`default`) when it is
  GSM-7, `turkish` when only the Turkish letters `ŞşĞğçıİ` are outside GSM-7, else `unicode`.
  `default` would turn Turkish letters into Latin ones (`ş` to `s`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                               | `field`    |
  | ------------------------------------------------------------------ | ---------- |
  | a phone number or a short code as sender (an originator is a name) | `from`     |
  | a `template`: Mutlucell has none                                   | `template` |
  | a number that is not Turkish                                       | `to`       |
  | a control character in the text                                    | `text`     |

- **Dropped**: `reference` and `tags` (the gateway keeps neither).
- **Answer**: `$<id>#<credits>`; the id is the message's `messageId`. The answer has no result per
  recipient, so every recipient is accepted: Mutlucell drops invalid and landline numbers itself
  and says nothing of them. The credits are not mapped to parts (they count every recipient, the
  dropped ones not).
- **Parts**: `segments` is the base's count, with the Turkish shift table (`shiftTable`): a text
  with Turkish letters is GSM-7 with `ŞşĞğçıİ` taking two septets, 155 in one part and 149 in each
  of more, as `turkish` sends it. Mutlucell's guide says 150 a part, so the billed parts may still
  differ by one on long texts.
- **Sender ids**: letters, digits and spaces only (no `senderChars`): Mutlucell publishes no
  character list.
- No retries (`docs/design.md`).

## Errors

The plain-text code of the answer (in a 200 or in an error status) first, then the status
(`classOfStatus` of the base):

| Mutlucell code                                                                                                                | Error                    |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 21 (not the account's originator), 23 (wrong user name or password), 30 (account not activated), 34 (no API access); 401, 403 | `SmsAuthenticationError` |
| 20 (the XML is missing or wrong); another 4xx                                                                                 | `SmsRejectedError`       |
| 22 (not enough credits), 24 (another operation of the account is running); 429                                                | `SmsQuotaError`          |
| 25 (SMSC stopped); 502, 503; not reached                                                                                      | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                               | `SmsTimeoutError`        |
| an unknown code or answer; another 5xx                                                                                        | `SmsProviderError`       |

The gateway never names an invalid number, so no answer maps to `SmsInvalidNumberError` (sms-t175).

Relied on: Mutlucell's [API documents](https://www.mutlucell.com.tr/toplusmsapi/) (pages
`hm_xmlin_formati_nasil_olmalidir_.htm`, `hm_smspack_parametreleri.htm` for `ka`, `pwd`, `org`,
`tarih`, `bitis`, `charset`, `brandCode`, `hm_numbs_elementi.htm`, `hm_xml_kodunu_post_etme.htm`
for the address, the content type and `$id#credits`, `hm_xml_olustururken_dikkat_edilme.htm` for
the escaping and the 8 MB limit, `hm_hata_kodlari.htm`, `hm_kontr_sorgulama.htm` and
`hm_trke_karakterli_sms_gnderimi.htm`), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the gateway on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` reads the credits and sends one real SMS when these are set, and is skipped
otherwise; it prints no value:

```sh
SMS_MUTLUCELL_USERNAME=<the user name> \
SMS_MUTLUCELL_PASSWORD=<the password or API key> \
SMS_MUTLUCELL_TEST_TO=<the recipient, a Turkish number in E.164> \
npx vitest run test/live.test.ts
```

`SMS_MUTLUCELL_FROM` sets the originator.

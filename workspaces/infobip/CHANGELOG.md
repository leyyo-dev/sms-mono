# Changelog

## 0.1.28 (2026-12-28)

sms: seven more gateways (smspoh, smsir, asanak, smsgatewayhub, unisender, smsmasivos, ebulksms); the README of a driver not tried on a real account says so

## 0.1.27 (2026-12-28)

sms: eight more gateways (aspsms, cpsms, firetext, kavenegar, labsmobile, altiria, taqnyat, turbosms); callback addresses that carry the report secret are secret; send times are rounded up to the unit of the provider

## 0.1.26 (2026-12-28)

SmsAlibabaTemplateApi is a defined literal with texts

## 0.1.25 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 0.1.24 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 0.1.23 (2026-12-25)

sms: unknown outcomes are told; a token that fails leaves the recipients unsent

## 0.1.22 (2026-12-23)

tests: suites against real servers record their run with vitestKit.useRealRun (site-33)

## 0.1.21 (2026-12-23)

sms: the verify errorClassOf gets the op (Twilio and Sinch map a 404 at send there); SmsAlibabaTemplateApi is a literal; twilio, vonage and infobip name verification (sms-1106)

## 0.1.20 (2026-12-23)

sms: verification (/verify, four drivers), delivery reports in five more drivers, shift tables as sub-entries, Vonage signed requests, Alibaba template API, BTK sender ids; new sms-bird and sms-yandex; Sinch conversation API (sms-290, sms-632, sms-12, sms-10, sms-14, sms-22, sms-3, sms-4, sms-5)

## 0.1.19 (2026-12-17)

Infobip: trade the user for an OAuth token (shouldUseToken)

## 0.1.18 (2026-12-16)

Telnyx takes an encoding option (sms-17); Infobip takes an API key as App beside Basic (sms-21)

## 0.1.17 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 0.1.16 (2026-12-14)

Add the since records of the config keys

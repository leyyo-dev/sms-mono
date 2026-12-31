# Changelog

## 0.1.47 (2027-01-01)

sms: canReport tells whether a driver reads delivery reports (sms-t1808)

## 0.1.46 (2026-12-28)

sms: seven more gateways (smspoh, smsir, asanak, smsgatewayhub, unisender, smsmasivos, ebulksms); the README of a driver not tried on a real account says so

## 0.1.45 (2026-12-28)

sms: eight more gateways (aspsms, cpsms, firetext, kavenegar, labsmobile, altiria, taqnyat, turbosms); callback addresses that carry the report secret are secret; send times are rounded up to the unit of the provider

## 0.1.44 (2026-12-28)

SmsAlibabaTemplateApi is a defined literal with texts

## 0.1.43 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 0.1.42 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 0.1.41 (2026-12-25)

sms: unknown outcomes are told; a token that fails leaves the recipients unsent

## 0.1.38 (2026-12-23)

tests: the suite passes against the built packages (test:dist); internals read from the source only

## 0.1.37 (2026-12-23)

a source attached after the start is opened, health-checked and closed (record-39)

## 0.1.36 (2026-12-23)

sms: the verify errorClassOf gets the op (Twilio and Sinch map a 404 at send there); SmsAlibabaTemplateApi is a literal; twilio, vonage and infobip name verification (sms-1106)

## 0.1.35 (2026-12-23)

sms: verification (/verify, four drivers), delivery reports in five more drivers, shift tables as sub-entries, Vonage signed requests, Alibaba template API, BTK sender ids; new sms-bird and sms-yandex; Sinch conversation API (sms-290, sms-632, sms-12, sms-10, sms-14, sms-22, sms-3, sms-4, sms-5)

## 0.1.33 (2026-12-18)

Move the pool onto core's dataSourcePools (common-1980)

## 0.1.32 (2026-12-17)

Lazy part of the data-source contract suite (test-153)

## 0.1.31 (2026-12-17)

Count SMS parts with the Turkish single shift table for Netgsm, Verimor and Mutlucell (sms-11)

## 0.1.30 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 0.1.29 (2026-12-16)

Host starts its connections with connections.startAll (llm-12)

## 0.1.28 (2026-12-11)

sms: route-only report webhook

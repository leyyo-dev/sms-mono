# SMS Sağlayıcıları ve Plugin Mimarisi

Bu doküman, eklenti (plugin) tabanlı mimarinizde kullanabileceğiniz popüler global ve bölgesel SMS sağlayıcılarını ve bu sağlayıcılar için standartlaştırılabilecek TypeScript interface tanımını içerir.

---

## 1. Popüler SMS Sağlayıcıları

### Global / Çok Bölgeli Devler (Dünya Geneli)
* **Twilio** (`twilio`) — Sektör standardı Node.js SDK'sı ve geniş kapsama alanı.
* **Sinch** — MessageBird/Bird birleşimiyle devasa global ağ.
* **Vonage** (`@vonage/server-sdk`) — Eski adıyla Nexmo (Ericsson bünyesinde).
* **Plivo** (`plivo`) — Twilio'nun doğrudan ve ekonomik alternatiflerinden biri.
* **Telnyx** (`telnyx`) — Geliştirici dostu ve şeffaf fiyatlandırmalı API.
* **Infobip** (`@infobip-api/sdk`) — Avrupa merkezli kurumsal CPaaS çözümü.
* **AWS End User Messaging** (`@aws-sdk/client-sns` / Pinpoint) — Yüksek hacimli AWS entegrasyonları.
* **Bird** (MessageBird) — Omnichannel iletişim platformu.
* **ClickSend** (`clicksend`) — Geliştirici odaklı SMS ve bildirim servisi.
* **Bandwidth** — Kendi şebeke altyapısına sahip ABD/Global sağlayıcı.

### Türkiye
* **İletimerkezi** — Geliştirici dostu REST API ve Node.js SDK desteği.
* **Netgsm** — Türkiye'de en yaygın kullanılan operatör/gateway çözümlerinden biri.
* **MutluCell** — Kurumsal SMS ve OTP çözümleri.
* **Verimor** — Sanal santral ve SMS çözümleri.
* **Organik Haberleşme** — REST API destekli toplu SMS.
* **Posta Güvercini** — Toplu SMS API altyapısı.
* **Tescom** — Kurumsal mesajlaşma servisleri.
* **Vatansms** — Hızlı OTP ve mesaj gönderim servisi.

### Kuzey Amerika (ABD & Kanada)
* **SignalWire** (`@signalwire/realtime-api`) — FreeSWITCH geliştiricileri tarafından kurulan platform.
* **Textmagic** (`textmagic-rest-cpp-v2` / REST API) — İşletme odaklı mesajlaşma.
* **EZ Texting** — Pazarlama ve transactional SMS altyapısı.
* **Smsmode** — Fransa ve Kuzey Amerika odaklı iletişim API'si.

### Avrupa
* **Clickatell** — Afrika / İngiltere çıkışlı global dev.
* **Link Mobility** — İskandinavya ve Kuzey Avrupa lideri.
* **Messente** — Transactional SMS ve OTP odaklı API.
* **SMSAPI** — Polonya / Avrupa odaklı SMS gateway.
* **CM.com** — Hollanda merkezli kurumsal mesajlaşma platformu.
* **Textlocal** — İngiltere merkezli toplu SMS altyapısı.
* **Sms77** (`sms77-client`) — Almanya merkezli geliştirici dostu SMS API.

### Asya Pasifik & MENA (Orta Doğu & Afrika)
* **Unifonic** — Suudi Arabistan / MENA bölgesinin lider CPaaS platformu.
* **CEQUENS** — Mısır ve Orta Doğu odaklı iletişim platformu.
* **Kaleyra** — Tata Communications bünyesinde global servis.
* **GupShup** — Hindistan ve Güneydoğu Asya pazarlama ve OTP platformu.
* **Exotel** — Hindistan / Güneydoğu Asya mesajlaşma altyapısı.

---

## 2. Eklenti (Plugin) İçin Standardize SMS Interface

Eklenti tabanlı sisteminizde tüm SMS plugin'lerinin uyması gereken temel kontrat tanımı:

```typescript
export type SmsPhone = string;
export type SmsOptionsMeta = Record<string, unknown>;
export type SmsIdLike = string | number;
export type SmsStatusLike = string;
export type SmsStatusDefault = 'queued' | 'sent' | 'delivered' | 'failed';
export type SmsResponse = unknown;

export interface SmsOptions<M extends SmsOptionsMeta> {
  /** Alıcının telefon numarası (E.164 formatında: +905XXXXXXXXX) */
  to: SmsPhone;
  
  /** Mesaj metni */
  body: string;
  
  /** Gönderen başlığı (Alfanumerik Sender ID veya Alıcı No) */
  from?: SmsPhone;
  
  /** İsteğe bağlı özel metadata bilgileri */
  metadata?: M;
}

export interface SmsSendResult<
    I extends SmsIdLike = string,
    S extends SmsStatusLike = SmsStatusDefault,
    R extends SmsResponse = unknown
> {
  /** Sağlayıcı tarafındaki benzersiz mesaj ID'si */
  messageId: I;
  
  /** Mesajın ilk durumu (sent, queued, failed vb.) */
  status: S;
  
  /** Sağlayıcıdan dönen ham yanıt */
  rawResponse?: R;
}

export interface SmsProvider<
    I extends SmsIdLike = string,
    S extends SmsStatusLike = SmsStatusDefault,
    R extends SmsResponse = unknown,
    M extends SmsOptionsMeta = SmsOptionsMeta
> {
  /** Sağlayıcının benzersiz adı (örn: "twilio", "netgsm") */
  readonly name: string;

  /**
   * Tekil SMS Gönderimi
   */
  send(options: SmsOptions<M>): Promise<SmsSendResult<I, S, R>>;

  /**
   * Toplu SMS Gönderimi (Opsiyonel)
   */
  sendBatch?(options: {
    to: [SmsPhone, ...SmsPhone[]];
    body: string;
    from?: SmsPhone;
  }): Promise<SmsSendResult<I, S, R>[]>;

  /**
   * OTP (Tek Kullanımlık Şifre) Gönderimi (Opsiyonel)
   */
  sendOtp?(to: SmsPhone, codeLength?: number): Promise<{ verificationId: string }>;

  /**
   * OTP Doğrulama (Opsiyonel)
   */
  verifyOtp?(verificationId: string, code: string): Promise<boolean>;

  /**
   * Webhook Rapor Dinleyicisi (Delivery Receipt / DLR takibi)
   */
  handleDeliveryReport?(payload: any): {
    messageId: string;
    status: 'delivered' | 'failed' | 'rejected' | 'pending';
    updatedAt: Date;
  };
}
```

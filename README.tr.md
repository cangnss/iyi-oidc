# iyi-oidc

*[English](README.md)*

[iyi](https://iyi.dev) ve [iyi-web](https://github.com/sdogruyol/iyi-web) için Google, Microsoft ya da OpenID Connect konuşan başka bir servisle (Keycloak, Okta, Auth0...) giriş.

> **Deneysel.** Gerçek bir Google hesabıyla denendi, Microsoft ile henüz denenmedi. Kodu henüz başka kimse incelemedi.

- [Nasıl çalışır?](#nasıl-çalışır)
- [Adım adım: Google](#adım-adım-google)
- [Microsoft ve diğerleri](#microsoft-ve-diğerleri)
- [Kim girdi?](#kim-girdi)
- [Yalnızca tanıdıklarını içeri almak](#yalnızca-tanıdıklarını-içeri-almak)
- [Hata olursa](#hata-olursa)
- [Yayına alırken](#yayına-alırken)
- [Başvuru](#başvuru)

## Nasıl çalışır?

```
tarayıcı ── /auth/google ──> siten ──> Google'ın giriş sayfası
tarayıcı <── bir kodla /auth/google/callback adresine döner ── Google
siten ── kod + gizli anahtar ──> Google ── imzalı kimlik ──> siten
```

Parolayı siten hiç görmez. Google, giren kişinin kim olduğunu imzalı olarak söyler, bu paket de imzayı ve içindekileri denetler.

## Adım adım: Google

### 1. Siteni Google'a tanıt

[Google Cloud Console](https://console.cloud.google.com/auth/clients)'da **Web application** türünde bir OAuth istemcisi aç. **Authorized redirect URIs** bölümüne tarayıcının döneceği adresi ekle:

```
http://localhost:3000/auth/google/callback
```

Programındaki adresle harfi harfine aynı olmalı. Sana bir istemci kimliği (client ID) ve bir gizli anahtar (client secret) verir. Uygulama deneme aşamasındayken girebilecek hesapları **Audience → Test users** bölümüne ekle.

### 2. Paketleri ekle

```sh
iyi init main    # yalnızca yeni ve boş bir klasörde
iyi get github.com/sdogruyol/iyi-web --as web
iyi get github.com/cangnss/iyi-oidc --as oidc
```

### 3. İki yol yaz

Biri tarayıcıyı Google'a gönderir, öbürü dönüşü karşılar. Bu, tek başına çalışan bir site, `main.iyi`:

```iyi
module main

import web/iyi_web/dsl::*
import web/iyi_web/session::{SessionHandler, session}
import oidc/client::{Identity, OidcClient, OidcError}
import oidc/iyi_web::{send_to_sign_in, signed_in}

def setting(name : String) : String
  Program.env(name) || raise "#{name} ayarlanmamış"
end

SITE   = setting("SITE_URL") # https://example.com ya da http://localhost:3000
GOOGLE = OidcClient.google(setting("GOOGLE_ID"), setting("GOOGLE_SECRET"), "#{SITE}/auth/google/callback")

use SessionHandler.new(setting("SESSION_SECRET"), secure: SITE.starts_with?("https://"))

get "/" do |env|
  session(env)["user"]? ? "Giriş yapıldı" : env.html("<a href=\"/auth/google\">Google ile giriş</a>")
end

get "/auth/google" do |env|
  failed = send_to_sign_in(env, GOOGLE)
  failed.is_a?(OidcError) ? env.halt(503, "Google'a ulaşılamıyor") : nil
end

get "/auth/google/callback" do |env|
  who = signed_in(env, GOOGLE)
  case who
  in Identity
    session(env)["user"] = "#{who.issuer} #{who.subject}"
    env.redirect("/", 303)
  in OidcError
    puts who.message
    env.halt(401, "Giriş yapılamadı")
  in Cancelled
    env.halt(503)
  end
end

post "/cikis" do |env|
  session(env).clear
  env.redirect("/", 303)
end

run
```

### 4. Çalıştır

```sh
SITE_URL=http://localhost:3000 SESSION_SECRET=$(openssl rand -hex 32) \
GOOGLE_ID=... GOOGLE_SECRET=... iyi run main.iyi
```

Tarayıcıda http://localhost:3000 adresini aç, http://127.0.0.1:3000 adresini değil: tarayıcı ikisinin çerezlerini ayrı tutar.

Gizli anahtarı koda ve git'e koyma, yukarıdaki gibi ortam değişkeninden oku.

## Microsoft ve diğerleri

İkinci servis, ikinci bir istemci ve ilki gibi iki yol daha demektir:

```iyi
MICROSOFT = OidcClient.microsoft(setting("MICROSOFT_ID"), setting("MICROSOFT_SECRET"), "#{SITE}/auth/microsoft/callback", tenant: "firma.com")
```

Microsoft'ta, [Entra yönetim merkezinde](https://entra.microsoft.com) bir uygulama kaydı (app registration) aç, dönüş adresini **Web** türünde ekle ve bir gizli anahtar oluştur. İstemci kimliği **Application (client) ID** değeridir. Gizli anahtar olarak **Value** sütununu al, ID sütununu değil.

| `tenant` | Kim girebilir? |
|---|---|
| `"firma.com"` ya da kiracının kimliği | Yalnızca o şirket. Mümkünse bunu seç |
| `"organizations"` | İş ya da okul hesabı olan herkes |
| `"consumers"` | Kişisel hesabı olan herkes |
| `"common"` | Herkes |

Başka bir servis, issuer adresiyle yazılır. Sonuna `/.well-known/openid-configuration` eklenince açılan adres odur:

```iyi
KEYCLOAK = OidcClient.new("https://keycloak.example/realms/main", setting("KEYCLOAK_ID"), setting("KEYCLOAK_SECRET"), "#{SITE}/auth/keycloak/callback")
```

Geri kalan adresleri ve imza anahtarlarını paket servisin kendisinden öğrenir.

## Kim girdi?

`signed_in` bir `Identity` verir:

| | |
|---|---|
| `issuer`, `subject` | İkisi birlikte kullanıcıdır. Başka ne değişirse değişsin aynı kalır |
| `email`, `email_verified` | Adres ve servisin bu adrese kefil olup olmadığı |
| `name`, `picture` | Servis söylerse |
| `claims` | Söylediği her şey: `who.claims["locale"]?` |

**Veritabanında `issuer` ve `subject` sakla**, kullanıcıyı bu ikisiyle bul. E-posta adresi değişebilir ya da başkasına verilebilir.

Bazı servisler kimliğe yalnızca `subject` yazar. Geri kalanını ayrıca sor:

```iyi
more = KEYCLOAK.userinfo(who) # Hash(String, Any) | OidcError | Cancelled
```

## Yalnızca tanıdıklarını içeri almak

Giriş, kişinin kim olduğunu söyler, içeri girebileceğini değil. Google hesabı herkeste var.

- **Tek şirket:** `OidcClient.google(id, secret, callback, domain: "firma.com")` yalnızca o Google Workspace'in hesaplarını alır. Microsoft'ta aynı işi `tenant: "firma.com"` yapar.
- **Senin eklediğin kişiler:** ilk girişte, *yalnızca* `who.email_verified` doğruysa, kendi kullanıcıların arasında `who.email` adresini ara ve bulduğun kayda `issuer` ile `subject` değerlerini yaz. Sonraki girişlerde bu ikisiyle bul.

**Doğrulanmamış adresle asla eşleştirme.** Herkes kendi Microsoft kiracısını açıp içine senin adresini yazabilir. Microsoft adrese kefil olmaz, bu yüzden orada `email_verified` hep yanlıştır. Google, `@gmail.com` adreslerine ve `hd` bilgisindeki alan adına tam kefildir; başka bir adres için yalnızca bir zamanlar kullanıcının olduğunu söyler.

**Zaten giriş yapmış bir hesaba Google bağlayacaksan**, `send_to_sign_in` öncesinde POST ile gönderilen ve CSRF anahtarı taşıyan bir form kullan. Düz bir bağlantıya başka bir siteden de gidilebilir, böylece biri kendi Google hesabını senin kullanıcına bağlayabilir.

## Hata olursa

Hata bir değerdir: `OidcError`. Kayıtların için bir `message` (sayfada gösterme, bazı sözcükleri herhangi birinden gelebilir), bir `kind` ve servis verdiyse onun kendi `code` değeri ("access_denied") vardır:

| `kind` | Ne oldu? | Ne yapmalı? |
|---|---|---|
| `Refused` | Kullanıcı vazgeçti ya da `domain` dışından | Giriş sayfasına dön |
| `Mismatch` | Çok geç kaldı, ikinci kez kullanıldı ya da başka tarayıcıda başladı | Baştan başlat |
| `Provider` | Servise ulaşılamıyor ya da kodu kabul etmedi | Sonra dene, mesaja bak |
| `Token` | Kullanıcı hakkında söylediği geçerli değil | Mesaja bak, çoğu zaman saattir |
| `Setup` | issuer ya da servisin kendi ayarları yanlış | Ayarı düzelt |

En sık görülenler:

| | |
|---|---|
| Google'da `redirect_uri_mismatch` | Dönüş adresi listede yok ya da farklı: `http`/`https`, kapı numarası, sondaki `/`. Değişiklik birkaç dakika sürer |
| Google'da `access_denied` | Uygulama deneme aşamasında, hesap test kullanıcıları arasında değil |
| `invalid_client` | Kimlik ya da gizli anahtar yanlış, ya da ikisi farklı istemcilerin |
| "no sign-in was begun in this browser" | Çerez geri gelmedi: farklı ad (`localhost` ile `127.0.0.1`), HTTPS olmadan `secure: true`, `same_site: "Strict"` ya da değişmiş `SESSION_SECRET` |
| "is the clock right?" | Sunucunun saati bir dakikadan fazla yanlış |

## Yayına alırken

- HTTPS kullan ve `SITE_URL=https://...` ver. Dönüş adresi https:// olmak zorunda, http:// yalnızca localhost için kabul edilir.
- `SESSION_SECRET` hep aynı kalsın. Değişirse herkesin oturumu kapanır.
- Yeni dönüş adresini servise de ekle. Google'da uygulamayı **Audience** sayfasından yayınla, yoksa yalnızca test kullanıcıları girebilir.
- Canlı site için kendi bilgisayarındakinden ayrı bir istemci aç.
- Araya proxy koymak bir şeyi değiştirmez: dönüş adresi istekten çıkarılmaz, senin yazdığındır.

## Başvuru

```iyi
OidcClient.google(client_id, secret, redirect_uri, domain: nil, prompt: nil)
OidcClient.microsoft(client_id, secret, redirect_uri, tenant, prompt: nil)
OidcClient.new(issuer, client_id, secret, redirect_uri, scope: "openid email profile", domain: nil, prompt: nil, timeout_ms: 10000, keep_s: 3600)

send_to_sign_in(env, client) # Nil | OidcError | Cancelled
signed_in(env, client)       # Identity | OidcError | Cancelled
client.userinfo(who)         # Hash(String, Any) | OidcError | Cancelled
```

- `prompt: "select_account"` her seferinde hesap seçtirir.
- İstemciyi program açılırken bir kez oluştur. Bütün çekirdekler aynı anda kullanabilir, servisin anahtarlarını bir saat hatırlar.
- `signed_in` sonrasında oturumun kimliği yenilenir, içindekiler kalır.
- Her tarayıcıda aynı anda bir giriş bekler: iki sekmeden son açılan geçer.

### iyi-web olmadan

`client.iyi` hiçbir web framework'ü bilmez:

```iyi
ticket = client.start! # tarayıcıyı ticket.url adresine gönder
who = client.finish(ticket, "code=...&state=...")!
```

Bileti yalnızca o tarayıcının taşıdığı ve kimsenin okuyamadığı bir yerde sakla, `finish` çağırmadan önce sil: bir kez geçerlidir.

### Neler denetleniyor?

- `state`, `nonce` ve PKCE (S256): her girişte yeni, bir kez ve on dakika geçerli
- Servisin yayınladığı anahtarlarla imza: RS, PS ve ES, 256'dan 512'ye. `none`, ortak anahtar ve 2048 bitten kısa RSA hiç kabul edilmez
- `iss`, `aud`, `azp`, `exp`, `iat`, `nbf`: saat farkı için bir dakika pay var
- Söylüyorsa, cevabın hangi servisten geldiği (RFC 9207)

### Yok

- GitHub gibi yalnızca OAuth 2.0 kullanan servisler: imzalı kimlik vermezler
- Yenileme anahtarları, serviste de çıkış yapma, şifreli kimlikler, gizli anahtarı olmayan istemciler (mobil uygulamalar)

## Testler

```sh
iyi test test/
cd interop && npm install && node check.mjs
```

İlkinde, denetlenen her konuda yalan söyleyen sahte bir servis var. İkincisi OpenID sertifikalı [oidc-provider](https://github.com/panva/node-oidc-provider) sunucusuna dokuz imza türüyle giriş yapar.

iyi 0.22 ve iyi-web 0.7 ya da yenisi gerekir. Apache-2.0.

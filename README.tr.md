# iyi-oidc

*[English](README.md)*

[iyi](https://iyi.dev) ve [iyi-web](https://github.com/sdogruyol/iyi-web) için Google, Microsoft ya da OpenID Connect konuşan başka bir servisle (Keycloak, Okta, Auth0...) giriş.

> **Deneysel.** Gerçek bir Google hesabıyla denendi, Microsoft ile henüz denenmedi. Kodu henüz başka kimse incelemedi.

- [Nasıl çalışır?](#nasıl-çalışır)
- [Adım adım: Google](#adım-adım-google)
- [Microsoft ve diğerleri](#microsoft-ve-diğerleri)
- [Kim girdi?](#kim-girdi)
- [Yalnızca tanıdıklarını içeri almak](#yalnızca-tanıdıklarını-içeri-almak)
- [Çıkış](#çıkış)
- [Servisin API'sini kullanmak](#servisin-apisini-kullanmak)
- [Hata olursa](#hata-olursa)
- [Yayına alırken](#yayına-alırken)
- [Başvuru](#başvuru)
- [Diğer paketlerle karşılaştırma](#diğer-paketlerle-karşılaştırma)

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
- **Google'da birden fazla şirket:** `domain: ["firma.com", "firma.de"]`. Google'ın sayfası bu durumda her şirketin hesabını gösterir, listede olmayanı bu paket geri çevirir.
- **Senin eklediğin kişiler:** ilk girişte, *yalnızca* `who.email_verified` doğruysa, kendi kullanıcıların arasında `who.email` adresini ara ve bulduğun kayda `issuer` ile `subject` değerlerini yaz. Sonraki girişlerde bu ikisiyle bul.

**Doğrulanmamış adresle asla eşleştirme.** Herkes kendi Microsoft kiracısını açıp içine senin adresini yazabilir. Microsoft adrese kefil olmaz, bu yüzden orada `email_verified` hep yanlıştır. Google, `@gmail.com` adreslerine ve `hd` bilgisindeki alan adına tam kefildir; başka bir adres için yalnızca bir zamanlar kullanıcının olduğunu söyler.

**Zaten giriş yapmış bir hesaba Google bağlayacaksan**, `send_to_sign_in` öncesinde POST ile gönderilen ve CSRF anahtarı taşıyan bir form kullan. Düz bir bağlantıya başka bir siteden de gidilebilir, böylece biri kendi Google hesabını senin kullanıcına bağlayabilir.

## Çıkış

`session(env).clear` yalnızca senin sitenden çıkarır. Tarayıcı serviste hâlâ giriş yapmış durumdadır. Ortak kullanılan bir bilgisayarda "Giriş" düğmesine basan sonraki kişi, öncekinin hesabıyla girebilir. İkisinden birden çıkarmak için:

```iyi
import oidc/iyi_web::{send_to_sign_in, send_to_sign_out, signed_in}

post "/cikis" do |env|
  failed = send_to_sign_out(env, KEYCLOAK, "#{SITE}/")
  # Servise ulaşılamadı, ama senin sitenden çıkıldı.
  failed.is_a?(OidcError) ? env.redirect("/", 303) : nil
end
```

- Üçüncü değer, tarayıcının çıkıştan sonra döneceği adrestir. Giriş dönüş adresiyle aynı sitede olmalı ve servis onu tanımalı. Keycloak'ta bu alanın adı **Valid post logout redirect URIs**; Microsoft'ta bir redirect URI olarak daha eklenir.
- Ne olursa olsun oturum boşaltılır. Yanıt vermeyen servis yalnızca birkaç saniye beklenir.
- Çıkışı buradaki gibi POST ile gönderilen bir form yap. Düz bir bağlantıya başka bir siteden de gidilebilir, bu da kullanıcılarını istemeden çıkarır.
- **Google'da böyle bir çıkış yok.** Tarayıcı doğrudan üçüncü değerdeki adrese gider, Google hesabı açık kalır. Ortak bilgisayarlarda istemciye `prompt: "select_account"` ekle ki kimse hesap seçmeden giremesin.
- Okta gibi bazı servisler, kullanıcının girerken aldığı kimliği de görmek ister. Bazıları da onu görünce daha az soru sorar. Girişte `who.id_token` değerini sakla ve dördüncü değer olarak ver: `send_to_sign_out(env, OKTA, "#{SITE}/", session(env)["id_token"]?)`. Boyuna dikkat et: iyi-web'in oturum çerezi 4 KB alır, aşılırsa hata verir. İçinde çok grup yazan bir kimlik bundan uzun olabilir, o zaman veritabanında sakla. Tarayıcı bu kimliği adresin içinde taşır, yani geçmişte ve servisin kayıtlarında, içindeki ad ve e-posta ile birlikte görünebilir: servis istemiyorsa verme. Başka bir servisin kimliği hiçbir zaman gönderilmez.

## Servisin API'sini kullanmak

Giriş için bunların hiçbiri gerekmez. Kullanıcı sitede değilken onun adına serviste bir iş yapmak içindir, örneğin takvimine yazmak. Bunun için verilen erişim anahtarı yaklaşık bir saatte biter. `offline: true` ile bir de **yenileme anahtarı** (refresh token) gelir, yenileri onunla alınır.

Bunun için ayrı bir istemci ve kendine ait iki yol kullan, kullanıcıyı "Takvimimi bağla" düğmesine basınca oraya gönder. Servisin izin sayfası her seferinde açılır, bunu her girişte görmek kimsenin hoşuna gitmez.

```iyi
import oidc/client::{Identity, OidcClient, OidcError, OidcKind, Tokens}
import oidc/storage::{Vault}

CALENDAR = OidcClient.google(setting("GOOGLE_ID"), setting("GOOGLE_SECRET"), "#{SITE}/calendar/callback",
  scope: "openid https://www.googleapis.com/auth/calendar.events", offline: true)
VAULT = Vault.new(setting("VAULT_SECRET")) # openssl rand -hex 32

# `signed_in(env, CALENDAR)` sonrasında: veritabanına yazılacak olan.
def seal(who : Identity) : String?
  token = who.tokens.refresh_token
  token.nil? ? nil : VAULT.seal(token, "#{who.issuer} #{who.subject}")
end

# Takvim her kullanılacağında.
def access_token(issuer : String, subject : String) : String?
  sealed = load_token(issuer, subject)
  return nil if sealed.nil?
  token = VAULT.open(sealed, "#{issuer} #{subject}")
  return nil if token.nil?
  tokens = CALENDAR.refresh(token, issuer, subject)
  case tokens
  in Tokens
    fresh = tokens.refresh_token || token
    # Her şeyden önce: eskisi artık geçersiz olabilir.
    replace_token(issuer, subject, sealed, VAULT.seal(fresh, "#{issuer} #{subject}")) if fresh != token
    tokens.access_token
  in OidcError
    # Yalnızca bu, anahtarın bittiğini söyler: kullanıcı yeniden bağlasın.
    forget_token(issuer, subject, sealed) if tokens.kind == OidcKind::Refused
    nil
  in Cancelled
    nil
  end
end
```

`load_token`, `replace_token` ve `forget_token` senin yazacağın işlevler. Son ikisi satırı yalnızca hâlâ eski değeri taşıyorsa değiştirsin (`update ... where token = :sealed`). Yoksa yavaş kalan bir istek yeni anahtarın üstüne eskisini yazabilir ya da kullanıcının az önce kestiği bağlantıyı geri getirebilir.

Neler ters gidebilir, ne yapılıyor?

| | |
|---|---|
| İki istek aynı anda yeniler, servis ikincisini hırsız sanır | Bu programdan tek istek çıkar, bir dakika içinde gelen diğerleri onun cevabını alır. **Birden fazla program ya da sunucu varsa bunu bilemez:** orada veritabanında kilit kullan |
| Servise kısa süre ulaşılamaz | `Refused` değil `Provider` gelir: anahtarı sakla, sonra dene |
| Servis ya da kullanıcı izni geri alır | `Refused` gelir: anahtarı sil |
| Veritabanı çalınır | `Vault` AES-256-GCM ile şifreler. Gizli anahtarını veritabanına ve yedeklerine koyma |
| Şifreli anahtar başka kullanıcının satırına kopyalanır | Orada açılmaz |
| `VAULT_SECRET` değişir | `Vault.new(yeni, [eski])` eskileri de açar |
| Cevap başka bir kullanıcı ya da servis hakkındadır | Kabul edilmez |
| Kullanıcı istenenden azına izin verir | `who.tokens.allows?("https://www.googleapis.com/auth/calendar.events")` yanlış olur |
| Servis cevap verdikten sonra bağlantı kopar | Bunun çaresi yok: her anahtarı bir kez kabul eden bir serviste kullanıcı yeniden bağlamalı |

- **Bağlantıyı kesmek:** `CALENDAR.revoke(token)` çağır ve satırı sil. Serviste bu özellik yoksa (Microsoft) yanlış döner, o zaman izni yalnızca kullanıcı kendi hesabından kaldırabilir.
- Yenileme anahtarını oturuma, sayfaya ya da kayıtlara asla koyma.
- `refresh` her seferinde servise sorar. Erişim anahtarını sık kullanıyorsan, `tokens.expires_soon?` yanlış olduğu sürece bellekte tut.
- Google'da ilgili API'yi konsoldan açman gerekir. Uygulama deneme aşamasındayken yenileme anahtarları bir haftada biter.

## Hata olursa

Hata bir değerdir: `OidcError`. Kayıtların için bir `message` (sayfada gösterme, bazı sözcükleri herhangi birinden gelebilir), bir `kind` ve servis verdiyse onun kendi `code` değeri ("access_denied") vardır:

| `kind` | Ne oldu? | Ne yapmalı? |
|---|---|---|
| `Refused` | Kullanıcı vazgeçti ya da `domain` dışından; `refresh` için: anahtar bitmiş | Giriş sayfasına dön |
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
OidcClient.google(client_id, secret, redirect_uri, domain: nil, prompt: nil, scope: "openid email profile", offline: false)
OidcClient.microsoft(client_id, secret, redirect_uri, tenant, prompt: nil, scope: "openid email profile", offline: false)
OidcClient.new(issuer, client_id, secret, redirect_uri, scope: "openid email profile", domain: nil, prompt: nil, timeout_ms: 10000, keep_s: 3600, offline: false)

send_to_sign_in(env, client) # Nil | OidcError | Cancelled
signed_in(env, client)       # Identity | OidcError | Cancelled
send_to_sign_out(env, client, back_to, id_token = nil) # Nil | OidcError | Cancelled
client.userinfo(who)         # Hash(String, Any) | OidcError | Cancelled
client.sign_out_url(back_to, id_token = nil) # String, yoksa nil | OidcError | Cancelled
client.refresh(refresh_token, issuer, subject) # Tokens | OidcError | Cancelled
client.revoke(refresh_token)                   # Bool | OidcError | Cancelled
who.tokens                   # access_token, refresh_token, expires_at, scope, expires_soon?(seconds = 60), allows?(scope)
Vault.new(secret, old_secrets = []) # seal(text, owner) : String, open(sealed, owner) : String?
```

- `domain` tek bir alan adı ya da alan adlarından oluşan bir dizidir.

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
- Şifreli kimlikler, gizli anahtarı olmayan istemciler (mobil uygulamalar)
- Kullanıcı serviste çıkınca servisin siteye haber vermesi (back-channel logout)

## Diğer paketlerle karşılaştırma

Hangisi neyi kendisi yapıyor, neyi sana bırakıyor? Aralık 2026'da kaynak kodlarından okundu, yan yana ölçüm yapılmadı.

| | iyi-oidc 0.3 | [openid-client](https://github.com/panva/openid-client) 6.9 (Node) | [go-oidc](https://github.com/coreos/go-oidc) 3 (Go) | [Authlib](https://github.com/authlib/authlib) 1.10 (Python) | [omniauth_openid_connect](https://github.com/omniauth/omniauth_openid_connect) 0.9 (Ruby) |
|---|---|---|---|---|---|
| `state` ve `nonce` | Üretir ve denetler | Sen üretirsin, o denetler | Sen üretir ve denetlersin | Üretir ve denetler | Üretir ve denetler |
| PKCE | Her zaman | Sen eklersin | `x/oauth2` ile sen eklersin | Ayarla | Ayarla |
| Kimliğin imzası | Her zaman denetlenir | Ayarla¹ | Denetlenir | Denetlenir | Denetlenir |
| Serviste çıkış | Var | Var | Sen yazarsın | Var | Var |
| Yenileme anahtarı | Var | Var | `x/oauth2` ile | Var | Anahtarı sana verir |
| PAR, DPoP, CIBA | Yok | Var | Yok | Yok | Yok |
| OpenID Foundation sertifikası | Yok | Var | – | – | – |

¹ OpenID Connect, kimlik doğrudan servisten HTTPS ile alındığında buna izin verir; burada da öyle alınır.

"–": kesin olarak araştırılmadı.

Diğerlerinin arkasında yılların kullanımı var, bunun yok. Sunduğu şey şu: giriş için iki yol yazmak yeter ve güvenlik için karar vermen gerekmez. Açılacak bir ayar yok, dolayısıyla unutulacak bir ayar da yok.

## Testler

```sh
iyi test test/
cd interop && npm install && node check.mjs
```

İlkinde, denetlenen her konuda yalan söyleyen sahte bir servis var. İkincisi OpenID sertifikalı [oidc-provider](https://github.com/panva/node-oidc-provider) sunucusuna dokuz imza türüyle giriş yapar oradan çıkar ve her anahtarı yalnızca bir kez kabul eden bir sunucuda yenileme yapar.

iyi 0.22 ve iyi-web 0.7 ya da yenisi gerekir. Apache-2.0.

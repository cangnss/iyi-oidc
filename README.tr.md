# iyi-oidc

*[English](README.md)*

[iyi](https://iyi.dev) ve [iyi-web](https://github.com/sdogruyol/iyi-web) için Google, Microsoft ya da OpenID Connect konuşan başka bir servisle (Keycloak, Okta, Auth0...) giriş.

> **Deneysel.** Gerçek bir Google hesabıyla denendi, Microsoft ile henüz denenmedi. Kodu henüz başka kimse incelemedi.

```sh
iyi get github.com/cangnss/iyi-oidc --as oidc
```

## Nasıl çalışır?

```
tarayıcı ──/auth/google──> siten ──> Google'ın giriş sayfası
tarayıcı <──kod── Google
siten ──kod + gizli anahtar──> Google ──imzalı kimlik──> siten: imzayı doğrula, oturumu aç
```

Kullanıcının parolasını siten hiç görmez.

## Kullanım

İki yol yeter: biri Google'a gönderir, biri dönüşü karşılar. Kodun tamamı [İngilizce sayfada](README.md#with-iyi-web), çalışan bir site `examples/site.iyi` dosyasında.

```iyi
send_to_sign_in(env, GOOGLE)     # Nil | OidcError | Cancelled
signed_in(env, GOOGLE)           # Identity | OidcError | Cancelled
```

```iyi
OidcClient.google(id, secret, callback, domain: "firma.com")       # yalnızca o şirketin hesapları
OidcClient.microsoft(id, secret, callback, tenant: "firma.com")    # yalnızca o şirket
OidcClient.new("https://keycloak.example/realms/main", id, secret, callback)
```

## Dikkat

- Kullanıcıyı `issuer` ve `subject` ikilisiyle sakla. E-posta adresi el değiştirebilir.
- `email_verified` doğru değilse hesapları e-posta ile eşleştirme. Herkes kendi Microsoft kiracısını açıp içine senin adresini yazabilir; Microsoft'ta bu değer hep yanlıştır.
- Oturum çerezi `same_site: "Lax"` olmalı (varsayılan budur).

## Yok

GitHub gibi yalnızca OAuth 2.0 kullanan servisler, yenileme anahtarları, serviste de çıkış yapma, mobil uygulamalar.

## Testler

```sh
iyi test test/
cd interop && npm install && node check.mjs    # OpenID sertifikalı bir sunucuyla, dokuz imza türüyle
```

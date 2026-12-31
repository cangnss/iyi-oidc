# iyi-oidc

*[Türkçe](README.tr.md)*

Sign in with Google, Microsoft, or any other provider that speaks OpenID Connect (Keycloak, Okta, Auth0...), for [iyi](https://iyi.dev) and [iyi-web](https://github.com/sdogruyol/iyi-web).

> **Experimental.** Tried with a real Google account; not yet with a Microsoft one. Not yet reviewed by anyone else.

- [How it works](#how-it-works)
- [Step by step: Google](#step-by-step-google)
- [Microsoft and others](#microsoft-and-others)
- [Who signed in](#who-signed-in)
- [Letting in only those you know](#letting-in-only-those-you-know)
- [Signing out](#signing-out)
- [Using the provider's API](#using-the-providers-api)
- [When it fails](#when-it-fails)
- [Going live](#going-live)
- [Reference](#reference)
- [Next to others](#next-to-others)

## How it works

```
browser ── /auth/google ──> your site ──> Google's sign-in page
browser <── back to /auth/google/callback with a code ── Google
your site ── code + secret ──> Google ── signed id_token ──> your site
```

Your site never sees the password. It gets a short statement of who the user is, signed by the provider, and this package checks it.

## Step by step: Google

### 1. Tell Google about your site

In the [Google Cloud Console](https://console.cloud.google.com/auth/clients), create an OAuth client of the type **Web application**. Under **Authorized redirect URIs** add the address the browser comes back to:

```
http://localhost:3000/auth/google/callback
```

It has to be the same to the letter as the one in your program. You get a client ID and a client secret. While the app is in testing, add the accounts that may sign in under **Audience → Test users**.

### 2. Add the packages

```sh
iyi init main    # only in a new, empty folder
iyi get github.com/sdogruyol/iyi-web --as web
iyi get github.com/cangnss/iyi-oidc --as oidc
```

### 3. Write two routes

One sends the browser to Google, the other takes what it comes back with. This is a whole site, `main.iyi`:

```iyi
module main

import web/iyi_web/dsl::*
import web/iyi_web/session::{SessionHandler, session}
import oidc/client::{Identity, OidcClient, OidcError}
import oidc/iyi_web::{send_to_sign_in, signed_in}

def setting(name : String) : String
  Program.env(name) || raise "#{name} is not set"
end

SITE   = setting("SITE_URL") # https://example.com, or http://localhost:3000
GOOGLE = OidcClient.google(setting("GOOGLE_ID"), setting("GOOGLE_SECRET"), "#{SITE}/auth/google/callback")

use SessionHandler.new(setting("SESSION_SECRET"), secure: SITE.starts_with?("https://"))

get "/" do |env|
  session(env)["user"]? ? "Signed in" : env.html("<a href=\"/auth/google\">Sign in with Google</a>")
end

get "/auth/google" do |env|
  failed = send_to_sign_in(env, GOOGLE)
  failed.is_a?(OidcError) ? env.halt(503, "Google cannot be reached") : nil
end

get "/auth/google/callback" do |env|
  who = signed_in(env, GOOGLE)
  case who
  in Identity
    session(env)["user"] = "#{who.issuer} #{who.subject}"
    env.redirect("/", 303)
  in OidcError
    puts who.message
    env.halt(401, "Not signed in")
  in Cancelled
    env.halt(503)
  end
end

post "/sign-out" do |env|
  session(env).clear
  env.redirect("/", 303)
end

run
```

### 4. Run it

```sh
SITE_URL=http://localhost:3000 SESSION_SECRET=$(openssl rand -hex 32) \
GOOGLE_ID=... GOOGLE_SECRET=... iyi run main.iyi
```

Open http://localhost:3000, and not http://127.0.0.1:3000: the browser keeps their cookies apart.

Keep the secret out of git and out of the program: read it from the environment, as above.

## Microsoft and others

A second provider is a second client and two more routes like the first:

```iyi
MICROSOFT = OidcClient.microsoft(setting("MICROSOFT_ID"), setting("MICROSOFT_SECRET"), "#{SITE}/auth/microsoft/callback", tenant: "company.com")
```

At Microsoft, in the [Entra admin center](https://entra.microsoft.com), create an app registration, add the callback as a redirect URI of the type **Web**, and make a client secret. The client ID is the **Application (client) ID**, and the secret is its **Value**, not its ID.

| `tenant` | Who may sign in |
|---|---|
| `"company.com"`, or the tenant's id | Only that company. Take this one if you can |
| `"organizations"` | Everybody with a work or school account |
| `"consumers"` | Everybody with a personal account |
| `"common"` | Everybody |

Any other provider is named by its issuer, the address that `/.well-known/openid-configuration` comes after:

```iyi
KEYCLOAK = OidcClient.new("https://keycloak.example/realms/main", setting("KEYCLOAK_ID"), setting("KEYCLOAK_SECRET"), "#{SITE}/auth/keycloak/callback")
```

Where everything else is, and with which keys it signs, the package asks the provider itself.

## Who signed in

`signed_in` answers an `Identity`:

| | |
|---|---|
| `issuer`, `subject` | Together, the user. The same for ever, whatever else changes |
| `email`, `email_verified` | The address, and whether the provider vouches for it |
| `name`, `picture` | If the provider tells |
| `claims` | Everything it said: `who.claims["locale"]?` |

**Keep `issuer` and `subject` in your database** and find the user by the two. An address can change, or be given to somebody else.

Some providers put only `subject` in the token. Ask for the rest:

```iyi
more = KEYCLOAK.userinfo(who) # Hash(String, Any) | OidcError | Cancelled
```

## Letting in only those you know

Signing in says who somebody is, not that they may come in: everybody has a Google account.

- **One company:** `OidcClient.google(id, secret, callback, domain: "company.com")` takes only the accounts of that Google Workspace, and `tenant: "company.com"` does the same at Microsoft.
- **Several companies at Google:** `domain: ["company.com", "company.de"]`. Google's page then offers the accounts of any company, and this package turns away those that are not on the list.
- **People you have added:** at the first sign-in, look for a user of yours with `who.email`, *only if* `who.email_verified` is true, and store `issuer` and `subject` with it. From then on find them by those.

**Never match by an address that is not verified.** Anybody can open a Microsoft tenant and write your address into it. Microsoft does not vouch for addresses, so `email_verified` is always false there. Google vouches fully for `@gmail.com` and for the domain in the claim `hd`; of another address it says that it was the user's once.

**Adding Google to an account that is signed in already** needs a form with your CSRF token, sent by POST, before `send_to_sign_in`. A plain link can be followed from any other site, and would let somebody tie their own Google account to your user's.

## Signing out

`session(env).clear` signs out of your site only. The browser is still signed in at the provider, so on a shared computer the next one who presses "Sign in" may come in as the last one. This signs out of both:

```iyi
import oidc/iyi_web::{send_to_sign_in, send_to_sign_out, signed_in}

post "/sign-out" do |env|
  failed = send_to_sign_out(env, KEYCLOAK, "#{SITE}/")
  # Out of your site, though the provider could not be reached.
  failed.is_a?(OidcError) ? env.redirect("/", 303) : nil
end
```

- The third argument is where the browser comes back to. It has to be on the same site as the callback, and the provider has to know it: Keycloak calls it **Valid post logout redirect URIs**; at Microsoft add it as one more redirect URI.
- The session is emptied whatever happens next, and a provider that does not answer is waited for only a few seconds.
- Make it a form that is sent by POST, as here. A plain link could be followed from any other site, and would sign your users out.
- **Google has no such sign-out.** The browser goes straight to the third argument and stays signed in at Google. On shared computers add `prompt: "select_account"` to the client, so that nobody comes in without choosing an account.
- Some providers want to see the token the user came in with, Okta among them; others ask fewer questions with it. Keep `who.id_token` at sign-in and give it as the fourth argument: `send_to_sign_out(env, OKTA, "#{SITE}/", session(env)["id_token"]?)`. Mind the size: iyi-web's session cookie holds 4 KB and fails above that, and a token with many groups in it can be longer. Then keep it in your database. The browser carries the token in the address, so it can show up in its history and in the provider's logs, with the name and address of the user in it: leave it out where the provider does not need it. A token of another provider is never sent along.

## Using the provider's API

Signing in needs none of this. It is for doing something at the provider in the user's name while they are away, such as writing into their calendar. The access token for that ends after about an hour; with `offline: true` a **refresh token** comes too, which gets new ones.

Make it a client of its own, with its own two routes, and send the user there when they press "Connect my calendar": it shows the provider's page of permissions each time, which nobody wants to see at every sign-in.

```iyi
import oidc/client::{Identity, OidcClient, OidcError, OidcKind, Tokens}
import oidc/storage::{Vault}

CALENDAR = OidcClient.google(setting("GOOGLE_ID"), setting("GOOGLE_SECRET"), "#{SITE}/calendar/callback",
  scope: "openid https://www.googleapis.com/auth/calendar.events", offline: true)
VAULT = Vault.new(setting("VAULT_SECRET")) # openssl rand -hex 32

# After `signed_in(env, CALENDAR)`: what goes into the database.
def seal(who : Identity) : String?
  token = who.tokens.refresh_token
  token.nil? ? nil : VAULT.seal(token, "#{who.issuer} #{who.subject}")
end

# Whenever the calendar is to be used.
def access_token(issuer : String, subject : String) : String?
  sealed = load_token(issuer, subject)
  return nil if sealed.nil?
  token = VAULT.open(sealed, "#{issuer} #{subject}")
  return nil if token.nil?
  tokens = CALENDAR.refresh(token, issuer, subject)
  case tokens
  in Tokens
    fresh = tokens.refresh_token || token
    # Before anything else: the old one may be spent.
    replace_token(issuer, subject, sealed, VAULT.seal(fresh, "#{issuer} #{subject}")) if fresh != token
    tokens.access_token
  in OidcError
    # Only this one means that it is gone: ask the user to connect again.
    forget_token(issuer, subject, sealed) if tokens.kind == OidcKind::Refused
    nil
  in Cancelled
    nil
  end
end
```

`load_token`, `replace_token` and `forget_token` are yours. Let the last two change the row only while it still holds the old value (`update ... where token = :sealed`), or a slow request could write an old token over a new one, or bring back one that the user has just disconnected.

What can go wrong, and what is done about it:

| | |
|---|---|
| Two requests refresh at once, and the provider takes the second for a thief | Only one goes out from this program; the others, up to a minute later, get its answer. **Between several programs or servers it cannot know:** take a lock in the database there |
| The provider is away for a moment | `Provider`, not `Refused`: keep the token and try later |
| The provider changes its mind, or the user has withdrawn the permission | `Refused`: forget the token |
| The database is stolen | `Vault` seals with AES-256-GCM. Keep its secret out of the database and its backups |
| A sealed token is copied onto another user's row | It does not open there |
| `VAULT_SECRET` changes | `Vault.new(new, [old])` still opens the old ones |
| The answer is about another user, or from another provider | It is refused |
| The user allowed less than was asked | `who.tokens.allows?("https://www.googleapis.com/auth/calendar.events")` is false |
| The connection breaks after the provider has answered | Nobody can mend that: with a provider that takes each token once, the user has to connect again |

- **Disconnecting:** `CALENDAR.revoke(token)`, and delete the row. It is false where the provider has no such thing (Microsoft); then only the user can do it, in their account there.
- Never put a refresh token into the session, onto a page or into a log.
- `refresh` asks each time: keep the access token in memory while `tokens.expires_soon?` is false if you need it often.
- At Google, the API has to be switched on in the console, and while the app is in testing refresh tokens end after a week.

## When it fails

An error is a value, `OidcError`, with a `message` for your log and not for the page (some of its words may come from anybody), a `kind`, and the provider's own `code` where it gave one ("access_denied"):

| `kind` | What happened | What to do |
|---|---|---|
| `Refused` | The user said no, or is not of the `domain`; from `refresh`, the token is gone | Back to the sign-in page |
| `Mismatch` | Too late, used twice, or begun in another browser | Let them begin again |
| `Provider` | The provider is away, or refused the code | Try again later; see the message |
| `Token` | What it said about the user does not hold | Look at the message: often the clock |
| `Setup` | The issuer or the provider's own settings are wrong | Mend the settings |

What is seen most often:

| | |
|---|---|
| `redirect_uri_mismatch` at Google | The callback is not in the list, or differs: `http`/`https`, the port, a `/` at the end. A change takes a few minutes |
| `access_denied` at Google | The app is in testing and the account is not among the test users |
| `invalid_client` | The ID or the secret is wrong, or they are of two different clients |
| "no sign-in was begun in this browser" | The cookie did not come back: another host name (`localhost` and `127.0.0.1`), `secure: true` without HTTPS, `same_site: "Strict"`, or a new `SESSION_SECRET` |
| "is the clock right?" | The server's clock is more than a minute off |

## Going live

- HTTPS, and `SITE_URL=https://...`. The callback must be https://; http:// is taken only for localhost.
- A `SESSION_SECRET` that stays: a new one signs everybody out.
- Add the new callback at the provider, and at Google publish the app under **Audience**, or only test users get in.
- Another client for the live site than for your own computer.
- Behind a proxy nothing changes: the callback is the address you wrote, not one worked out from the request.

## Reference

```iyi
OidcClient.google(client_id, secret, redirect_uri, domain: nil, prompt: nil, scope: "openid email profile", offline: false)
OidcClient.microsoft(client_id, secret, redirect_uri, tenant, prompt: nil, scope: "openid email profile", offline: false)
OidcClient.new(issuer, client_id, secret, redirect_uri, scope: "openid email profile", domain: nil, prompt: nil, timeout_ms: 10000, keep_s: 3600, offline: false)

send_to_sign_in(env, client) # Nil | OidcError | Cancelled
signed_in(env, client)       # Identity | OidcError | Cancelled
send_to_sign_out(env, client, back_to, id_token = nil) # Nil | OidcError | Cancelled
client.userinfo(who)         # Hash(String, Any) | OidcError | Cancelled
client.sign_out_url(back_to, id_token = nil) # String, or nil where there is none | OidcError | Cancelled
client.refresh(refresh_token, issuer, subject) # Tokens | OidcError | Cancelled
client.revoke(refresh_token)                   # Bool | OidcError | Cancelled
who.tokens                   # access_token, refresh_token, expires_at, scope, expires_soon?(seconds = 60), allows?(scope)
Vault.new(secret, old_secrets = []) # seal(text, owner) : String, open(sealed, owner) : String?
```

- `domain` is one domain or an array of them.

- `prompt: "select_account"` lets the user choose the account each time.
- Make a client once, when the program starts. All cores may use it at once, and it remembers the provider's keys for an hour.
- After `signed_in` the session has a new id, and what was in it is still there.
- One sign-in waits at a time in each browser: of two tabs, the one opened last goes through.

### Without iyi-web

`client.iyi` knows no web framework:

```iyi
ticket = client.start! # send the browser to ticket.url
who = client.finish(ticket, "code=...&state=...")!
```

Keep the ticket where only that browser has it and nobody can read it, and forget it before `finish`: it is good for one time.

### What is checked

- `state`, `nonce` and PKCE (S256), new for each sign-in, good for one time and ten minutes
- the signature, with the provider's published keys: RS, PS and ES, 256 to 512. Never `none`, never a shared secret, no RSA key under 2048 bits
- `iss`, `aud`, `azp`, `exp`, `iat`, `nbf`, with a minute for clocks that differ
- the provider's name in its answer (RFC 9207), where it gives one

### Not here

- Providers with OAuth 2.0 alone, such as GitHub: they give no id_token
- Encrypted tokens, clients without a secret (mobile apps)
- Being told by the provider that the user has signed out there (back-channel logout)

## Next to others

What each does by itself, and what it leaves to you. Read from their source code in December 2026; nothing was measured side by side.

| | iyi-oidc 0.3 | [openid-client](https://github.com/panva/openid-client) 6.9 (Node) | [go-oidc](https://github.com/coreos/go-oidc) 3 (Go) | [Authlib](https://github.com/authlib/authlib) 1.10 (Python) | [omniauth_openid_connect](https://github.com/omniauth/omniauth_openid_connect) 0.9 (Ruby) |
|---|---|---|---|---|---|
| `state` and `nonce` | Made and checked | You make them, it checks | You make and check them | Made and checked | Made and checked |
| PKCE | Always | You add it | You add it, with `x/oauth2` | A setting | A setting |
| Signature of the id_token | Always checked | A setting¹ | Checked | Checked | Checked |
| Signing out at the provider | Yes | Yes | You build it | Yes | Yes |
| Refresh tokens | Yes | Yes | With `x/oauth2` | Yes | Hands you the token |
| PAR, DPoP, CIBA | No | Yes | No | No | No |
| Certified by the OpenID Foundation | No | Yes | – | – | – |

¹ OpenID Connect allows this where the token comes straight from the provider over HTTPS, as it does here.

"–": not looked up for certain.

The others have years of use behind them, and this one has not. What it offers is that a sign-in needs two routes and no decisions about security: there is nothing to switch on, and nothing to forget.

## Tests

```sh
iyi test test/
cd interop && npm install && node check.mjs
```

The first has a provider that lies in every way there is a check for. The second signs in at [oidc-provider](https://github.com/panva/node-oidc-provider), a certified one, with all nine signatures, signs out there, and refreshes at one that takes each token only once.

Needs iyi 0.22 and iyi-web 0.7 or later. Apache-2.0.

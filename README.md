# iyi-oidc

*[Türkçe](README.tr.md)*

Sign in with Google, Microsoft, or any other provider that speaks OpenID Connect (Keycloak, Okta, Auth0...), for [iyi](https://iyi.dev) and [iyi-web](https://github.com/sdogruyol/iyi-web).

> **Experimental.** Tried with a real Google account; not yet with a Microsoft one. Not yet reviewed by anyone else.

```sh
iyi get github.com/cangnss/iyi-oidc --as oidc
```

## With iyi-web

```iyi
import web/iyi_web/dsl::*
import web/iyi_web/session::{SessionHandler, session}
import oidc/client::{Identity, OidcClient, OidcError}
import oidc/iyi_web::{send_to_sign_in, signed_in}

GOOGLE = OidcClient.google(Program.env("GOOGLE_ID") || "", Program.env("GOOGLE_SECRET") || "", "https://example.com/auth/google/callback")

use SessionHandler.new(Program.env("SESSION_SECRET") || raise("SESSION_SECRET is not set"), secure: true)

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
    env.halt(401, "Not signed in")
  in Cancelled
    env.halt(503)
  end
end
```

`examples/site.iyi` is a whole site. The client is safe to share between cores: make one when the program starts.

## Providers

```iyi
OidcClient.google(id, secret, callback)
OidcClient.google(id, secret, callback, domain: "company.com")        # only that Google Workspace
OidcClient.microsoft(id, secret, callback, tenant: "company.com")     # only that company
OidcClient.microsoft(id, secret, callback, tenant: "common")          # everybody
OidcClient.new("https://keycloak.example/realms/main", id, secret, callback)
```

The callback has to be registered with the provider exactly as written here. It is https://, or http:// on localhost.

## Who is it?

| | |
|---|---|
| `issuer`, `subject` | Together, the user. Keep these two in your database |
| `email`, `email_verified` | The address, and whether the provider vouches for it |
| `name`, `picture` | If the provider tells |
| `claims` | Everything it said |

**Do not match accounts by an address that is not verified.** Anybody can open a Microsoft tenant and write your address into it. Microsoft does not vouch for addresses, so `email_verified` is false there.

`client.userinfo(who)` asks the provider for more, where the token is short of it.

## What is checked

- `state`, `nonce` and PKCE (S256), new for each sign-in, good for one time and ten minutes
- the signature, with the provider's published keys: RS, PS and ES, 256 to 512. Never `none`, never a shared secret, no RSA key under 2048 bits
- `iss`, `aud`, `azp`, `exp`, `iat`, `nbf`, with a minute for clocks that differ
- the provider's name in its answer (RFC 9207), where it gives one
- the session gets a new id after signing in

Errors are values: `OidcError` with a `kind` (`Setup`, `Provider`, `Refused`, `Mismatch`, `Token`), a `message` for your log, and the provider's own `code`.

## Without iyi-web

`client.iyi` knows no web framework. `start` gives a ticket with the `url` to go to; `finish` takes the ticket and the query that came back. Keep the ticket where only that browser has it and nobody can read it, and use it once.

## Not here

- Providers with OAuth 2.0 alone, such as GitHub: they give no id_token
- Refresh tokens, signing out at the provider, encrypted tokens, clients without a secret (mobile apps)

## Tests

```sh
iyi test test/
cd interop && npm install && node check.mjs
```

The first has a provider that lies in every way there is a check for. The second signs in at [oidc-provider](https://github.com/panva/node-oidc-provider), a certified one, with all nine signatures.

Needs iyi 0.22 and iyi-web 0.7 or later. Apache-2.0.

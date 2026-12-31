// Signs in at a real provider: oidc-provider, which the OpenID Foundation has
// certified, in every way that this package can check a signature.
//
//     cd interop && npm install && node check.mjs
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Provider from "oidc-provider";

const APP = "http://localhost:3000", PORT = 4400, issuer = `http://localhost:${PORT}`;
const program = join(mkdtempSync(join(tmpdir(), "oidc-")), "site");
const build = (to, from) => execFileSync("iyi", ["build", "-o", to, from], { cwd: "..", stdio: ["ignore", "ignore", "inherit"] });
build(program, "examples/site.iyi");
build(`${program}-offline`, "interop/offline.iyi");

const jwk = (type, options, more) => ({ ...generateKeyPairSync(type, options).privateKey.export({ format: "jwk" }), use: "sig", ...more });
const keys = [jwk("rsa", { modulusLength: 2048 }, { kid: "rsa" }), jwk("ec", { namedCurve: "P-256" }, { kid: "p256" }), jwk("ec", { namedCurve: "P-384" }, { kid: "p384" }), jwk("ec", { namedCurve: "P-521" }, { kid: "p521" })];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// A browser: cookies for each host, and no redirect followed by itself.
class Browser {
  jars = new Map();
  async go(url, options = {}) {
    const host = new URL(url).host, jar = this.jars.get(host) || new Map();
    this.jars.set(host, jar);
    const got = await fetch(url, { ...options, redirect: "manual", headers: { ...options.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const line of got.headers.getSetCookie()) {
      const [pair] = line.split(";"), at = pair.indexOf("=");
      if (/expires=Thu, 01 Jan 1970|max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: got.status, to: got.headers.get("location") && new URL(got.headers.get("location"), url).href, body: await got.text() };
  }
}

// Whether the provider wants a login before it lets the browser through.
async function asked(browser) {
  let at = await browser.go(`${APP}/sign-in`);
  for (let i = 0; i < 12 && at.to && !at.to.startsWith(APP); i++) at = await browser.go(at.to);
  return !at.to;
}

async function round(alg, method, deny, leave, offline) {
  const provider = new Provider(issuer, {
    clients: [{ client_id: "app:1", client_secret: "s3cret&+ %:x", redirect_uris: [`${APP}/callback`], post_logout_redirect_uris: [`${APP}/`], id_token_signed_response_alg: alg, token_endpoint_auth_method: method, response_types: ["code"], grant_types: ["authorization_code", "refresh_token"] }],
    clientAuthMethods: [method], features: { revocation: { enabled: true } },
    // Each is good for one time, and one that comes back ends the whole grant.
    rotateRefreshToken: true,
    jwks: { keys }, cookies: { keys: ["for the test"] }, conformIdTokenClaims: false,
    enabledJWA: { idTokenSigningAlgValues: ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"] },
    claims: { openid: ["sub"], email: ["email", "email_verified"], profile: ["name"] },
    pkce: { required: () => true },
    findAccount: (_, id) => ({ accountId: id, claims: () => ({ sub: id, email: "ada@example.com", email_verified: true, name: "Ada <Şahin>" }) }),
  });
  const server = createServer(provider.callback()).listen(PORT);
  const site = spawn(offline ? `${program}-offline` : program, [], { env: { ...process.env, ISSUER: issuer, GOOGLE_ID: "app:1", GOOGLE_SECRET: "s3cret&+ %:x" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(APP); break; } catch { await wait(100); } }
    const ada = new Browser();
    let at = await ada.go(`${APP}/sign-in`);
    if (at.status !== 302) throw new Error(`sign-in answered ${at.status}: ${at.body}`);
    // The provider's own pages: who are you, and is it all right?
    for (let i = 0; i < 12 && !at.to?.startsWith(APP); i++) {
      if (at.to) { at = await ada.go(at.to); continue; }
      const form = at.body.match(/action="([^"]+)"/)?.[1], prompt = at.body.match(/name="prompt" value="([^"]+)"/)?.[1];
      if (!form) throw new Error(`lost at the provider: ${at.status} ${at.body.replace(/<style>[^]*<\/style>/, "").replace(/<[^>]+>|\s+/g, " ").slice(0, 500)}`);
      if (deny) { at = await ada.go(`${form}/abort`); continue; }
      at = await ada.go(form, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ prompt, login: "ada", password: "x" }) });
    }
    const back = await ada.go(at.to);
    if (deny) return back.status === 401 ? null : `answered ${back.status}`;
    if (offline) {
      const steps = [["", back.body, "true true false"], ["/refresh", 0, "new"], ["/refresh", 0, "new"], ["/refresh", 0, "new"], ["/revoke", 0, "true Refused invalid_grant"]];
      for (const [path, seen, wanted] of steps) {
        const got = seen || (await ada.go(APP + path)).body;
        if (got !== wanted) return `${path || "sign-in"} said ${got}`;
      }
      return null;
    }
    if (back.status !== 303) return `callback answered ${back.status}: ${back.body}`;
    const home = await ada.go(APP);
    if (!home.body.includes("Signed in: Ada &lt;Şahin&gt;")) return `home says ${home.body}`;
    if (leave) {
      // Still signed in there, or signing out would prove nothing.
      if (await asked(ada)) return "the provider asked for a login too early";
      at = await ada.go(`${APP}/sign-out`, { method: "POST" });
      if (at.status !== 303 || !at.to.startsWith(`${issuer}/session/end?`)) return `sign-out answered ${at.status} ${at.to}`;
      at = await ada.go(at.to);
      // Its own page asks whether it is meant.
      const xsrf = at.body.match(/name="xsrf" value="([^"]+)"/)?.[1];
      if (!xsrf) return `the provider's sign-out answered ${at.status}: ${at.body.slice(0, 300)}`;
      at = await ada.go(`${issuer}/session/end/confirm`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ xsrf, logout: "yes" }) });
      if (at.to !== `${APP}/`) return `the provider sent the browser to ${at.to}`;
      if ((await ada.go(APP)).body.includes("Signed in")) return "still signed in here";
      return (await asked(ada)) ? null : "still signed in at the provider";
    }
    const again = await ada.go(at.to);
    return again.status === 401 ? null : `the same answer twice: ${again.status}`;
  } finally {
    site.kill();
    server.closeAllConnections();
    server.close();
    await wait(100);
  }
}

let bad = 0;
const say = (what, wrong) => { console.log(`${wrong ? "FAIL" : "ok  "} ${what}${wrong ? `: ${wrong}` : ""}`); if (wrong) bad++; };
for (const alg of ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"]) say(alg, await round(alg, "client_secret_basic"));
say("client_secret_post", await round("RS256", "client_secret_post"));
say("the user says no", await round("RS256", "client_secret_basic", true));
say("signing out there too", await round("RS256", "client_secret_basic", false, true));
say("refreshing, five at once, and revoking", await round("RS256", "client_secret_basic", false, false, true));
process.exit(bad ? 1 : 0);

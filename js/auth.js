// Microsoft sign-in (OAuth 2.0 authorization code + PKCE, no client secret). Tokens stay on the phone.
import * as store from './store.js';

const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const SCOPES = 'Files.ReadWrite User.Read offline_access openid profile';

export function redirectUri() {
  const u = new URL(location.href);
  return u.origin + u.pathname.replace(/[^/]*$/, '');
}

function rand(n) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
}
async function challenge(verifier) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...h)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function signIn(clientId, selectAccount) {
  const verifier = rand(48), state = rand(16);
  await store.set('pkce', { verifier, state, created: Date.now() });
  const p = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, response_mode: 'query',
    state, code_challenge: await challenge(verifier), code_challenge_method: 'S256'
  });
  if (selectAccount) p.set('prompt', 'select_account');
  location.assign(`${AUTHORITY}/authorize?${p}`);
}

async function tokenRequest(body) {
  const res = await fetch(`${AUTHORITY}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error_description || json.error || res.statusText); e.code = json.error; throw e; }
  const t = { access: json.access_token, refresh: json.refresh_token, expires: Date.now() + (json.expires_in - 120) * 1000 };
  if (json.id_token) {
    try { const c = JSON.parse(atob(json.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); t.account = c.preferred_username || c.email || c.name; } catch { /* display only */ }
  }
  return t;
}

/** Completes the sign-in when Microsoft redirects back with ?code=…; returns true if handled. */
export async function handleRedirect(clientId) {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return false;
  history.replaceState(null, '', redirectUri() + location.hash);
  if (q.has('error')) throw new Error(q.get('error_description') || q.get('error'));
  const pkce = await store.get('pkce');
  await store.del('pkce');
  if (!pkce || pkce.state !== q.get('state')) throw new Error('Sign-in could not be verified (state). Please try again.');
  const t = await tokenRequest({ client_id: clientId, grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: pkce.verifier, scope: SCOPES });
  const old = await store.get('auth');
  t.account ??= old?.account;
  await store.set('auth', t);
  return true;
}

export class SignInRequired extends Error {}

/** Valid access token; refreshes silently. Throws SignInRequired when Microsoft needs the user again (about once a day for web apps). */
export async function accessToken(clientId) {
  const t = await store.get('auth');
  if (!t) throw new SignInRequired('not signed in');
  if (t.access && t.expires > Date.now()) return t.access;
  if (!t.refresh) throw new SignInRequired('expired');
  try {
    const n = await tokenRequest({ client_id: clientId, grant_type: 'refresh_token', refresh_token: t.refresh, scope: SCOPES });
    n.account ??= t.account;
    n.refresh ??= t.refresh;
    await store.set('auth', n);
    return n.access;
  } catch (e) {
    if (e.code === 'invalid_grant' || e.code === 'interaction_required') throw new SignInRequired(e.message);
    throw e;
  }
}

export async function account() { return (await store.get('auth'))?.account; }
export async function signOut() { await store.del('auth'); }

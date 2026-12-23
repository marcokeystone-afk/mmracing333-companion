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

/**
 * Opens Microsoft's sign-in page. silent = prompt=none: Microsoft answers straight away from its own session cookie
 * (no page shown) or comes back with login_required. The known account is passed as login_hint, so a renewal needs
 * no account picker. The current screen (hash) is restored afterwards.
 */
export async function signIn(clientId, selectAccount, silent = false) {
  const verifier = rand(48), state = rand(16);
  await store.set('pkce', { verifier, state, created: Date.now(), silent, hash: location.hash });
  const p = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, response_mode: 'query',
    state, code_challenge: await challenge(verifier), code_challenge_method: 'S256'
  });
  const hint = selectAccount ? null : await account();
  if (selectAccount) p.set('prompt', 'select_account');
  else if (silent) p.set('prompt', 'none');
  if (hint && hint.includes('@')) p.set('login_hint', hint);
  location.assign(`${AUTHORITY}/authorize?${p}`);
}

async function tokenRequest(body) {
  const res = await fetch(`${AUTHORITY}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error_description || json.error || res.statusText); e.code = json.error; throw e; }
  const t = { access: json.access_token, refresh: json.refresh_token, expires: Date.now() + (json.expires_in - 120) * 1000 };
  // Web apps (SPA) get a refresh token that ends 24 h after the sign-in, however often it is used.
  if (json.refresh_token_expires_in) t.refreshExpires = Date.now() + json.refresh_token_expires_in * 1000;
  if (json.id_token) {
    try { const c = JSON.parse(atob(json.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); t.account = c.preferred_username || c.email || c.name; } catch { /* display only */ }
  }
  return t;
}

/** Completes the sign-in when Microsoft redirects back with ?code=…; returns true if handled. */
export async function handleRedirect(clientId) {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return false;
  const pkce = await store.get('pkce');
  await store.del('pkce');
  history.replaceState(null, '', redirectUri() + (location.hash || pkce?.hash || ''));
  if (q.has('error')) {
    // Silent renewal not possible (Microsoft session ended, MFA or consent needed): the user signs in with one tap.
    if (pkce?.silent) { await store.set('silentFailed', Date.now()); return 'silent-failed'; }
    throw new Error(q.get('error_description') || q.get('error'));
  }
  if (!pkce || pkce.state !== q.get('state')) throw new Error('Sign-in could not be verified (state). Please try again.');
  const t = await tokenRequest({ client_id: clientId, grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: pkce.verifier, scope: SCOPES });
  const old = await store.get('auth');
  t.account ??= old?.account;
  t.refreshExpires ??= Date.now() + 24 * 3600e3;
  await store.set('auth', t);
  await store.del('silentFailed');
  return true;
}

/**
 * True when the sign-in should be renewed now: no usable refresh token, or it ends within the next 3 hours.
 * Renewing early (at a calm moment such as opening the app) avoids the sign-in banner during the day.
 */
export async function renewalDue() {
  const t = await store.get('auth');
  if (!t) return false;
  if (!t.refresh) return true;
  return !!t.refreshExpires && t.refreshExpires - Date.now() < 3 * 3600e3;
}

/**
 * Renews the sign-in without asking (full-page redirect with prompt=none; a hidden iframe does not work on the iPhone
 * because Safari blocks Microsoft's cookies there). Tried at most every 30 minutes, and not again for 6 hours after
 * Microsoft said it needs the user. Returns false when it did not start; true means the page is leaving.
 */
export async function trySilentRenewal(clientId) {
  if (!navigator.onLine || !(await account())) return false;
  const failed = await store.get('silentFailed'), last = await store.get('silentTry');
  if (failed && Date.now() - failed < 6 * 3600e3) return false;
  if (last && Date.now() - last < 30 * 60000) return false;
  await store.set('silentTry', Date.now());
  await signIn(clientId, false, true);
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
    n.refreshExpires = t.refreshExpires ?? n.refreshExpires; // rotated tokens keep the end of the first one
    await store.set('auth', n);
    return n.access;
  } catch (e) {
    if (e.code === 'invalid_grant' || e.code === 'interaction_required') { await store.set('auth', { ...t, access: null, refresh: null }); throw new SignInRequired(e.message); }
    throw e;
  }
}

export async function account() { return (await store.get('auth'))?.account; }
export async function signOut() { await store.del('auth'); }

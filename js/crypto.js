// End-to-end encryption, compatible with MMRacing.Core CompanionCrypto (AES-256-GCM, purpose as AAD).
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlToBytes(s) {
  s = s.trim().replace(/-/g, '+').replace(/_/g, '/');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
export function bytesToB64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
export function bytesToB64url(b) { return bytesToB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

export async function keyId(raw) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  return Array.from(h.slice(0, 4), x => x.toString(16).padStart(2, '0')).join('');
}

async function importKey(raw) {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function seal(plaintext, raw, purpose) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(purpose), tagLength: 128 },
    await importKey(raw), enc.encode(plaintext)));
  return JSON.stringify({ format: 'mmracing333.sealed', v: 1, purpose, kid: await keyId(raw), iv: bytesToB64(iv), data: bytesToB64(data) });
}

export class WrongKeyError extends Error {}

export async function open(sealedText, raw, purpose) {
  let f;
  try { f = JSON.parse(sealedText); } catch { throw new Error('not a sealed file'); }
  if (!f || f.format !== 'mmracing333.sealed' || f.v !== 1) throw new Error('not a sealed file');
  if (f.purpose !== purpose) throw new Error('unexpected file purpose ' + f.purpose);
  if (f.kid !== await keyId(raw)) throw new WrongKeyError('wrong key');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(f.iv), additionalData: enc.encode(purpose), tagLength: 128 },
    await importKey(raw), b64ToBytes(f.data));
  return dec.decode(pt);
}

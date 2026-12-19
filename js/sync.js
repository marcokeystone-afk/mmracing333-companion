// One sync run: upload queued proposals, fetch receipts, download the latest encrypted snapshot.
import * as store from './store.js';
import { accessToken } from './auth.js';
import { Drive } from './graph.js';
import { seal, open, b64urlToBytes } from './crypto.js';

export async function config() { return store.get('config'); }

export async function queueProposal(kind, payload, summary, rationale, attachment = null, audioSeconds = null) {
  const id = 'iphone-' + Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
  const outbox = (await store.get('outbox')) ?? [];
  outbox.push({ clientRequestId: id, kind, payload, summary, rationale: rationale || null, attachment, audioSeconds, created: new Date().toISOString(), uploaded: null });
  await store.set('outbox', outbox);
  return id;
}

/**
 * Take back one of this iPhone's own entries.
 * Not yet sent: removed from the phone. Already sent: a withdrawal goes to the PC with the next sync
 * (pending proposals are rejected there, an applied consumables note is deleted). Until then the entry shows as "being deleted".
 */
export async function withdraw(id) {
  const outbox = (await store.get('outbox')) ?? [];
  const o = outbox.find(x => x.clientRequestId === id);
  if (o && !o.uploaded) { await store.set('outbox', outbox.filter(x => x !== o)); return 'removed'; }
  if (outbox.some(x => x.kind === 'Withdraw' && x.payload?.clientRequestId === id)) return 'queued';
  if (o) o.withdrawn = new Date().toISOString();
  await store.set('outbox', outbox);
  await queueProposal('Withdraw', { clientRequestId: id }, '', null);
  return 'queued';
}

/** Removes a finished entry (and its withdrawal) from this iPhone's list only. */
export async function removeLocal(id) {
  const outbox = ((await store.get('outbox')) ?? []).filter(o => o.clientRequestId !== id && !(o.kind === 'Withdraw' && o.payload?.clientRequestId === id));
  await store.set('outbox', outbox);
}

export async function removeQueued(id) {
  const outbox = ((await store.get('outbox')) ?? []).filter(o => o.clientRequestId !== id || o.uploaded);
  await store.set('outbox', outbox);
}

/** Force full sync: forget the phone's copy (data, receipts, timestamps) and download everything again. Proposals not yet sent are kept. */
export async function forgetCopy() {
  await store.del('bundle');
  await store.del('receipts');
  await store.del('lastSync');
  await store.del('lastTransfer');
}

export async function run(force = false, appVersion = null) {
  const cfg = await config();
  if (!cfg) throw new Error('not paired');
  const key = b64urlToBytes(cfg.key);
  const drive = new Drive(() => accessToken(cfg.clientId), cfg.folder);
  const base = `devices/${cfg.deviceId}`;
  const result = { uploaded: 0, receipts: 0, snapshot: false };

  // 1. Proposals made offline (idempotent on the PC thanks to clientRequestId, so a retry is harmless)
  const outbox = (await store.get('outbox')) ?? [];
  for (const o of outbox.filter(o => !o.uploaded)) {
    const body = { kind: o.kind, payload: o.payload, clientRequestId: o.clientRequestId, rationale: o.rationale, attachment: o.attachment ?? null };
    await drive.writeText(`${base}/outbox/${o.clientRequestId}.json`, await seal(JSON.stringify(body), key, 'proposal'));
    o.uploaded = new Date().toISOString();
    o.attachment = null; // the voice note is in OneDrive now; keep the phone's storage small
    result.uploaded++;
    await store.set('outbox', outbox);
  }

  // 2. Receipts from the PC
  const receipts = (await store.get('receipts')) ?? {};
  for (const f of await drive.list(`${base}/results`)) {
    try {
      const r = JSON.parse(await open(await drive.readText(`${base}/results/${f.name}`), key, 'result'));
      receipts[r.clientRequestId] = r;
      result.receipts++;
      await drive.remove(f);
    } catch (e) { console.warn('receipt', f.name, e); }
  }
  await store.set('receipts', receipts);

  // 3. Latest data. The phone never merges: every newer snapshot replaces the whole copy; an older one is never applied.
  const text = await drive.readText(`${base}/snapshot.json`);
  if (text) {
    const bundle = JSON.parse(await open(text, key, 'snapshot'));
    if (bundle.deviceId !== cfg.deviceId) throw new Error('snapshot belongs to another device');
    const current = force ? null : await store.get('bundle');
    if (current?.publishedUtc && bundle.publishedUtc && Date.parse(bundle.publishedUtc) < Date.parse(current.publishedUtc)) {
      result.stale = true;
    } else {
      await store.set('bundle', bundle);
      await store.set('lastTransfer', new Date().toISOString());
      result.snapshot = true;
    }
  }
  // 4. Tell the PC that this phone synced (shown as "last seen" on the PC). Never fails the sync.
  try { await drive.writeText(`${base}/seen/status.json`, await seal(JSON.stringify({ seenUtc: new Date().toISOString(), appVersion }), key, 'status')); }
  catch (e) { console.warn('status', e); }
  await store.set('lastSync', new Date().toISOString());
  return result;
}

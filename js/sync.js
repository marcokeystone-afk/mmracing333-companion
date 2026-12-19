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

export async function removeQueued(id) {
  const outbox = ((await store.get('outbox')) ?? []).filter(o => o.clientRequestId !== id || o.uploaded);
  await store.set('outbox', outbox);
}

export async function run() {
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

  // 3. Latest data
  const text = await drive.readText(`${base}/snapshot.json`);
  if (text) {
    const bundle = JSON.parse(await open(text, key, 'snapshot'));
    if (bundle.deviceId !== cfg.deviceId) throw new Error('snapshot belongs to another device');
    await store.set('bundle', bundle);
    result.snapshot = true;
  }
  await store.set('lastSync', new Date().toISOString());
  return result;
}

// OneDrive access through Microsoft Graph. Only the companion folder is used.
const GRAPH = 'https://graph.microsoft.com/v1.0/me/drive';

export class Drive {
  constructor(tokenFn, root) { this.token = tokenFn; this.root = root; }
  path(rel) { return (this.root + '/' + rel).split('/').filter(Boolean).map(encodeURIComponent).join('/'); }
  async req(method, url, body, type) {
    const headers = { Authorization: 'Bearer ' + await this.token() };
    if (type) headers['Content-Type'] = type;
    const res = await fetch(url, { method, headers, body, cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw await driveError(res);
    return res;
  }
  async list(folder) {
    const out = [];
    let url = `${GRAPH}/root:/${this.path(folder)}:/children?$select=id,name,size,file,lastModifiedDateTime&$top=200`;
    while (url) {
      const res = await this.req('GET', url);
      if (!res) return out;
      const j = await res.json();
      for (const i of j.value) if (i.file) out.push({ id: i.id, name: i.name, size: i.size, modified: i.lastModifiedDateTime });
      url = j['@odata.nextLink'];
    }
    return out;
  }
  async readText(rel) {
    // No $select: OneDrive for Business (SharePoint) leaves the download link out when it is selected explicitly.
    const res = await this.req('GET', `${GRAPH}/root:/${this.path(rel)}`);
    if (!res) return null;
    const meta = await res.json();
    const link = meta['@microsoft.graph.downloadUrl'] || meta['@content.downloadUrl'];
    // Pre-authenticated, short-lived link (no Authorization header, so no CORS preflight). Fallback: /content with the token.
    const dl = link ? await fetch(link, { cache: 'no-store' }) : await this.req('GET', `${GRAPH}/items/${encodeURIComponent(meta.id)}/content`);
    if (!dl) return null;
    if (!dl.ok) throw await driveError(dl);
    return dl.text();
  }
  async writeText(rel, text) {
    await this.req('PUT', `${GRAPH}/root:/${this.path(rel)}:/content?@microsoft.graph.conflictBehavior=replace`, text, 'application/json');
  }
  async remove(item) { await this.req('DELETE', `${GRAPH}/items/${encodeURIComponent(item.id)}`); }
}

/** Error with the HTTP status and Graph error code, so the app can explain it. */
async function driveError(res) {
  let code = '', text = '';
  try { text = await res.text(); code = JSON.parse(text).error?.code ?? ''; } catch { /* not JSON */ }
  const e = new Error(`OneDrive ${res.status}${code ? ' ' + code : ''}`);
  e.name = 'DriveError'; e.status = res.status; e.code = code; e.detail = text.slice(0, 200);
  return e;
}

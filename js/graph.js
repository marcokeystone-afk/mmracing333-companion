// OneDrive access through Microsoft Graph. Only the companion folder is used.
const GRAPH = 'https://graph.microsoft.com/v1.0/me/drive';

export class Drive {
  constructor(tokenFn, root) { this.token = tokenFn; this.root = root; }
  path(rel) { return (this.root + '/' + rel).split('/').filter(Boolean).map(encodeURIComponent).join('/'); }
  async req(method, url, body, type) {
    const headers = { Authorization: 'Bearer ' + await this.token() };
    if (type) headers['Content-Type'] = type;
    const res = await fetch(url, { method, headers, body });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`OneDrive ${res.status}: ${(await res.text()).slice(0, 200)}`);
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
    const res = await this.req('GET', `${GRAPH}/root:/${this.path(rel)}?$select=id,@microsoft.graph.downloadUrl`);
    if (!res) return null;
    const meta = await res.json();
    const dl = await fetch(meta['@microsoft.graph.downloadUrl']); // pre-authenticated, short-lived link
    if (!dl.ok) throw new Error('OneDrive download ' + dl.status);
    return dl.text();
  }
  async writeText(rel, text) {
    await this.req('PUT', `${GRAPH}/root:/${this.path(rel)}:/content?@microsoft.graph.conflictBehavior=replace`, text, 'application/json');
  }
  async remove(item) { await this.req('DELETE', `${GRAPH}/items/${encodeURIComponent(item.id)}`); }
}

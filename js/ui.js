// Shared formatting helpers of the web app (phone, tablet and PC browser).
import { t, en, locale } from './i18n.js';

export const DUBAI = 'Asia/Dubai';
export const $ = s => document.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const aed = n => n == null ? '–' : 'AED ' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (n, d = 2) => n == null ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const money = (n, cur) => n == null ? '–' : `${cur} ${num(n)}`;
export const dateOnly = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString(locale(), { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–';
export const shortDate = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }) : '–';
export const at = (utc, tz, withDay = true) => utc ? new Date(utc).toLocaleString(locale(), {
  ...(withDay ? { weekday: 'short', day: '2-digit', month: 'short' } : {}), hour: '2-digit', minute: '2-digit', timeZone: tz || DUBAI }) : '–';
export const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: DUBAI });
export const catClass = c => c === 'ClubChallengeRound' ? 'cc' : c === 'OwnersClubTrackday' ? 'foc' : 'other';
export const eventTitle = e => e.category === 'ClubChallengeRound' && e.roundNumber ? `${t('Round {0}', e.roundNumber)} – ${e.name}` : e.name;
export const monthLabel = ym => ym ? new Date(ym + '-01T00:00:00Z').toLocaleDateString(locale(), { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–';
export const pct = p => p == null ? '–' : `${Number(p).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
export const bytes = n => n == null ? '–' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
/** "TaxInvoice DEMO-1001" → "Steuerrechnung DEMO-1001" (the PC sends the document type in English). */
export const docName = (docType, label) => docType && label?.startsWith(docType) ? `${en(docType)}${label.slice(docType.length)}` : (label ?? '');
/** Sum of money values shown in a list, rounded to fils (the amounts themselves come from the PC). */
export const sum = (rows, f) => Math.round(rows.reduce((a, r) => a + (Number(f(r)) || 0), 0) * 100) / 100;

/**
 * Sortable table. cols: [{ k, label, v: row => sort value, h: row => html, cls }]. sort: { k, dir }.
 * Rows with data-go open a detail page.
 */
export function table(cols, rows, { sort, go, foot, empty } = {}) {
  if (!rows.length) return `<div class="card muted">${esc(empty ?? t('Nothing found.'))}</div>`;
  const col = cols.find(c => c.k === sort?.k);
  const list = col ? [...rows].sort((a, b) => {
    const x = col.v(a), y = col.v(b);
    const r = x == null ? 1 : y == null ? -1 : typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), locale(), { numeric: true });
    return sort.dir === 'desc' ? -r : r;
  }) : rows;
  const head = cols.map(c => `<th class="${c.cls ?? ''}" data-sort="${esc(c.k)}">${esc(c.label)}${sort?.k === c.k ? (sort.dir === 'desc' ? ' ▼' : ' ▲') : ''}</th>`).join('');
  const body = list.map(r => `<tr ${go ? `data-row="${esc(go(r))}" class="link"` : ''}>${cols.map(c => `<td class="${c.cls ?? ''}">${c.h(r)}</td>`).join('')}</tr>`).join('');
  return `<div class="tablewrap"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot><tr>${foot}</tr></tfoot>` : ''}</table></div>`;
}

/** Horizontal bars (no chart library, works offline). items: [{ label, value, sub }] */
export function bars(items, fmt = aed) {
  const max = Math.max(0, ...items.map(i => Math.abs(i.value)));
  if (!items.length) return `<div class="muted small">${esc(t('No figures in this selection.'))}</div>`;
  return `<div class="bars">${items.map(i => `<div class="bar"><div class="bl">${esc(i.label)}</div>
    <div class="bt"><div class="bf" data-w="${max ? Math.max(0.5, Math.abs(i.value) / max * 100).toFixed(1) : 0}"></div></div>
    <div class="bv">${fmt(i.value)}${i.sub ? `<span class="muted"> · ${esc(i.sub)}</span>` : ''}</div></div>`).join('')}</div>`;
}

/** Bar widths are set through the DOM (the content security policy allows no inline styles). */
export function hydrate(root) {
  root.querySelectorAll('[data-w]').forEach(el => { el.style.width = el.dataset.w + '%'; });
  root.querySelectorAll('[data-c]').forEach(el => { el.style.background = el.dataset.c; });
}

export { t, en };

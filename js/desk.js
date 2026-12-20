// Read views of the desktop modules for PC and tablet browsers (1.3): Invoices & Payments, Parts & Consumables, Analytics, Documents.
// All figures are calculated by the desktop app; this file only filters, sorts and displays them.
import { t, en, esc, aed, num, money, shortDate, monthLabel, pct, bytes, sum, table, bars, eventTitle, catClass, docName } from './ui.js';

const F = (() => { try { return JSON.parse(sessionStorage.getItem('deskFilters') || '{}'); } catch { return {}; } })();
const keep = () => { try { sessionStorage.setItem('deskFilters', JSON.stringify(F)); } catch { /* private mode */ } };
const f = page => (F[page] ??= {});

let C = null; // context of the current render: { bundle, scope, rerender }
const S = () => C.bundle.snapshot;
const D = () => C.bundle.desk;
const ev = id => id == null ? null : S().events.find(e => e.id === id);
const evName = id => { const e = ev(id); return e ? eventTitle(e) : ''; };
const seasonName = id => S().seasons.find(s => s.id === id)?.name ?? '';
/** Season of the selection, or null for "all seasons". */
const sid = () => C.scope?.seasonId ?? null;
const inSeason = (id, nullCounts = false) => sid() == null || id === sid() || (nullCounts && id == null);
const text = (...v) => v.filter(Boolean).join(' ').toLowerCase();
const match = (q, ...v) => !q || text(...v).includes(q.trim().toLowerCase());

function needsDesk() {
  return `<div class="card"><p>${esc(t('This view needs the desktop app 1.3 or later. Update the MM Racing app on the PC; the data arrives with its next sync.'))}</p></div>`;
}

const sel = (page, key, options, label) => `<label class="fl">${esc(label)}<select data-f="${page}:${key}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(f(page)[key] ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const search = page => `<label class="fl grow">${esc(t('Search'))}<input type="search" data-f="${page}:q" value="${esc(f(page).q ?? '')}" placeholder="${esc(t('Number, supplier, description …'))}"></label>`;
const printBtn = () => `<button class="btn small ghost noprint" data-print>🖨 ${esc(t('Print / PDF'))}</button>`;
const sortOf = (page, k, dir = 'desc') => f(page).sort ?? { k, dir };

// ───────────── Invoices & payments ─────────────

function docStatus(d) {
  if (d.approval === 'InReview') return { text: t('In review'), cls: 'muted', key: 'review' };
  if (d.supersededById) return { text: t('Replaced'), cls: 'muted', key: 'replaced' };
  if (d.docType === 'CreditNote') return { text: t('Credit note'), cls: 'muted', key: 'credit' };
  if (d.outstandingAed == null) return { text: t('Information'), cls: 'muted', key: 'info' };
  if (d.outstandingAed > 0.005) return d.overdue ? { text: t('Overdue ({0} d)', d.daysOverdue ?? ''), cls: 'bad', key: 'overdue' } : { text: t('Open'), cls: 'warn', key: 'open' };
  return { text: t('Paid'), cls: 'ok', key: 'paid' };
}

function kpiRow() {
  const v = C.scope;
  if (!v) return '';
  return `<div class="kpis wide">
    <div class="kpi"><div class="label">${esc(t('Invoiced'))}</div><div class="value">${aed(v.invoicedAed)}</div></div>
    <div class="kpi"><div class="label">${esc(t('Paid'))}</div><div class="value">${aed(v.paidAed)}</div></div>
    <div class="kpi"><div class="label">${esc(t('Outstanding'))}</div><div class="value">${aed(v.outstandingAed)}</div></div>
    <div class="kpi"><div class="label">${esc(t('Overdue'))}</div><div class="value ${v.overdueAed > 0 ? 'bad' : ''}">${aed(v.overdueAed)}</div></div>
    <div class="kpi"><div class="label">${esc(t('Committed'))}</div><div class="value">${aed(v.committedAed)}</div></div></div>`;
}

function invoicesBody() {
  const p = f('inv');
  const docs = D().documents.filter(d => inSeason(d.seasonId))
    .filter(d => !p.type || d.docType === p.type)
    .filter(d => !p.supplier || d.supplier === p.supplier)
    .filter(d => {
      const k = docStatus(d).key;
      switch (p.status ?? '') {
        case 'open': return k === 'open' || k === 'overdue';
        case 'overdue': return k === 'overdue';
        case 'paid': return k === 'paid';
        case 'review': return k === 'review';
        case 'replaced': return k === 'replaced';
        case '': return k !== 'replaced';
        default: return true;
      }
    })
    .filter(d => match(p.q, d.label, d.documentNumber, d.supplier, d.notes, d.fileName, d.paymentReference, evName(d.eventId), num(d.grossAmount), d.lines.map(l => l.description).join(' ')));
  const cols = [
    { k: 'date', label: t('Date'), v: d => d.documentDate, h: d => esc(shortDate(d.documentDate)) },
    { k: 'label', label: t('Document'), v: d => d.documentNumber ?? d.label, h: d => `<b>${esc(d.documentNumber ?? d.label)}</b><div class="muted small">${esc(en(d.docType))}</div><div class="muted small show-s">${esc(d.supplier ?? '')}</div>` },
    { k: 'supplier', label: t('Supplier'), cls: 'hide-s', v: d => d.supplier, h: d => esc(d.supplier ?? '–') },
    { k: 'event', label: t('Event'), cls: 'hide-s', v: d => evName(d.eventId), h: d => esc(evName(d.eventId) || (d.seasonId ? t('Season {0}', seasonName(d.seasonId)) : '')) },
    { k: 'gross', label: t('Amount'), cls: 'num hide-s', v: d => d.grossAed, h: d => esc(money(d.grossAmount, d.currency)) },
    { k: 'aed', label: 'AED', cls: 'num hide-s', v: d => d.grossAed, h: d => esc(num(d.grossAed)) },
    { k: 'paid', label: t('Paid'), cls: 'num hide-s', v: d => d.paidAed, h: d => esc(num(d.paidAed)) },
    { k: 'open', label: t('Open'), cls: 'num', v: d => d.outstandingAed, h: d => d.outstandingAed > 0.005 ? `<b>${esc(num(d.outstandingAed))}</b>` : esc(num(d.outstandingAed)) },
    { k: 'due', label: t('Due'), cls: 'hide-s', v: d => d.dueDate, h: d => esc(d.dueDate ? shortDate(d.dueDate) : '') },
    { k: 'status', label: t('Status'), v: d => docStatus(d).key, h: d => { const s = docStatus(d); return `<span class="pill ${s.cls}">${esc(s.text)}</span>`; } },
  ];
  // Open total like the desktop KPI "Outstanding invoices": advance requests and pro formas are listed separately.
  const payable = docs.filter(d => d.approval === 'Approved' && !d.supersededById && d.outstandingAed > 0.005);
  const isAdv = d => ['AdvancePaymentRequest', 'ProFormaInvoice'].includes(d.docType);
  const open = sum(payable.filter(d => !isAdv(d)), d => d.outstandingAed), adv = sum(payable.filter(isAdv), d => d.outstandingAed);
  return table(cols, docs, { sort: sortOf('inv', 'date'), go: d => `#/doc/${d.id}`,
    foot: `<td colspan="99">${esc(t('{0} document(s)', docs.length))} · ${esc(t('open invoices {0}', aed(open)))}${adv ? ` · ${esc(t('open advance requests / pro formas {0}', aed(adv)))}` : ''}</td>`,
    empty: t('No documents in this selection.') });
}

function paymentsBody() {
  const p = f('pay');
  const list = D().payments.filter(x => sid() == null || x.seasonIds.includes(sid()))
    .filter(x => match(p.q, x.supplier, x.method, x.reference, x.notes, num(x.amount), x.allocations.map(a => a.label).join(' ')));
  const cols = [
    { k: 'date', label: t('Date'), v: x => x.date, h: x => esc(shortDate(x.date)) },
    { k: 'supplier', label: t('Supplier'), v: x => x.supplier, h: x => esc(x.supplier ?? '–') },
    { k: 'amount', label: t('Amount'), cls: 'num', v: x => x.amountAed, h: x => esc((x.isRefund ? '− ' : '') + money(x.amount, x.currency)) },
    { k: 'aed', label: 'AED', cls: 'num hide-s', v: x => x.amountAed, h: x => esc((x.isRefund ? '−' : '') + num(x.amountAed)) },
    { k: 'method', label: t('Payment method'), cls: 'hide-s', v: x => x.method, h: x => esc(x.method ?? '') },
    { k: 'ref', label: t('Reference'), cls: 'hide-s', v: x => x.reference, h: x => esc(x.reference ?? '') },
    { k: 'alloc', label: t('For'), v: x => x.allocations[0]?.label, h: x => x.allocations.map(a => `<a href="#/doc/${a.documentId}">${esc(a.label.split(' ').slice(1).join(' ') || a.label)}</a>`).join(', ') || `<span class="muted">${esc(t('not allocated'))}</span>` },
    { k: 'ver', label: t('Checked'), v: x => x.verification, h: x => x.verification === 'Verified' ? '<span class="ok">✓</span>' : `<span class="muted">${esc(t('to verify'))}</span>` },
  ];
  const total = sum(list, x => x.isRefund ? -x.amountAed : x.amountAed);
  return table(cols, list, { sort: sortOf('pay', 'date'),
    foot: `<td colspan="99">${esc(t('{0} payment(s)', list.length))} · ${esc(t('total {0}', aed(total)))}</td>`, empty: t('No payments in this selection.') });
}

function commitmentsBody() {
  const p = f('com');
  const list = D().commitments.filter(c => inSeason(c.seasonId)).filter(c => match(p.q, c.description, c.supplier, en(c.category), evName(c.eventId)));
  const cols = [
    { k: 'desc', label: t('Description'), v: c => c.description, h: c => esc(c.description) },
    { k: 'stage', label: t('Stage'), v: c => c.stage, h: c => esc(en(c.stage)) + (c.invoiceId ? ` · <a href="#/doc/${c.invoiceId}">${esc(t('invoiced'))}</a>` : '') },
    { k: 'cat', label: t('Category'), v: c => en(c.category), h: c => esc(en(c.category)) },
    { k: 'supplier', label: t('Supplier'), v: c => c.supplier, h: c => esc(c.supplier ?? '') },
    { k: 'event', label: t('Event'), v: c => evName(c.eventId), h: c => esc(evName(c.eventId)) },
    { k: 'date', label: t('Expected'), v: c => c.expectedDate, h: c => esc(c.expectedDate ? shortDate(c.expectedDate) : '') },
    { k: 'aed', label: 'AED', cls: 'num', v: c => c.amountAed, h: c => esc(num(c.amountAed)) },
  ];
  return `<p class="muted small">${esc(t('“Committed” in the figures above = committed costs without invoice plus open advance requests / pro formas (desktop rule). Estimates and quotes are shown here but not counted there.'))}</p>`
    + table(cols, list, { sort: sortOf('com', 'date', 'asc'), empty: t('No planned or committed costs in this selection.') });
}

export function renderInvoices(ctx, tab = 'documents') {
  C = ctx;
  if (!D()) return needsDesk();
  const page = tab === 'payments' ? 'pay' : tab === 'commitments' ? 'com' : 'inv';
  const types = [...new Set(D().documents.map(d => d.docType))].sort();
  const suppliers = [...new Set(D().documents.map(d => d.supplier).filter(Boolean))].sort();
  const filters = page === 'inv'
    ? sel('inv', 'status', [['', t('All except replaced')], ['open', t('Open')], ['overdue', t('Overdue')], ['paid', t('Paid')], ['review', t('In review')], ['replaced', t('Replaced')], ['all', t('All')]], t('Status'))
      + sel('inv', 'type', [['', t('All types')], ...types.map(x => [x, en(x)])], t('Type'))
      + sel('inv', 'supplier', [['', t('All suppliers')], ...suppliers.map(x => [x, x])], t('Supplier'))
    : '';
  const tabs = [['documents', t('Invoices')], ['payments', t('Payments')], ['commitments', t('Planned & committed')]]
    .map(([k, l]) => `<a class="seg ${k === tab ? 'on' : ''}" href="#/invoices/${k}">${esc(l)}</a>`).join('');
  return `<div class="pagehead"><h1>${esc(t('Invoices & Payments'))}</h1>${printBtn()}</div>
    ${ctx.scopeSelect}${kpiRow()}
    <div class="segs noprint">${tabs}</div>
    <div class="filters noprint">${filters}${search(page)}</div>
    <div id="deskbody" data-page="${page}">${body(page)}</div>
    <p class="muted small">${esc(t('Only approved documents count in the figures. Changes are made on the PC (or proposed from here).'))}</p>`;
}

export function renderDocument(ctx, id) {
  C = ctx;
  if (!D()) return needsDesk();
  const d = D().documents.find(x => x.id === +id);
  if (!d) return `<button class="btn ghost small" data-back>‹ ${esc(t('Back'))}</button><div class="card">${esc(t('This document is not in the copy (rejected or deleted).'))}</div>`;
  const s = docStatus(d);
  const row = (l, v) => v ? `<div class="li"><span class="muted">${esc(l)}</span><span class="right">${v}</span></div>` : '';
  const pays = D().payments.filter(p => p.allocations.some(a => a.documentId === d.id));
  const credits = D().documents.filter(x => x.creditForDocumentId === d.id);
  const replaced = D().documents.filter(x => x.supersededById === d.id);
  const lines = table([
    { k: 'n', label: '#', v: l => l.lineNumber, h: l => esc(l.lineNumber) },
    { k: 'desc', label: t('Description'), v: l => l.description, h: l => esc(l.description) + (l.inAcquisitionPackage ? ` <span class="pill muted">${esc(t('acquisition package'))}</span>` : '') + (l.eventId && l.eventId !== d.eventId ? `<div class="muted small">${esc(evName(l.eventId))}</div>` : '') },
    { k: 'pn', label: t('Part no.'), v: l => l.partNumber, h: l => esc(l.partNumber ?? '') },
    { k: 'qty', label: t('Qty'), cls: 'num', v: l => l.quantity, h: l => l.quantity == null ? '' : esc(`${num(l.quantity, l.quantity % 1 ? 2 : 0)} ${l.unit ?? ''}`) },
    { k: 'up', label: t('Unit price'), cls: 'num', v: l => l.unitPrice, h: l => esc(l.unitPrice == null ? '' : num(l.unitPrice)) },
    { k: 'tot', label: `${t('Total')} ${d.currency}`, cls: 'num', v: l => l.lineTotal, h: l => esc(num(l.lineTotal)) },
    { k: 'cat', label: t('Category'), v: l => en(l.category), h: l => esc(en(l.category)) },
  ], d.lines, { empty: t('No line items (document-level amount only).') });
  return `<button class="btn ghost small noprint" data-back>‹ ${esc(t('Back'))}</button> ${printBtn()}
    <div class="card"><div class="row"><div class="title big">${esc(docName(d.docType, d.label))}</div><span class="pill ${s.cls}">${esc(s.text)}</span></div>
      <div class="muted">${esc(d.supplier ?? '–')} · ${esc(en(d.docType))}${d.eventId ? ` · <a href="#/event/${d.eventId}">${esc(evName(d.eventId))}</a>` : ''}</div></div>
    <div class="cols">
      <div><h2>${esc(t('Document'))}</h2><div class="card list">
        ${row(t('Date'), esc(shortDate(d.documentDate)))}${row(t('Due'), d.dueDate ? esc(shortDate(d.dueDate)) : '')}
        ${row(t('Season'), esc(seasonName(d.seasonId)))}${row(t('Category'), esc(en(d.category)))}${row(t('Nature'), esc(en(d.nature)))}
        ${row(t('Payment reference'), esc(d.paymentReference ?? ''))}${row(t('File'), esc(d.fileName ?? t('(manual)')))}
        ${row(t('Checked'), d.verification === 'Verified' ? '<span class="ok">✓</span>' : esc(t('to verify')))}
        ${d.notes ? `<div class="li stack"><span class="muted">${esc(t('Notes'))}</span><span>${esc(d.notes)}</span></div>` : ''}</div></div>
      <div><h2>${esc(t('Amounts'))}</h2><div class="card list">
        ${row(t('Net'), esc(money(d.netAmount, d.currency)))}${row(t('VAT'), esc(money(d.vatAmount, d.currency)))}${row(t('Gross'), `<b>${esc(money(d.grossAmount, d.currency))}</b>`)}
        ${d.currency !== 'AED' ? row(t('Rate'), esc(`1 ${d.currency} = ${d.fxRateToAed} AED`)) : ''}${row(t('Gross in AED'), esc(aed(d.grossAed)))}
        ${d.outstandingAed != null ? `<div class="li stack"><span class="muted">${esc(t('Invoice {0} − paid {1} − credit notes {2} = open {3}', aed(d.grossAed), aed(d.paidAed), aed(d.creditedAed), aed(d.outstandingAed)))}</span></div>` : ''}</div></div>
    </div>
    ${replaced.length || d.supersededById || d.creditForDocumentId || credits.length ? `<h2>${esc(t('Linked documents'))}</h2><div class="card list">
      ${d.supersededById ? row(t('Replaced by'), `<a href="#/doc/${d.supersededById}">${esc(D().documents.find(x => x.id === d.supersededById)?.label ?? '#' + d.supersededById)}</a>`) : ''}
      ${replaced.map(x => row(t('Replaces'), `<a href="#/doc/${x.id}">${esc(x.label)}</a>`)).join('')}
      ${d.creditForDocumentId ? row(t('Credit note for'), `<a href="#/doc/${d.creditForDocumentId}">${esc(D().documents.find(x => x.id === d.creditForDocumentId)?.label ?? '#' + d.creditForDocumentId)}</a>`) : ''}
      ${credits.map(x => row(t('Credit note'), `<a href="#/doc/${x.id}">${esc(x.label)}</a> ${esc(aed(x.grossAed))}`)).join('')}</div>` : ''}
    <h2>${esc(t('Line items'))}</h2>${lines}
    ${pays.length ? `<h2>${esc(t('Payments'))}</h2><div class="card list">${pays.map(p => row(`${shortDate(p.date)} · ${p.method ?? ''} ${p.reference ?? ''}`, esc(money(p.allocations.filter(a => a.documentId === d.id).reduce((a, x) => a + x.amount, 0), p.currency)))).join('')}</div>` : ''}`;
}

// ───────────── Parts & consumables ─────────────

function partsBody() {
  const p = f('parts');
  const cats = p.cat;
  const rows = D().partLines.filter(l => inSeason(l.documentSeasonId, true)).filter(l => !cats || l.category === cats)
    .filter(l => match(p.q, l.description, l.partNumber, l.supplier, en(l.category), l.document, evName(l.eventId)));
  const cols = [
    { k: 'date', label: t('Date'), v: l => l.date, h: l => esc(shortDate(l.date)) },
    { k: 'desc', label: t('Description'), v: l => l.description, h: l => esc(l.description) + (l.inAcquisitionPackage ? ` <span class="pill muted">${esc(t('acquisition package'))}</span>` : '') },
    { k: 'pn', label: t('Part no.'), cls: 'hide-s', v: l => l.partNumber, h: l => esc(l.partNumber ?? '') },
    { k: 'qty', label: t('Qty'), cls: 'num', v: l => l.quantity, h: l => l.quantity == null ? '' : esc(`${num(l.quantity, l.quantity % 1 ? 2 : 0)} ${l.unit ?? ''}`) },
    { k: 'up', label: t('Unit price AED'), cls: 'num hide-s', v: l => l.unitPriceAed, h: l => esc(l.unitPriceAed == null ? '' : num(l.unitPriceAed)) },
    { k: 'tot', label: t('Total AED'), cls: 'num', v: l => l.totalAed, h: l => esc(num(l.totalAed)) },
    { k: 'cat', label: t('Category'), cls: 'hide-s', v: l => en(l.category), h: l => esc(en(l.category)) },
    { k: 'event', label: t('Event'), cls: 'hide-s', v: l => evName(l.eventId), h: l => esc(evName(l.eventId)) },
    { k: 'doc', label: t('Document'), v: l => l.document, h: l => `<a href="#/doc/${l.documentId}">${esc(l.document.split(' ').slice(1).join(' ') || l.document)}</a><div class="muted small">${esc(l.supplier)}</div>` },
  ];
  const total = sum(rows.filter(l => !l.inAcquisitionPackage), l => l.totalAed);
  return table(cols, rows, { sort: sortOf('parts', 'date'),
    foot: `<td colspan="99">${esc(t('{0} line(s)', rows.length))} · ${esc(t('total {0} (without acquisition package)', aed(total)))}</td>`,
    empty: t('No purchased parts in this selection.') });
}

export function renderParts(ctx) {
  C = ctx;
  if (!D()) return needsDesk();
  const cats = [...new Set(D().partLines.map(l => l.category))].sort((a, b) => en(a).localeCompare(en(b)));
  const tyres = D().tyres;
  const tyreRows = table([
    { k: 'label', label: t('Tyre set'), v: x => x.label, h: x => `<b>${esc(x.label)}</b>${x.manufacturer || x.specification ? `<div class="muted small">${esc([x.manufacturer, x.specification].filter(Boolean).join(' · '))}</div>` : ''}` },
    { k: 'comp', label: t('Compound'), v: x => x.compound, h: x => esc(en(x.compound)) },
    { k: 'count', label: t('Tyres'), cls: 'num', v: x => x.tyreCount, h: x => esc(x.tyreCount) },
    { k: 'status', label: t('Status'), v: x => x.status, h: x => esc(en(x.status)) },
    { k: 'date', label: t('Purchased'), v: x => x.purchaseDate, h: x => esc(x.purchaseDate ? shortDate(x.purchaseDate) : '') },
    { k: 'use', label: t('Use'), v: x => x.usages.length, h: x => x.usages.map(u => `${shortDate(u.date)} ${en(u.action)}${u.eventId ? ' · ' + evName(u.eventId) : ''}${u.sessions ? ` · ${u.sessions} ${t('sessions')}` : ''}${u.km ? ` · ${u.km} km` : ''}`).map(esc).join('<br>') },
    { k: 'cost', label: 'AED', cls: 'num', v: x => x.costAed, h: x => esc(num(x.costAed)) },
  ], tyres, { empty: t('No tyre sets recorded.') });
  const notScrapped = tyres.filter(x => x.status !== 'Scrapped').reduce((a, x) => a + x.tyreCount, 0);
  const fuel = D().fuel;
  const bought = sum(fuel, x => x.litresPurchased), used = sum(fuel.filter(x => x.litresConsumedConfirmed != null), x => x.litresConsumedConfirmed);
  const fuelRows = table([
    { k: 'date', label: t('Date'), v: x => x.date, h: x => esc(shortDate(x.date)) },
    { k: 'event', label: t('Event'), v: x => evName(x.eventId), h: x => esc(evName(x.eventId)) },
    { k: 'buy', label: t('Purchased (l)'), cls: 'num', v: x => x.litresPurchased, h: x => esc(num(x.litresPurchased, 1)) },
    { k: 'use', label: t('Confirmed consumption (l)'), cls: 'num', v: x => x.litresConsumedConfirmed, h: x => esc(num(x.litresConsumedConfirmed, 1)) },
    { k: 'km', label: 'km', cls: 'num', v: x => x.distanceKm, h: x => esc(num(x.distanceKm, 0)) },
    { k: 'notes', label: t('Notes'), v: x => x.notes, h: x => esc(x.notes ?? '') },
  ], fuel, { empty: t('No fuel records.') });
  const logs = (C.bundle.consumables ?? []).filter(l => inSeason(ev(l.eventId)?.seasonId)).slice().reverse();
  const logRows = table([
    { k: 'date', label: t('Date'), v: l => l.date, h: l => esc(shortDate(l.date)) },
    { k: 'event', label: t('Event'), v: l => evName(l.eventId), h: l => `<a href="#/event/${l.eventId}">${esc(evName(l.eventId))}</a>` },
    { k: 'items', label: t('Recorded at the track'), v: l => l.items.length, h: l => esc(l.items.map(i => `${i.quantity} × ${i.description || en(i.kind)}${i.position ? ' (' + i.position + ')' : ''}`).join(', ') || '–') + (l.transcript ? `<div class="muted small">„${esc(l.transcript)}“</div>` : '') },
  ], logs, { empty: t('Nothing recorded at the track yet.') });
  return `<div class="pagehead"><h1>${esc(t('Parts & Consumables'))}</h1>${printBtn()}</div>
    ${ctx.scopeSelect}
    <h2>${esc(t('Purchased (approved invoices)'))}</h2>
    <div class="filters noprint">${sel('parts', 'cat', [['', t('All categories')], ...cats.map(c => [c, en(c)])], t('Category'))}${search('parts')}</div>
    <div id="deskbody" data-page="parts">${partsBody()}</div>
    <h2>${esc(t('Consumables log (voice notes)'))}</h2>${logRows}
    <h2>${esc(t('Tyres'))}</h2><p class="muted small">${esc(t('{0} tyre set(s) · {1} tyres not scrapped · total tyre cost {2} (all seasons, as on the PC)', tyres.length, notScrapped, aed(sum(tyres, x => x.costAed))))}</p>${tyreRows}
    <h2>${esc(t('Fuel'))}</h2><p class="muted small">${esc(t('Purchased {0} l · confirmed consumption {1} l (purchase ≠ consumption; all seasons)', num(bought, 1), num(used, 1)))}</p>${fuelRows}`;
}

// ───────────── Analytics ─────────────

const RATIO = { 'Cost per event': 'Cost per event', 'Cost per track day': 'Cost per track day', 'Cost per session': 'Cost per session', 'Cost per kilometre': 'Cost per kilometre', 'Cost per operating hour': 'Cost per operating hour', 'Cost per scheduled hour': 'Cost per scheduled hour', 'Cost per driving hour': 'Cost per driving hour' };

/** The desktop writes warnings and assumptions in English; the common ones are translated here. */
export function translateNote(s) {
  const rules = [
    [/^Overdue: (.*) \((.*)\) (AED [\d,.-]+) – (\d+) day\(s\) overdue$/, m => t('Overdue: {0} ({1}) {2} – {3} day(s) overdue', m[1], m[2], m[3], m[4])],
    [/^Due within 7 days: (.*) \((.*)\) (AED [\d,.-]+) on (.*)$/, m => t('Due within 7 days: {0} ({1}) {2} on {3}', m[1], m[2], m[3], m[4])],
    [/^(.*): (AED [\d,.-]+) is above the expected (AED [\d,.-]+)–(AED [\d,.-]+) per round$/, m => t('{0}: {1} is above the expected {2}–{3} per round', m[1].replace(/^Round (\d+) – /, (_, n) => t('Round {0} – ', n)), m[2], m[3], m[4])],
    [/^Forecast (AED [\d,.-]+) exceeds season budget (AED [\d,.-]+)$/, m => t('Forecast {0} exceeds season budget {1}', m[1], m[2])],
    [/^(\d+) imported document\(s\) awaiting review – not yet included in totals$/, m => t('{0} imported document(s) awaiting review – not yet included in totals', m[1])],
    [/^(\d+) approved document\(s\) marked 'requires verification'(?: – .*)?$/, m => t("{0} approved document(s) marked 'requires verification'", m[1])],
  ];
  rules.push([/^(\d+) event\(s\), event-assigned costs only$/, m => t('{0} event(s), event-assigned costs only', m[1])],
    [/^Usage data missing for: (.*)$/, m => t('Usage data missing for: {0}', m[1].replace(/\(incomplete\)/g, `(${t('incomplete')})`))],
    [/^No event-assigned costs( in selection)?$/, () => t('No event-assigned costs in this selection')],
    [/^([\d.,]+) units across (\d+) event\(s\)$/, m => t('{0} units across {1} event(s)', m[1], m[2])],
    [/^([\d.,]+) (.+?) across (\d+) event\(s\)(?:; without: (.*))?$/, m => t('{0} {1} across {2} event(s)', m[1], t(m[2]), m[3]) + (m[4] ? '; ' + t('without: {0}', m[4].replace(/\(incomplete\)/g, `(${t('incomplete')})`)) : '')]);
  for (const [re, fn] of rules) { const m = s.match(re); if (m) return fn(m); }
  return t(s);
}

export function renderAnalytics(ctx) {
  C = ctx;
  if (!D()) return needsDesk();
  const v = C.scope, a = v?.analytics;
  if (!a) return needsDesk();
  const total = v.operatingAed;
  const evRows = table([
    { k: 'event', label: t('Event'), v: r => ev(r.eventId)?.startDate, h: r => { const e = ev(r.eventId); return e ? `<a href="#/event/${e.id}">${esc(eventTitle(e))}</a>` : '–'; } },
    { k: 'cat', label: t('Category'), cls: 'hide-s', v: r => ev(r.eventId)?.category, h: r => { const e = ev(r.eventId); return e ? `<span class="badge ${catClass(e.category)}">${esc(e.category === 'ClubChallengeRound' ? 'CC' : e.category === 'OwnersClubTrackday' ? 'FOC' : en(e.category))}</span>` : ''; } },
    { k: 'date', label: t('Date'), cls: 'hide-s', v: r => ev(r.eventId)?.startDate, h: r => esc(shortDate(ev(r.eventId)?.startDate)) },
    { k: 'budget', label: t('Budget / expected'), cls: 'num hide-s', v: r => r.budgetAed || r.expectedMaxAed, h: r => esc(r.budgetAed ? num(r.budgetAed) : r.expectedMaxAed ? `${num(r.expectedMinAed)}–${num(r.expectedMaxAed)}` : '–') },
    { k: 'actual', label: t('Actual'), cls: 'num', v: r => r.actualAed, h: r => r.expectedMaxAed && r.actualAed > r.expectedMaxAed ? `<span class="bad">${esc(num(r.actualAed))}</span>` : esc(num(r.actualAed)) },
    { k: 'com', label: t('Committed'), cls: 'num hide-s', v: r => r.committedAed, h: r => esc(num(r.committedAed)) },
    { k: 'open', label: t('Outstanding'), cls: 'num hide-s', v: r => r.outstandingAed, h: r => esc(num(r.outstandingAed)) },
    { k: 'final', label: t('Expected final'), cls: 'num', v: r => r.expectedFinalAed, h: r => `<b>${esc(num(r.expectedFinalAed))}</b>` },
  ], a.events, { sort: sortOf('ana', 'date', 'asc'), empty: t('No events in this selection.') });
  const budget = a.budget ? table([
    { k: 'cat', label: t('Category'), v: r => en(r.category), h: r => esc(en(r.category)) },
    { k: 'b', label: t('Budget'), cls: 'num', v: r => r.budgetAed, h: r => esc(num(r.budgetAed)) },
    { k: 'a', label: t('Actual'), cls: 'num', v: r => r.actualAed, h: r => esc(num(r.actualAed)) },
    { k: 'v', label: t('Variance'), cls: 'num', v: r => r.varianceAed, h: r => `<span class="${r.varianceAed < 0 ? 'bad' : ''}">${esc(num(r.varianceAed))}</span>` },
    { k: 'u', label: t('Utilisation'), cls: 'num', v: r => r.utilisationPercent, h: r => esc(pct(r.utilisationPercent)) },
  ], a.budget, { empty: t('No budget lines for this season.') }) : '';
  const fc = a.forecast;
  const ratios = a.ratios.map(r => `<div class="li ratio"><span>${esc(t(RATIO[r.name] ?? r.name))}${r.basis ? `<div class="muted small">${esc(translateNote(r.basis))}</div>` : ''}</span><span class="right">${r.valueAed != null ? esc(aed(r.valueAed)) : `<span class="muted small">${esc(translateNote(r.unavailableReason ?? '–'))}</span>`}</span></div>`).join('');
  const warnings = (D().warnings ?? []).map(w => `<div class="li"><span class="warnline">⚠ ${esc(translateNote(w))}</span></div>`).join('');
  return `<div class="pagehead"><h1>${esc(t('Analytics & Reports'))}</h1>${printBtn()}</div>
    ${ctx.scopeSelect}
    <div class="kpis wide">
      <div class="kpi"><div class="label">${esc(t('Operating costs'))}</div><div class="value">${aed(total)}</div><div class="muted">${esc(t('Budget'))} ${aed(v.budgetAed)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Capital expenditure'))}</div><div class="value">${aed(a.capitalAed)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Club Challenge'))}</div><div class="value">${aed(a.clubChallengeAed)}</div></div>
      <div class="kpi"><div class="label">FOC</div><div class="value">${aed(a.ownersClubAed)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Other / season-level'))}</div><div class="value">${aed(a.otherAed)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Vehicle acquisition'))}</div><div class="value">${aed(D().acquisitionAed)}</div><div class="muted">${esc(t('Total investment'))} ${aed(D().investmentAed)}</div></div>
    </div>
    ${warnings ? `<h2>${esc(t('Notes from the PC'))}</h2><div class="card list">${warnings}</div>` : ''}
    <div class="cols">
      <div><h2>${esc(t('Costs by category'))}</h2><div class="card">${bars(a.byCategory.map(c => ({ label: en(c.key), value: c.amountAed, sub: pct(c.percent) })))}</div></div>
      <div><h2>${esc(t('Season comparison (operating costs)'))}</h2><div class="card">${bars(D().seasonComparison.map(s => ({ label: s.name, value: s.operatingAed })))}</div>
        <h2>${esc(t('Costs by month'))}</h2><div class="card">${bars(a.byMonth.map(m => ({ label: monthLabel(m.key), value: m.amountAed })))}</div></div>
    </div>
    <h2>${esc(t('Events'))}</h2>${evRows}
    ${fc ? `<div class="cols"><div><h2>${esc(t('Budget vs. actual'))}</h2>${budget}</div>
      <div><h2>${esc(t('Forecast (projection, not actual)'))}</h2><div class="card list">
        <div class="li"><span class="muted">${esc(t('Actual'))}</span><span class="right">${aed(fc.actualAed)}</span></div>
        <div class="li"><span class="muted">${esc(t('Committed'))}</span><span class="right">${aed(fc.committedAed)}</span></div>
        <div class="li"><span class="muted">${esc(t('Estimated / quoted'))}</span><span class="right">${aed(fc.estimatedAed)}</span></div>
        <div class="li"><span class="muted">${esc(t('Run-rate remaining rounds'))}</span><span class="right">${aed(fc.runRateAed)}</span></div>
        <div class="li"><b>${esc(t('Forecast season expenditure'))}</b><span class="right"><b class="${fc.budgetAed && fc.forecastTotalAed > fc.budgetAed ? 'bad' : ''}">${aed(fc.forecastTotalAed)}</b><div class="muted">${esc(t('Budget'))} ${aed(fc.budgetAed)}</div></span></div>
        <details><summary>${esc(t('Assumptions'))}</summary><ul class="small muted">${fc.assumptions.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details></div></div></div>` : `<p class="muted small">${esc(t('Budget vs. actual and the forecast are shown when a single season is selected.'))}</p>`}
    <h2>${esc(t('Ratios'))}</h2><div class="card list">${ratios}</div>
    <p class="muted small">${esc(t('All figures from approved documents, calculated on the PC (same engine as the desktop Analytics). Excel/PDF exports stay on the PC; use Print / PDF here.'))}</p>`;
}

// ───────────── Documents ─────────────

function filesBody() {
  const p = f('files');
  const rows = D().files.filter(x => inSeason(x.seasonId, true)).filter(x => !p.kind || x.kind === p.kind)
    .filter(x => match(p.q, x.fileName, x.title, x.tags, x.supplier, evName(x.eventId), en(x.kind)));
  return table([
    { k: 'date', label: t('Date'), v: x => x.documentDate ?? x.createdUtc.slice(0, 10), h: x => esc(shortDate(x.documentDate ?? x.createdUtc.slice(0, 10))) },
    { k: 'name', label: t('File'), v: x => x.fileName, h: x => `<b>${esc(x.title || x.fileName)}</b>${x.title ? `<div class="muted small">${esc(x.fileName)}</div>` : ''}` },
    { k: 'kind', label: t('Type'), v: x => en(x.kind), h: x => esc(en(x.kind)) },
    { k: 'event', label: t('Event'), v: x => evName(x.eventId), h: x => esc(evName(x.eventId)) },
    { k: 'supplier', label: t('Supplier'), v: x => x.supplier, h: x => esc(x.supplier ?? '') },
    { k: 'doc', label: t('Document'), v: x => x.documentId, h: x => x.documentId ? `<a href="#/doc/${x.documentId}">${esc(D().documents.find(d => d.id === x.documentId)?.label ?? t('open'))}</a>` : '' },
    { k: 'size', label: t('Size'), cls: 'num', v: x => x.sizeBytes, h: x => esc(bytes(x.sizeBytes)) },
  ], rows, { sort: sortOf('files', 'date'), foot: `<td colspan="7">${esc(t('{0} file(s)', rows.length))}</td>`, empty: t('No files in this selection.') });
}

export function renderFiles(ctx) {
  C = ctx;
  if (!D()) return needsDesk();
  const kinds = [...new Set(D().files.map(x => x.kind))].sort((a, b) => en(a).localeCompare(en(b)));
  return `<div class="pagehead"><h1>${esc(t('Document Centre'))}</h1>${printBtn()}</div>
    ${ctx.scopeSelect}
    <div class="filters noprint">${sel('files', 'kind', [['', t('All document types')], ...kinds.map(k => [k, en(k)])], t('Type'))}${search('files')}</div>
    <div id="deskbody" data-page="files">${filesBody()}</div>
    <p class="muted small">${esc(t('The files themselves stay on the PC (only the list is synchronised).'))}</p>`;
}

// ───────────── Filter, sort and print handling ─────────────

function body(page) {
  switch (page) {
    case 'inv': return invoicesBody();
    case 'pay': return paymentsBody();
    case 'com': return commitmentsBody();
    case 'parts': return partsBody();
    case 'files': return filesBody();
    default: return '';
  }
}

/** Binds filters and sortable headers; a filter change only redraws the list, so the search field keeps its focus. */
export function bindDesk(root, ctx) {
  C = ctx;
  const redraw = () => {
    const b = root.querySelector('#deskbody');
    if (b) { b.innerHTML = body(b.dataset.page); bindSort(b.dataset.page ? b : root); }
  };
  root.querySelectorAll('[data-f]').forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const [page, key] = el.dataset.f.split(':');
    f(page)[key] = el.value || undefined;
    keep();
    redraw();
  }));
  root.querySelectorAll('[data-print]').forEach(el => el.addEventListener('click', () => window.print()));
  root.querySelectorAll('[data-back]').forEach(el => el.addEventListener('click', () => history.length > 1 ? history.back() : (location.hash = '#/invoices')));
  bindSort(root);
  function bindSort(scope) {
    scope.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => {
      const b = th.closest('#deskbody');
      const page = b?.dataset.page ?? (location.hash.startsWith('#/analytics') ? 'ana' : null);
      if (!page) return;
      const cur = f(page).sort;
      f(page).sort = { k: th.dataset.sort, dir: cur?.k === th.dataset.sort && cur.dir === 'asc' ? 'desc' : 'asc' };
      keep();
      if (b) { b.innerHTML = body(page); bindSort(b); } else ctx.rerender();
    }));
    scope.querySelectorAll('tr[data-row]').forEach(tr => tr.addEventListener('click', e => { if (!e.target.closest('a')) location.hash = tr.dataset.row; }));
  }
}

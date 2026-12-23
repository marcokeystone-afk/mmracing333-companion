// MM Racing 333 companion web app (iPhone, iPad and PC browser). Offline-first: shows the copy stored on the device and syncs through OneDrive.
import * as store from './store.js';
import * as auth from './auth.js';
import * as sync from './sync.js';
import * as cons from './consumables.js';
import * as sw from './stopwatch.js';
import * as desk from './desk.js';
import { trackOf, layoutPicture, guideSection, ownVideosSection } from './tracks.js';
import { Drive } from './graph.js';
import { b64urlToBytes, open as openSealed, inviteKey, normalizeInviteCode } from './crypto.js';
import { t, en, locale, getLang, setLang } from './i18n.js';
import { DUBAI, $, esc, aed, dateOnly, at, todayIso, catClass, eventTitle, hydrate, docName, pct } from './ui.js';

const APP_VERSION = '1.5.2';
/** Defaults of the desktop app (AppSettings): used for pairing with an invitation code, before the device knows the PC's settings. */
const DEFAULT_CLIENT_ID = '17ea7655-70dd-485e-88c7-8559d5b5f6d5';
const DEFAULT_FOLDER = 'MM Racing 333 Companion';
const view = () => $('#view');
const standalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

let state = { cfg: null, bundle: null, signedIn: false, needsSignIn: false, syncing: false, message: null };

// ───────────── Formatting ─────────────
function daysUntil(d) { return Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(todayIso() + 'T00:00:00Z')) / 86400000); }
function countdown(e) {
  if (!e.startDate) return '';
  const n = daysUntil(e.startDate), end = e.endDate ? daysUntil(e.endDate) : n;
  if (n <= 0 && end >= 0) return n === 0 ? t('today') : t('running');
  if (n === 1) return t('tomorrow');
  return n > 0 ? t('in {0} days', n) : '';
}
const dates = e => e.startDate ? (e.endDate && e.endDate !== e.startDate ? `${dateOnly(e.startDate)} – ${dateOnly(e.endDate)}` : dateOnly(e.startDate)) : '–';

// ───────────── Data helpers ─────────────
const S = () => state.bundle?.snapshot;

// ───────────── Finance: the PC sends the figures for every season selection (same engine as the desktop dashboard) ─────────────
const views = () => state.bundle?.finance ?? [];
function scopeLabel(v) {
  if (!v) return t('All seasons');
  if (v.key === 'current') return t('Current season ({0})', v.seasonName);
  if (v.key === 'previous') return t('Previous season ({0})', v.seasonName);
  if (v.key === 'all') return t('All seasons');
  return t('Season {0}', v.seasonName);
}
function view_() {
  const vs = views();
  const key = localStorage.getItem('scope');
  return vs.find(v => v.key === key) ?? vs.find(v => v.isDefault) ?? vs[0] ?? null;
}
function scopeSelect() {
  const vs = views(), cur = view_();
  if (!vs.length) return `<p class="muted small">${esc(t('All seasons'))} – ${esc(t('Update the desktop app to 1.2.4 for the season selection.'))}</p>`;
  return `<label class="scope">${esc(t('Season'))}<select id="scope">${vs.map(v => `<option value="${esc(v.key)}" ${v === cur ? 'selected' : ''}>${esc(scopeLabel(v))}</option>`).join('')}</select></label>`;
}
function bindScope() { $('#scope')?.addEventListener('change', e => { try { localStorage.setItem('scope', e.target.value); } catch { /* private mode */ } route(); }); }
/** "AED 100,000 – 130,000": the owner's expected range, as the PC sends it. */
function rangeShort(min, max) { return `${aed(min).replace(/\.00$/, '')} – ${aed(max).replace(/^AED\s*/, '').replace(/\.00$/, '')}`; }
/** Figures of the selected season, or (older PC version) the old all-seasons summary. */
function money() {
  const v = view_(), m = S()?.summary;
  if (v) return { label: scopeLabel(v), costs: v.operatingAed, budget: v.budgetAed, roundMin: v.roundMinAed, roundMax: v.roundMaxAed, invoiced: v.invoicedAed, paid: v.paidAed, outstanding: v.outstandingAed,
    overdue: v.overdueAed, committed: v.committedAed, payables: v.openPayables };
  return m ? { label: t('All seasons'), costs: m.currentSeasonCostsAed, budget: m.currentSeasonBudgetAed, invoiced: null, paid: null, outstanding: m.outstandingAed,
    overdue: m.overdueAed, committed: m.committedAed, payables: m.openPayables.map(p => ({ ...p, outstandingAed: p.outstandingAed, overdue: p.overdue })) } : null;
}
const circuit = id => S()?.circuits.find(c => c.id === id);
const eventById = id => S()?.events.find(e => e.id === id);
/** Event that is running today, else the closest one within three days (the one to log consumables for). */
function activeEvent() {
  const list = (S()?.events ?? []).filter(e => e.status !== 'Cancelled' && e.startDate);
  const running = list.find(e => daysUntil(e.startDate) <= 0 && daysUntil(e.endDate ?? e.startDate) >= 0);
  if (running) return running;
  const near = list.map(e => ({ e, d: Math.min(Math.abs(daysUntil(e.startDate)), Math.abs(daysUntil(e.endDate ?? e.startDate))) })).filter(x => x.d <= 3).sort((a, b) => a.d - b.d);
  return near[0]?.e ?? null;
}
function upcomingEvents() {
  const today = todayIso();
  return (S()?.events ?? []).filter(e => e.status !== 'Cancelled' && (e.endDate ?? e.startDate ?? '') >= today).sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''));
}

// ───────────── Shell ─────────────
function setTabs() {
  let r = (location.hash.slice(2) || '').split('/')[0];
  if (r === 'doc') r = 'invoices';
  if (r === 'event' || r === 'drive') r = 'calendar';
  if (r === 'odo') r = 'overview';
  document.querySelectorAll('nav.tabs a').forEach(a => a.classList.toggle('active', a.dataset.r === r));
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
}

const stamp = iso => iso ? new Date(iso).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: DUBAI }) : t('never');

function banner() {
  const last = stamp(state.lastTransfer);
  let html = '';
  if (state.needsSignIn) html += `<div class="banner warn">${esc(t('Sign in to Microsoft again to synchronise. Your data stays available.'))}<button class="btn small" id="signin">${esc(t('Sign in with Microsoft'))}</button></div>`;
  else if (!navigator.onLine) html += `<div class="banner">${esc(t('Offline – showing the copy from {0}.', last))}</div>`;
  if (state.updateTo) html += `<div class="banner warn">${esc(t('Version {0} is available (installed: {1}).', state.updateTo, APP_VERSION))}<button class="btn small" id="updatebtn">${esc(t('Install update'))}</button></div>`;
  if (state.message) html += `<div class="banner ${state.message.kind}">${esc(state.message.text)}</div>`;
  const run = sw.running();
  if (run && !location.hash.startsWith('#/drive')) html += `<div class="banner swrun" data-go="#/drive/${run.eventId}">⏱ <b data-swclock>${sw.clock(sw.elapsed(run))}</b> ${esc(t('Driving time running – tap to stop'))}</div>`;
  const unsent = sw.pending();
  if (!run && unsent.length && !location.hash.startsWith('#/drive')) html += `<div class="banner warn" data-go="#/drive/${unsent[0].eventId}">⏱ ${esc(t('{0} stint(s) not yet sent to the PC – tap to send', unsent.length))}</div>`;
  const pub = state.bundle?.publishedUtc;
  if (pub && Date.now() - Date.parse(pub) > 24 * 3600e3) html += `<div class="banner warn">${esc(t('The data is from {0}. The PC has not published newer data since (the MM Racing app must be open on the PC).', stamp(pub)))}</div>`;
  html += `<div class="syncline"><span>${esc(t('Data from PC {0}', stamp(pub)))}<br>${esc(t('Last successful transfer {0}', last))}</span><button class="btn small ghost" id="syncbtn" ${state.syncing ? 'disabled' : ''}>${esc(state.syncing ? t('Synchronising…') : t('Synchronise'))}</button></div>`;
  return html;
}

function bindCommon() {
  $('#signin')?.addEventListener('click', () => auth.signIn(state.cfg.clientId, false));
  $('#syncbtn')?.addEventListener('click', () => doSync(true));
  document.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', () => { location.hash = el.dataset.go; }));
}

// ───────────── Screens ─────────────
function eventCard(e) {
  const c = circuit(e.circuitId);
  return `<button class="card event ${catClass(e.category)}" data-go="#/event/${e.id}">
    <div class="row"><span class="badge ${catClass(e.category)}">${esc(e.category === 'ClubChallengeRound' ? t('Club Challenge') : e.category === 'OwnersClubTrackday' ? 'FOC' : en(e.category))}</span>
    <span class="muted">${esc(countdown(e))}</span></div>
    <div class="title">${esc(eventTitle(e))}</div>
    <div class="muted">${esc(dates(e))}${c ? ' · ' + esc(c.name) : ''}</div>
    ${e.dateVerified ? '' : `<div class="warnline">⚠ ${esc(t('Date not yet verified'))}</div>`}
  </button>`;
}

/** Badge as on the desktop calendar cards: R1 (Lauf 1), FOC or the category. */
function badge(e) {
  if (e.category === 'ClubChallengeRound') return e.roundNumber ? t('R{0}', e.roundNumber) : 'CC';
  return e.category === 'OwnersClubTrackday' ? 'FOC' : en(e.category);
}
/** Short date range as on the desktop cards: "05–06 Nov. 2026". */
function shortDates(e) {
  if (!e.startDate) return t('Date to be confirmed');
  const d = iso => new Date(iso + 'T12:00:00Z'), o = (x, opt) => d(x).toLocaleDateString(locale(), { timeZone: 'UTC', ...opt });
  const s = e.startDate, x = e.endDate ?? s;
  if (x === s) return o(s, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  if (s.slice(0, 7) === x.slice(0, 7)) return `${o(s, { day: '2-digit' })}–${o(x, { day: '2-digit', month: 'short', year: 'numeric' })}`;
  return `${o(s, { day: '2-digit', month: 'short' })} – ${o(x, { day: '2-digit', month: 'short', year: 'numeric' })}`;
}
function isPast(e) { const end = e.endDate ?? e.startDate; return !!end && end < todayIso(); }

/** Calendar card like on the desktop: circuit layout, name, circuit, place, dates, status, budget and actual. Tap opens the event page. */
function calendarCard(e, nextId) {
  const c = circuit(e.circuitId), tr = trackOf(state.bundle, e.circuitId);
  const m = S()?.summary?.eventFinancials?.find(x => x.eventId === e.id);
  const when = e.status === 'Cancelled' ? t('Cancelled') : isPast(e) ? t('Completed') : countdown(e);
  return `<button class="card event calcard ${catClass(e.category)} ${isPast(e) ? 'past' : ''}" data-go="#/event/${e.id}">
    <div class="picwrap">${layoutPicture(tr, c?.name)}<span class="badge ${catClass(e.category)}">${esc(badge(e))}</span>${e.id === nextId ? `<span class="badge next">${esc(t('NEXT'))}</span>` : ''}</div>
    <div class="title">${esc(e.name)}</div>
    <div>${esc(c?.name ?? t('Circuit not set'))}</div>
    <div class="muted small">${esc([c?.city, c?.country].filter(Boolean).join(', '))}</div>
    <div class="row"><strong>${esc(shortDates(e))}</strong><span class="muted">${esc(when)}</span></div>
    <div class="${e.dateVerified ? 'ok' : 'warnline'} small">${e.dateVerified ? '✓ ' + esc(t('Date verified')) : '⚠ ' + esc(t('Date not yet verified'))} <span class="muted">${esc(en(e.status))}</span></div>
    <div class="row money">${m?.expectedMaxAed ? `<span><span class="muted small">${esc(t('Expected'))}</span><br>${esc(rangeShort(m.expectedMinAed, m.expectedMaxAed))}</span>` : `<span><span class="muted small">${esc(t('Budget'))}</span><br>${m?.budgetAed ? aed(m.budgetAed) : '–'}</span>`}<span><span class="muted small">${esc(t('Actual'))}</span><br><span class="${m?.expectedMaxAed && m.actualAed > m.expectedMaxAed ? 'bad' : ''}">${aed(m?.actualAed ?? 0)}</span></span></div>
  </button>`;
}

function renderOverview() {
  const s = S();
  if (!s) return `<div class="card"><p>${esc(t('No data yet. The PC publishes it at its next sync (the MM Racing app must be open).'))}</p></div>`;
  const next = upcomingEvents()[0];
  const active = state.bundle?.proposalsEnabled ? activeEvent() : null;
  const m = money();
  const v = view_();
  const fc = v?.analytics?.forecast;
  const now = new Date().toISOString();
  const sched = s.schedule.filter(i => i.startUtc >= now).slice(0, 5);
  const pay = (m.payables ?? []).slice(0, 6).map(p => `<div class="li" data-go="#/doc/${p.documentId}"><div><div>${esc(docName(p.docType, p.label))}</div><div class="muted">${esc(p.supplier ?? '')}${p.dueDate ? ' · ' + esc(t('due {0}', dateOnly(p.dueDate))) : ''}</div></div><div class="right ${p.overdue ? 'bad' : ''}">${aed(p.outstandingAed)}</div></div>`).join('');
  const warnings = (state.bundle.desk?.warnings ?? []).slice(0, 4).map(w => `<div class="li"><span class="warnline">⚠ ${esc(desk.translateNote(w))}</span></div>`).join('');
  const kpi = (label, value, sub, cls = '') => `<div class="kpi"><div class="label">${esc(label)}</div><div class="value ${cls}">${value}</div>${sub ? `<div class="muted">${sub}</div>` : ''}</div>`;
  return `${heroCard()}
    ${s.demo ? `<div class="banner warn">${esc(t('Demo data'))}</div>` : ''}
    ${active ? `<div class="twin"><button class="btn primary big" data-go="#/drive/${active.id}">⏱ ${esc(t('Driving time'))}<span class="sub">${esc(t('Stopwatch pit exit → pit entry'))}</span></button>
      <button class="btn primary big" data-go="#/new/consumables/${active.id}">🎙 ${esc(t('Record consumables'))}<span class="sub">${esc(eventTitle(active))}</span></button></div>` : ''}
    <div class="cols overview"><div>
    <h2>${esc(t('Next event'))}</h2>
    ${next ? eventCard(next) : `<div class="card muted">${esc(t('No upcoming event'))}</div>`}
    ${sched.length ? `<h2>${esc(t('Upcoming'))}</h2><div class="card list">${sched.map(i => scheduleRow(i)).join('')}</div>` : ''}
    ${pay && state.bundle.desk ? `<div class="wideonly"><h2>${esc(t('Open payables'))}</h2><div class="card list">${pay}</div></div>` : ''}
    </div><div>
    <h2>${esc(t('Dashboard'))} <span class="muted small">· ${esc(m.label)}</span></h2>
    <div class="kpis dash">
      ${kpi(t('Costs'), aed(m.costs), m.budget ? `${esc(t('Budget'))} ${aed(m.budget)}${v?.budgetUtilisationPercent != null ? ` · ${esc(pct(v.budgetUtilisationPercent))}` : ''}` : m.roundMax ? `${esc(t('Expected per round'))} ${esc(rangeShort(m.roundMin, m.roundMax))}` : esc(t('no budget set')))}
      ${kpi(t('Outstanding'), aed(m.outstanding), '')}
      ${kpi(t('Overdue'), aed(m.overdue), '', m.overdue > 0 ? 'bad' : '')}
      ${kpi(t('Committed'), aed(m.committed), '')}
      ${m.paid != null ? kpi(t('Paid'), aed(m.paid), `${esc(t('Invoiced'))} ${aed(m.invoiced)}`) : ''}
      ${fc ? kpi(t('Forecast'), aed(fc.forecastTotalAed), fc.forecastMaxAed ? `${esc(t('Range'))} ${esc(rangeShort(fc.forecastMinAed, fc.forecastMaxAed))} · ${esc(t('projection, not actual'))}` : esc(t('projection, not actual')), fc.budgetAed && fc.forecastTotalAed > fc.budgetAed ? 'bad' : '') : ''}
    </div>
    ${warnings ? `<h2>${esc(t('Notes from the PC'))}</h2><div class="card list">${warnings}</div>` : ''}
    ${odoCard()}
    ${state.bundle.desk ? `<div class="quick">${quickLinks()}</div>` : ''}
    </div></div>`;
}

const SWATCH = [[['black', 'schwarz', 'nero'], '#111111'], [['yellow', 'gelb', 'giallo'], '#F2C230'], [['red', 'rot', 'rosso'], '#C8102E'], [['white', 'weiß', 'weiss', 'bianco'], '#F4F4F4'],
  [['silver', 'silber', 'argento'], '#B8C0C8'], [['blue', 'blau', 'blu'], '#1F4E9C'], [['green', 'grün', 'gruen', 'verde'], '#1E7B45'], [['orange', 'arancio'], '#E87722'],
  [['grey', 'gray', 'grau', 'grigio'], '#6B6F75'], [['gold', 'oro'], '#C9A227']];
/** Same colour words as the desktop livery cards. */
function swatches(scheme) {
  const words = String(scheme ?? '').toLowerCase().split(/[^\p{L}]+/u);
  return [...new Set(words.map(w => SWATCH.find(([ws]) => ws.includes(w))?.[1]).filter(Boolean))].slice(0, 4);
}

/** Top of the desktop dashboard: the car of the season with its livery (owner's own photo), else the crest. */
function heroCard() {
  const h = state.bundle.hero, crest = state.bundle.crestPngBase64;
  if (!h) return crest ? `<div class="hero"><img src="data:image/png;base64,${crest}" alt=""><div><div class="brand">MM RACING 333</div><div class="muted">${esc(state.bundle.deviceName)}</div></div></div>` : '';
  const sw = swatches(h.colourScheme).map(c => `<span class="sw" data-c="${c}"></span>`).join('');
  return `<div class="carhero ${h.photoJpegBase64 ? 'photo' : ''}">
    ${h.photoJpegBase64 ? `<img class="carimg" src="data:image/jpeg;base64,${h.photoJpegBase64}" alt="">` : crest ? `<img class="crest" src="data:image/png;base64,${crest}" alt="">` : ''}
    <div class="carinfo"><div class="brand">MM RACING 333</div>
      <div class="carname">${esc(h.vehicle ?? '')}${h.carNumber ? ` <span class="num">#${esc(h.carNumber)}</span>` : ''}</div>
      <div class="carsub">${h.season ? esc(t('Season {0}', h.season)) : ''}${h.livery ? ` · ${esc(t('Livery: {0}', h.livery))}` : ''} ${sw}</div></div></div>`;
}

/** Links to the views of the desktop modules (on the phone they are not in the tab bar). */
function quickLinks() {
  return [['#/invoices', '🧾', t('Invoices & Payments')], ['#/parts', '🔧', t('Parts & Consumables')], ['#/analytics', '📊', t('Analytics & Reports')], ['#/documents', '📁', t('Document Centre')]]
    .map(([h, i, l]) => `<a class="btn" href="${h}">${i} ${esc(l)}</a>`).join(' ');
}

function scheduleRow(i) {
  const e = eventById(i.eventId), tz = i.timeZoneId || circuit(e?.circuitId)?.timeZoneId || DUBAI;
  return `<div class="li"><div><div>${esc(i.title)}</div><div class="muted">${esc(en(i.type))}${i.location ? ' · ' + esc(i.location) : ''}</div></div>
    <div class="right"><div>${esc(at(i.startUtc, tz))}</div>${tz !== DUBAI ? `<div class="muted">${esc(at(i.startUtc, DUBAI, false))} ${esc(t('Dubai'))}</div>` : ''}</div></div>`;
}

function renderCalendar() {
  // Same as the desktop calendar (1.4.6): only the season chosen in the season selector (default: current season), seasons in
  // order, rounds by date and round number – so a previous season's R4/R5 never stands before this season's R1.
  const v = view_(), seasons = S()?.seasons ?? [];
  const seasonStart = id => seasons.find(x => x.id === id)?.startDate ?? '';
  const ev = [...(S()?.events ?? [])].filter(e => v?.seasonId == null || e.seasonId === v.seasonId)
    .sort((a, b) => seasonStart(a.seasonId).localeCompare(seasonStart(b.seasonId)) || (a.startDate ?? '').localeCompare(b.startDate ?? '') || (a.roundNumber ?? 0) - (b.roundNumber ?? 0));
  const nextId = upcomingEvents()[0]?.id;
  const group = (title, list) => list.length ? `<h2 class="grouphead">${esc(title)}</h2><div class="calgrid">${list.map(e => calendarCard(e, nextId)).join('')}</div>` : '';
  return `<div class="pagehead"><h1>${esc(t('Event Calendar'))}</h1></div>${scopeSelect()}`
    + group(t('Club Challenge'), ev.filter(e => e.category === 'ClubChallengeRound'))
    + group(t('Ferrari Owners Club (FOC) – Trackdays'), ev.filter(e => e.category === 'OwnersClubTrackday'))
    + group(t('Other events'), ev.filter(e => !['ClubChallengeRound', 'OwnersClubTrackday'].includes(e.category)));
}

function consumablesSection(e) {
  const tz = circuit(e.circuitId)?.timeZoneId || DUBAI;
  const logged = (state.bundle?.consumables ?? []).filter(l => l.eventId === e.id && !withdrawing(l.clientRequestId)).map(l => `<div class="li stack"><div>
      <div class="muted">${esc(l.recordedUtc ? at(l.recordedUtc, tz) : dateOnly(l.date))} · ${esc(t('Applied'))}</div>
      <div>${esc(l.items.length ? l.items.map(i => `${i.quantity} × ${cons.itemLabel(i)}`).join(', ') : t('no items recognised'))}</div>
      ${l.transcript ? `<div class="muted small">„${esc(l.transcript)}“</div>` : ''}</div>
      ${l.clientRequestId ? `<div class="status">${delButton(l.clientRequestId)}</div>` : ''}</div>`);
  const waiting = (state.outbox ?? []).filter(o => o.kind === 'LogConsumables' && o.payload.eventId === e.id && !isApplied(o) && !o.withdrawn)
    .map(o => `<div class="li stack"><div><div class="muted">${esc(new Date(o.created).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(o.uploaded ? t('Waiting for approval') : t('Waiting to upload'))}</div>
      <div>${esc(o.summary)}</div></div><div class="status">${delButton(o.clientRequestId)}</div></div>`);
  const rows = [...logged, ...waiting];
  return `<h2>${esc(t('Consumables at the track'))}</h2>
    ${rows.length ? `<div class="card list">${rows.join('')}</div>` : ''}
    ${state.bundle?.proposalsEnabled ? `<button class="btn primary big" data-go="#/new/consumables/${e.id}">🎙 ${esc(t('Record consumables'))}</button>` : ''}`;
}
// ───────────── Technical programme, reports, odometer (1.5.1) ─────────────

const extraOf = id => (state.bundle?.eventExtras ?? []).find(x => x.eventId === id);
const odoOf = () => (state.bundle?.odometer ?? [])[0];
const km = n => n == null ? '–' : `${Number(n).toLocaleString(locale())} km`;

/** Same rows as "Technical programme" on the PC. Tyres come from the tyre sets used at the event (invoices); costs only from invoices. */
function techSection(e, row) {
  const x = extraOf(e.id);
  const sets = x?.tyres ? (x.tyres / 4).toLocaleString(locale(), { maximumFractionDigits: 1 }) : '';
  const tyres = !x?.tyres ? '' : x.tyresFront > 0 && x.tyresFront < x.tyres ? t('{0} + {1} tyres = {2} set(s)', x.tyresFront, x.tyres - x.tyresFront, sets) : t('{0} tyre(s) = {1} set(s)', x.tyres, sets);
  const rows = row(t('Livery'), x?.livery) + row(t('Technical support'), e.technicalSupport) + row(t('Driver coaching'), e.driverCoaching) + row(t('Transportation'), e.transportation)
    + row(t('Tyres & consumables'), e.tyresAndConsumables) + row(t('Tyres used'), tyres) + row(t('Km (odometer)'), x?.kmOdometer != null ? km(x.kmOdometer) : '');
  return `${rows ? `<h2>${esc(t('Technical programme'))}</h2><div class="card list">${rows}</div>` : ''}
    ${state.bundle?.proposalsEnabled ? `<button class="btn" data-go="#/odo/${e.id}">🚗 ${esc(t('Odometer'))}</button>` : ''}`;
}

/** Coach reports and lap analyses stored on the PC; the PC puts a copy into OneDrive and sends the link. */
function reportsSection(e) {
  const docs = (state.bundle?.eventDocs ?? []).filter(d => d.eventId === e.id);
  if (!docs.length) return '';
  return `<h2>${esc(t('Documents'))}</h2><div class="card list">${docs.map(d => `<div class="li"><div><div>${esc(d.title)}</div>
      <div class="muted small">${esc(t(d.kind === 'DriverReport' ? 'Report' : 'Document'))}${d.date ? ' · ' + esc(dateOnly(d.date)) : ''} · ${(d.sizeBytes / 1024 / 1024).toFixed(1)} MB</div></div>
      <div class="right">${d.url ? `<a class="btn small" href="${esc(d.url)}" target="_blank" rel="noopener">${esc(t('Open file'))}</a> <a class="btn small ghost" href="${esc(d.url + (d.url.includes('?') ? '&' : '?') + 'download=1')}" target="_blank" rel="noopener">${esc(t('Download'))}</a>` : `<span class="muted small">${esc(t('only on the PC'))}</span>`}</div></div>`).join('')}</div>`;
}

function odoCard() {
  const o = odoOf();
  if (!o) return '';
  const last = o.readings?.[0];
  return `<h2>🚗 ${esc(t('Odometer'))}</h2><div class="card list" data-go="#/odo"><div class="li"><div><div class="big">${esc(km(o.latestKm))}</div>
    <div class="muted small">${esc(o.vehicle)}${o.latestDate ? ' · ' + esc(dateOnly(o.latestDate)) : ''}${last?.isEstimate ? ' · ' + esc(t('approximate')) : ''}</div></div>
    <div class="right">${state.bundle?.proposalsEnabled ? `<span class="btn small">${esc(t('Enter'))}</span>` : '›'}</div></div></div>`;
}

function renderOdo(eventId) {
  const o = odoOf();
  const ev = eventId ? eventById(+eventId) : (activeEvent() ?? [...(S()?.events ?? [])].filter(isPast).sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))[0]);
  const waiting = (state.outbox ?? []).filter(x => x.kind === 'LogOdometer' && !isApplied(x) && !x.withdrawn)
    .map(x => `<div class="li"><div><div>${esc(x.summary)}</div><div class="muted small">${esc(x.uploaded ? t('Waiting for approval') : t('Waiting to upload'))}</div></div><div class="status">${delButton(x.clientRequestId)}</div></div>`);
  const hist = (o?.readings ?? []).filter(r => !withdrawing(r.clientRequestId)).map(r => `<div class="li"><div><div>${esc(km(r.km))}${r.isEstimate ? ' ≈' : ''} <span class="muted small">${esc(dateOnly(r.date))}</span></div>
      <div class="muted small">${esc([r.kmSincePrevious != null ? t('+{0} km since the previous reading', r.kmSincePrevious.toLocaleString(locale())) : '', r.eventId && eventById(r.eventId) ? eventTitle(eventById(r.eventId)) : '', r.note, r.hasPhoto ? '📷' : '', r.source].filter(Boolean).join(' · '))}</div></div>
      ${r.clientRequestId ? `<div class="status">${delButton(r.clientRequestId)}</div>` : ''}</div>`);
  return `<button class="btn ghost small" data-back>‹ ${esc(t('Back'))}</button>
    <h2>🚗 ${esc(t('Odometer'))}</h2>
    ${state.bundle?.proposalsEnabled ? `<form id="f" class="card form">
    <p class="muted small">${esc(t('Note the odometer after every race weekend. A photo of the display is optional; the PC keeps it with the reading.'))}</p>
    <div class="two"><label>${esc(t('Odometer km'))}<input name="km" inputmode="numeric" required placeholder="${o?.latestKm ?? ''}"></label>
    <label>${esc(t('Date'))}<input type="date" name="date" value="${todayIso()}" required></label></div>
    <label>${esc(t('Event'))}<select name="eventId">${eventOptions(ev?.id)}</select></label>
    <label class="filepick"><span class="btn">📷 ${esc(t('Photo of the display (optional)'))}</span><input type="file" id="odofile" accept="image/*"></label>
    <div id="fileinfo" class="muted"></div>
    <label class="check"><input type="checkbox" name="estimate"> ${esc(t('approximate (check later)'))}</label>
    <label>${esc(t('Note (optional)'))}<input name="note" maxlength="300"></label>
    <button class="btn primary">${esc(t('Save for the PC'))}</button></form>` : ''}
    ${waiting.length ? `<div class="card list">${waiting.join('')}</div>` : ''}
    <h2>${esc(t('History'))}</h2>${hist.length ? `<div class="card list">${hist.join('')}</div>` : `<div class="card muted">${esc(t('No reading yet.'))}</div>`}`;
}

function bindOdo() {
  view().querySelector('[data-back]')?.addEventListener('click', () => history.back());
  const f = $('#f');
  if (!f) return;
  let photo = null;
  $('#odofile').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    photo = null;
    if (!file) { $('#fileinfo').textContent = ''; return; }
    $('#fileinfo').textContent = t('Preparing…');
    try { photo = await prepareUpload(file); $('#fileinfo').textContent = `✓ ${photo.fileName} · ${(photo.size / 1024 / 1024).toFixed(1)} MB`; }
    catch (err) { $('#fileinfo').textContent = t('Could not read the file: {0}', err.message); }
  });
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const value = num(d.km);
    if (!(value >= 0) || value > 1000000 || Math.round(value) !== value) return toast(t('Please fill in: {0}', t('Odometer km')), 'bad');
    const e = d.eventId ? eventById(+d.eventId) : null;
    const payload = { date: d.date, km: value, estimate: !!d.estimate, eventId: e ? e.id : null, note: d.note || null };
    const summary = `${t('Odometer')}: ${km(value)}${d.estimate ? ' ≈' : ''} · ${dateOnly(d.date)}${e ? ' – ' + eventTitle(e) : ''}`;
    await sync.queueProposal('LogOdometer', payload, summary, null, photo ? { fileName: photo.fileName.replace(/^[^.]*/, 'odometer-' + d.date), contentType: photo.contentType, base64: photo.base64 } : null);
    toast(t('Saved. It is sent at the next sync and appears on the PC in Approvals.'), 'ok');
    route();
    doSync(false);
  });
}

// ───────────── Driving time (stopwatch, 1.5) ─────────────

const drivingOf = id => (state.bundle?.driving ?? []).find(d => d.eventId === id);
const hours = s => s ? sw.hm(s) : '–';

/** Timetable vs. driven time and the cost per unit, as calculated on the PC (event's approved costs). */
function drivingFacts(e) {
  const d = drivingOf(e.id);
  if (!d) return '';
  const row = (l, v, sub) => `<div class="li"><div><div class="muted">${esc(l)}</div>${sub ? `<div class="muted small">${esc(sub)}</div>` : ''}</div><span class="right">${esc(v)}</span></div>`;
  return `<div class="card list">
    ${row(t('Timetable (own sessions)'), d.scheduledMinutes ? hours(d.scheduledMinutes * 60) : '–', t('{0} session(s) · {1} day(s)', d.sessions ?? '–', d.trackDays ?? '–'))}
    ${row(t('Actually driven'), d.drivenSeconds ? hours(d.drivenSeconds) : t('not recorded'), d.drivenSeconds ? t('{0} stint(s)', d.stints.length) + (d.drivenSharePercent != null ? ' · ' + t('{0} % of the timetable', Math.round(d.drivenSharePercent)) : '') : '')}
    ${row(t('Cost per session'), aed(d.costPerSession))}
    ${row(t('Cost per track day'), aed(d.costPerTrackDay))}
    ${row(t('Cost per timetable hour'), aed(d.costPerScheduledHour))}
    ${row(t('Cost per driving hour'), d.costPerDrivingHour != null ? aed(d.costPerDrivingHour) : '–', d.drivenSeconds && d.costPerDrivingHour == null && d.drivenSharePercent != null && d.drivenSharePercent < 25 ? t('Recorded driving time is under 25 % of the timetable – probably incomplete, so not calculated.') : t('approved costs of this event {0}', aed(d.costAed)))}
  </div>`;
}

function drivingSection(e) {
  const run = sw.running(), mine = run?.eventId === e.id, unsent = sw.pending(e.id).length;
  const facts = drivingFacts(e);
  if (!facts && !state.bundle?.proposalsEnabled) return '';
  return `<h2>⏱ ${esc(t('Driving time'))}</h2>${facts}
    ${state.bundle?.proposalsEnabled ? `<button class="btn ${mine ? 'danger' : 'primary'} big" data-go="#/drive/${e.id}">⏱ ${mine ? `<span data-swclock>${sw.clock(sw.elapsed(run))}</span> · ${esc(t('Stop'))}` : esc(t('Stopwatch'))}${unsent ? `<span class="sub">${esc(t('{0} stint(s) not yet sent', unsent))}</span>` : ''}</button>` : ''}`;
}

const LABELS = ['Session 1', 'Session 2', 'Session 3', 'Superpole', 'Qualifying', 'Race', 'Test'];

function renderDrive(id) {
  const e = eventById(+id) ?? activeEvent();
  if (!e) return `<div class="card">${esc(t('No event selected.'))}</div>`;
  const tz = circuit(e.circuitId)?.timeZoneId || DUBAI;
  const run = sw.running(), mine = run?.eventId === e.id, other = run && !mine ? eventById(run.eventId) : null;
  const list = sw.pending(e.id);
  const label = mine ? run.label : (state.driveLabel ?? list[list.length - 1]?.label ?? 'Session 1');
  const chips = LABELS.map(l => `<button type="button" class="chip ${l === label ? 'on' : ''}" data-label="${esc(l)}">${esc(t(l))}</button>`).join('');
  const total = list.reduce((a, s) => a + s.seconds, 0);
  const rows = list.map(s => `<div class="li stack"><div><div class="muted">${esc(at(s.startUtc, tz))}–${esc(at(s.endUtc, tz, false))} · ${esc(t(s.label ?? '–'))}</div>
      <label class="inline">${esc(t('Minutes'))} <input type="number" inputmode="decimal" min="1" max="240" step="0.5" value="${Math.round(s.seconds / 30) / 2}" data-min="${esc(s.id)}"></label>
      ${s.seconds > 2 * 3600 ? `<div class="warnline">⚠ ${esc(t('Longer than 2 hours – forgot to stop? Correct the minutes.'))}</div>` : ''}</div>
      <div class="status"><button class="btn small ghost" data-sdel="${esc(s.id)}">${esc(t('Delete'))}</button></div></div>`).join('');
  const waiting = (state.outbox ?? []).filter(o => o.kind === 'LogDrivingTime' && o.payload.eventId === e.id && !isApplied(o) && !o.withdrawn)
    .map(o => `<div class="li stack"><div><div class="muted">${esc(o.uploaded ? t('Waiting for approval') : t('Waiting to upload'))}</div><div>${esc(o.summary)}</div></div><div class="status">${delButton(o.clientRequestId)}</div></div>`);
  const d = drivingOf(e.id);
  const onPc = (d?.stints ?? []).filter(s => !withdrawing(s.clientRequestId)).map(s => `<div class="li"><div><div>${esc(at(s.startUtc, tz))}${s.endUtc ? '–' + esc(at(s.endUtc, tz, false)) : ''}</div>
      <div class="muted">${esc(s.source === 'VBOX' ? [t('VBOX telemetry'), s.note?.replace(/^VBOX /, '')].filter(Boolean).join(' · ') : `${t(s.label ?? '–')} · ${s.source === 'iPhone' ? t('iPhone stopwatch') : t('entered on the PC')}`)}</div></div><span class="right">${esc(hours(s.seconds))}</span></div>`);
  return `<button class="btn ghost small" data-go="#/event/${e.id}">‹ ${esc(eventTitle(e))}</button>
    <h2>⏱ ${esc(t('Driving time'))}</h2>
    ${other ? `<div class="banner warn">${esc(t('The stopwatch is running for {0}.', eventTitle(other)))}</div>` : ''}
    <div class="card center">
      <button type="button" class="rec sw ${mine ? 'on' : ''}" id="swbtn" ${other ? 'disabled' : ''}>
        <span class="swclock" data-swclock>${sw.clock(mine ? sw.elapsed(run) : 0)}</span>
        <small>${esc(mine ? t('Stop – pit entry') : t('Start – pit exit'))}</small></button>
      <div class="chips">${chips}</div>
      ${mine ? `<button type="button" class="btn small ghost" id="swcancel">${esc(t('Started by mistake – discard'))}</button>` : ''}
      <p class="muted small">${esc(t('Start when leaving the pit lane, stop when coming back in. The time keeps running when the iPhone is locked or the app is closed.'))}</p>
    </div>
    ${list.length ? `<h2>${esc(t('Not yet sent'))} <span class="muted small">· ${esc(hours(total))}</span></h2><div class="card list">${rows}</div>
      <button class="btn primary big" id="swsend">${esc(t('Send to the PC ({0} stint(s), {1})', list.length, hours(total)))}</button>` : ''}
    ${waiting.length ? `<h2>${esc(t('Sent'))}</h2><div class="card list">${waiting.join('')}</div>` : ''}
    ${d ? `<h2>${esc(t('On the PC'))}</h2>${drivingFacts(e)}${onPc.length ? `<div class="card list">${onPc.join('')}</div>` : ''}` : ''}`;
}

async function queueStints(eventId, list) {
  if (!list.length) return;
  const e = eventById(eventId);
  const total = list.reduce((a, s) => a + s.seconds, 0);
  const payload = { eventId, stints: list.map(s => ({ startUtc: s.startUtc, endUtc: s.endUtc, seconds: s.seconds, label: s.label })) };
  await sync.queueProposal('LogDrivingTime', payload, `${t('Driving time')} – ${e ? eventTitle(e) : '#' + eventId}: ${sw.hm(total)} (${t('{0} stint(s)', list.length)})`, null);
  sw.forget(list.map(s => s.id));
}

/** Stints of events that are over are sent automatically, so nothing stays forgotten on the phone. */
async function autoSendStints() {
  if (!state.bundle?.proposalsEnabled || sw.running()) return;
  const today = todayIso();
  const byEvent = new Map();
  for (const s of sw.pending()) byEvent.set(s.eventId, [...(byEvent.get(s.eventId) ?? []), s]);
  for (const [id, list] of byEvent) {
    const e = eventById(id);
    if (e && (e.endDate ?? e.startDate ?? today) < today) await queueStints(id, list);
  }
}

function bindDrive(id) {
  const e = eventById(+id) ?? activeEvent();
  if (!e) return;
  view().querySelectorAll('[data-label]').forEach(b => b.addEventListener('click', () => {
    state.driveLabel = b.dataset.label;
    const r = sw.running();
    if (r?.eventId === e.id) { r.label = b.dataset.label; try { localStorage.setItem('mmr-stopwatch', JSON.stringify(r)); } catch { /* private mode */ } }
    route();
  }));
  $('#swbtn')?.addEventListener('click', () => {
    if (sw.running()?.eventId === e.id) {
      const s = sw.stop();
      state.message = s?.discarded ? { text: t('Under 20 seconds – not kept.'), kind: '' } : { text: t('Stint kept: {0}. Send it to the PC when you are done.', sw.hm(s.seconds)), kind: 'ok' };
    } else {
      const list = sw.pending(e.id);
      sw.start(e.id, state.driveLabel ?? list[list.length - 1]?.label ?? 'Session 1');
      state.message = null;
    }
    route();
  });
  $('#swcancel')?.addEventListener('click', () => { sw.cancel(); route(); });
  view().querySelectorAll('[data-min]').forEach(inp => inp.addEventListener('change', () => {
    const m = parseFloat(String(inp.value).replace(',', '.'));
    if (m > 0 && m <= 240) sw.update(inp.dataset.min, { seconds: Math.round(m * 60) });
    route();
  }));
  view().querySelectorAll('[data-sdel]').forEach(b => b.addEventListener('click', () => {
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t('Really delete?'); b.classList.add('danger'); return; }
    sw.remove(b.dataset.sdel); route();
  }));
  $('#swsend')?.addEventListener('click', async () => {
    await queueStints(e.id, sw.pending(e.id));
    state.outbox = (await store.get('outbox')) ?? [];
    toast(t('Saved. It is sent at the next sync and appears on the PC in Approvals.'), 'ok');
    doSync(false);
  });
}

/** True while a withdrawal of this entry is on its way to the PC (or was sent). */
function withdrawing(id) { return !!id && (state.outbox ?? []).some(x => x.kind === 'Withdraw' && x.payload?.clientRequestId === id); }
/** Two taps: "Delete" → "Really delete?" (no browser dialog). */
function delButton(id) { return `<button class="btn small ghost" data-del="${esc(id)}">${esc(t('Delete'))}</button>`; }
function isApplied(o) { return (state.bundle?.proposals ?? []).some(p => p.clientRequestId === o.clientRequestId && p.status !== 'Pending'); }

function renderEvent(id) {
  const e = eventById(+id);
  if (!e) return `<div class="card">–</div>`;
  const s = S(), c = circuit(e.circuitId), tz = c?.timeZoneId || DUBAI;
  const money = s.summary.eventFinancials.find(x => x.eventId === e.id);
  const sched = s.schedule.filter(i => i.eventId === e.id);
  const travel = s.travel.filter(x => x.eventId === e.id);
  const row = (l, v) => v ? `<div class="li"><span class="muted">${esc(l)}</span><span class="right">${esc(v)}</span></div>` : '';
  return `<button class="btn ghost small" data-go="#/calendar">‹ ${esc(t('Back'))}</button>
    <div class="card event ${catClass(e.category)}"><div class="title big">${esc(eventTitle(e))}</div>
      <div class="muted">${esc(dates(e))} · ${esc(en(e.status))} ${esc(countdown(e))}</div>
      <div class="${e.dateVerified ? 'ok' : 'warnline'}">${e.dateVerified ? '✓ ' + esc(t('Date verified')) : '⚠ ' + esc(t('Date not yet verified'))}</div></div>
    ${c ? `<h2>${esc(t('Circuit'))}</h2>${trackOf(state.bundle, c.id)?.layoutImage ? `<div class="card">${layoutPicture(trackOf(state.bundle, c.id), c.name)}${trackOf(state.bundle, c.id).layoutSource ? `<div class="muted small">${esc(t('Source / permission: {0}', trackOf(state.bundle, c.id).layoutSource))}</div>` : ''}</div>` : ''}<div class="card list">${row(t('Circuit'), c.name)}${row('', [c.city, c.country].filter(Boolean).join(', '))}${row(t('Time zone'), c.timeZoneId)}${row(t('Track length'), c.lapLengthKm ? c.lapLengthKm + ' km' : '')}</div>` : ''}
    ${c ? ownVideosSection(trackOf(state.bundle, c.id), e.id) : ''}
    ${sched.length ? `<h2>${esc(t('Schedule'))}</h2><div class="card list">${sched.map(scheduleRow).join('')}</div>` : ''}
    ${drivingSection(e)}
    ${consumablesSection(e)}
    ${money ? `<h2>${esc(t('Money'))}</h2><div class="card list">${money.expectedMaxAed ? row(t('Expected'), rangeShort(money.expectedMinAed, money.expectedMaxAed)) : row(t('Budget'), money.budgetAed ? aed(money.budgetAed) : '–')}${row(t('Actual'), aed(money.actualAed))}${row(t('Committed'), aed(money.committedAed))}${row(t('Outstanding'), aed(money.outstandingAed))}${row(t('Expected final'), aed(money.expectedFinalAed))}</div>` : ''}
    ${travel.length ? `<h2>${esc(t('Travel'))}</h2><div class="card list">${travel.map(travelRow).join('')}</div>` : ''}
    ${techSection(e, row)}
    ${reportsSection(e)}
    <button class="btn" data-go="#/new/invoice/${e.id}">📄 ${esc(t('Upload invoice'))}</button> <button class="btn" data-go="#/new/expense/${e.id}">+ ${esc(t('Record expense'))}</button> <button class="btn" data-go="#/new/travel/${e.id}">+ ${esc(t('Record travel'))}</button>
    ${c ? guideSection(trackOf(state.bundle, c.id), c.name) : ''}`;
}

function travelRow(x) {
  const amount = x.totalAed == null ? '' : aed(x.totalAed);
  return `<div class="li"><div><div>${esc(x.title)}</div><div class="muted">${esc(en(x.type))} · ${esc(en(x.status))}${x.provider ? ' · ' + esc(x.provider) : ''}${x.reference ? ' · ' + esc(x.reference) : ''}</div>
    ${x.fromLocation || x.toLocation ? `<div class="muted">${esc(x.fromLocation ?? '')} → ${esc(x.toLocation ?? '')}</div>` : ''}</div>
    <div class="right"><div>${esc(at(x.startUtc, x.startTimeZoneId))}</div><div class="muted">${esc(amount)}</div></div></div>`;
}

function renderTravel() {
  const all = [...(S()?.travel ?? [])].sort((a, b) => (a.startUtc ?? '').localeCompare(b.startUtc ?? ''));
  if (!all.length) return `<div class="card muted">${esc(t('No travel items yet.'))}</div><button class="btn" data-go="#/new/travel">+ ${esc(t('Record travel'))}</button>`;
  const now = new Date().toISOString();
  const up = all.filter(x => (x.endUtc ?? x.startUtc ?? '9') >= now), past = all.filter(x => !up.includes(x)).reverse();
  return `<button class="btn" data-go="#/new/travel">+ ${esc(t('Record travel'))}</button>
    ${up.length ? `<h2>${esc(t('Upcoming'))}</h2><div class="card list">${up.map(travelRow).join('')}</div>` : ''}
    ${past.length ? `<h2>${esc(t('Past'))}</h2><div class="card list">${past.slice(0, 30).map(travelRow).join('')}</div>` : ''}`;
}

function renderMoney() {
  const s = S();
  if (!s) return '';
  const m = money();
  const seasonName = id => S()?.seasons?.find(x => x.id === id)?.name;
  const pay = m.payables.map(p => `<div class="li stack" ${state.bundle.desk ? `data-go="#/doc/${p.documentId}"` : ''}><div class="row2"><div><div>${esc(docName(p.docType, p.label))}</div>
      <div class="muted">${esc(p.supplier ?? '')}${p.seasonId && seasonName(p.seasonId) ? ' · ' + esc(t('Season {0}', seasonName(p.seasonId))) : ''}${p.dueDate ? ' · ' + esc(t('due {0}', dateOnly(p.dueDate))) : ''}${p.isAdvance ? ' · ' + esc(t('advance / pro forma')) : ''}</div></div>
      <div class="right ${p.overdue ? 'bad' : ''}">${aed(p.outstandingAed)}</div></div>
      ${p.grossAed != null ? `<div class="muted small">${esc(t('Invoice {0} − paid {1} − credit notes {2} = open {3}', aed(p.grossAed), aed(p.paidAed), aed(p.creditedAed), aed(p.outstandingAed)))}</div>` : ''}</div>`).join('');
  const ev = s.summary.eventFinancials.map(f => ({ f, e: eventById(f.eventId) })).filter(x => x.e && (x.f.actualAed || x.f.committedAed || x.f.budgetAed))
    .map(({ f, e }) => `<div class="li" data-go="#/event/${e.id}"><div>${esc(eventTitle(e))}</div><div class="right">${aed(f.expectedFinalAed)}<div class="muted">${f.expectedMaxAed ? `${esc(t('Expected'))} ${esc(rangeShort(f.expectedMinAed, f.expectedMaxAed))}` : `${esc(t('Budget'))} ${f.budgetAed ? aed(f.budgetAed) : '–'}`}</div></div></div>`).join('');
  return `${scopeSelect()}
    <div class="kpis">
      <div class="kpi"><div class="label">${esc(t('Costs'))}</div><div class="value">${aed(m.costs)}</div><div class="muted">${esc(t('Budget'))} ${aed(m.budget)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Committed'))}</div><div class="value">${aed(m.committed)}</div></div>
      ${m.invoiced != null ? `<div class="kpi"><div class="label">${esc(t('Invoiced'))}</div><div class="value">${aed(m.invoiced)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Paid'))}</div><div class="value">${aed(m.paid)}</div></div>` : ''}
      <div class="kpi"><div class="label">${esc(t('Outstanding'))}</div><div class="value">${aed(m.outstanding)}</div></div>
      <div class="kpi"><div class="label">${esc(t('Overdue'))}</div><div class="value ${m.overdue > 0 ? 'bad' : ''}">${aed(m.overdue)}</div></div></div>
    <p class="muted small">${esc(t('Same figures as the desktop dashboard with the same season selected. Calculated on the PC.'))}</p>
    ${state.bundle.desk ? `<div class="quick">${quickLinks()}</div>` : ''}
    ${pay ? `<h2>${esc(t('Open payables'))}</h2><div class="card list">${pay}</div>` : `<div class="card muted">${esc(t('No open invoices in this selection.'))}</div>`}
    ${ev ? `<h2>${esc(t('Event financials'))}</h2><div class="card list">${ev}</div>` : ''}`;
}

async function renderProposals() {
  const outbox = (await store.get('outbox')) ?? [];
  const receipts = (await store.get('receipts')) ?? {};
  const fromPc = new Map((state.bundle?.proposals ?? []).map(p => [p.clientRequestId, p]));
  const statusText = { Pending: 'Waiting for approval', Applied: 'Applied', Rejected: 'Rejected', Expired: 'Expired', Failed: 'Failed' };
  const withdrawals = new Map(outbox.filter(o => o.kind === 'Withdraw').map(o => [o.payload?.clientRequestId, o]));
  const withdrawText = { Withdrawn: 'Withdrawn', Deleted: 'Deleted', Refused: 'Cannot be deleted here', NotFound: 'Withdrawn', Rejected: 'Withdrawn' };
  const uploads = new Map((state.bundle?.uploads ?? []).map(u => [u.clientRequestId, u]));
  const uploadText = { InReview: 'In review on the PC (Invoices)', Approved: 'Approved', Rejected: 'Rejected' };
  const rows = [...outbox].reverse().filter(o => o.kind !== 'Withdraw').map(o => {
    const isUpload = o.kind === 'UploadDocument';
    let pc = fromPc.get(o.clientRequestId);
    const r = receipts[o.clientRequestId];
    const w = withdrawals.get(o.clientRequestId), wr = w ? receipts[w.clientRequestId] : null;
    const accepted = r && (r.result.changeRequestId || (isUpload && r.result.documentId));
    let st = !o.uploaded ? t('Waiting to upload') : pc ? t(statusText[pc.status] ?? pc.status) : r ? (accepted ? t(isUpload ? 'In review on the PC (Invoices)' : 'Waiting for approval') : t('Refused')) : t('In OneDrive – waiting for the PC');
    let cls = pc?.status === 'Applied' ? 'ok' : pc?.status === 'Rejected' || (r && !accepted) ? 'bad' : 'muted';
    let note = pc?.note || (r && !accepted ? r.result.message : '');
    if (isUpload) {
      const u = uploads.get(o.clientRequestId);
      if (u) {
        st = t(uploadText[u.status] ?? u.status); cls = u.status === 'Approved' ? 'ok' : u.status === 'Rejected' ? 'bad' : 'muted';
        pc = { status: u.status === 'InReview' ? 'Pending' : u.status === 'Approved' ? 'Applied' : 'Rejected' };
        note = [u.label, u.grossAmount ? `${u.currency} ${Number(u.grossAmount).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : ''].filter(Boolean).join(' · ');
      } else if (r?.result.status === 'Duplicate') { st = t('Already on the PC'); cls = 'muted'; note = r.result.message; }
      const diffs = (r?.result.findings ?? []).filter(f => f.includes('CONSUMABLES_LOG')).map(f => f.replace(/^\w+ CONSUMABLES_LOG: /, ''));
      if (diffs.length && (!u || u.status === 'InReview')) note = [note, t('Differences to your consumables log: {0}', diffs.join('; '))].filter(Boolean).join(' · ');
    }
    if (w) {
      st = wr ? t(withdrawText[wr.result.status] ?? wr.result.status) : t('Being deleted – with the next sync');
      cls = wr?.result.status === 'Refused' ? 'bad' : 'muted';
      note = wr?.result.status === 'Refused' ? t('Already applied on the PC. Expenses, travel and payments are corrected on the PC.') : '';
    }
    // Deletable: not yet sent, waiting on the PC, or an applied consumables note. Applied money/travel records are corrected on the PC.
    const canDelete = !w && (!o.uploaded || !pc || pc.status === 'Pending' || (pc.status === 'Applied' && ['LogConsumables', 'LogDrivingTime'].includes(o.kind)));
    // Finished without effect (rejected, expired, failed, refused, withdrawn, duplicate): only removed from this list; the PC keeps its record.
    const finished = (pc && ['Rejected', 'Expired', 'Failed'].includes(pc.status)) || (r && !accepted) || r?.result.status === 'Duplicate' || (wr && wr.result.status !== 'Refused');
    const hideBtn = finished ? `<button class="btn small ghost" data-hide="${esc(o.clientRequestId)}">${esc(t('Remove from list'))}</button>` : '';
    return `<div class="li stack"><div><div>${esc(o.summary)}</div><div class="muted">${esc(new Date(o.created).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))}</div>
      ${note ? `<div class="muted">${esc(note)}</div>` : ''}</div>
      <div class="status"><span class="${cls}">${esc(st)}</span>${finished ? hideBtn : canDelete ? delButton(o.clientRequestId) : ''}</div></div>`;
  }).join('');
  return `${state.bundle && !state.bundle.proposalsEnabled ? `<div class="banner warn">${esc(t('Proposals are switched off on the PC (Settings → Companion app).'))}</div>` : ''}
    <p class="muted">${esc(t('Changes are only proposals: nothing is changed until you approve them on the PC.'))}</p>
    <button class="btn primary" data-go="#/new/consumables${activeEvent() ? '/' + activeEvent().id : ''}">🎙 ${esc(t('Record consumables'))}</button>
    <button class="btn primary" data-go="#/new/invoice${activeEvent() ? '/' + activeEvent().id : ''}">📄 ${esc(t('Upload invoice'))}</button>
    <button class="btn" data-go="#/new/expense">+ ${esc(t('Record expense'))}</button> <button class="btn" data-go="#/new/travel">+ ${esc(t('Record travel'))}</button>
    <div class="card list">${rows || `<div class="muted">${esc(t('Nothing proposed yet.'))}</div>`}</div>`;
}

const CATS = ['Travel', 'Accommodation', 'Hospitality', 'Fuel', 'Transportation', 'Tyres', 'SpareParts', 'OtherConsumables', 'Labour', 'Equipment', 'ParticipationFee', 'Storage', 'Other'];
const TRAVEL_TYPES = ['Flight', 'Hotel', 'AirportTransfer', 'HotelTransfer', 'CircuitTransfer', 'RentalCar', 'Chauffeur', 'VehicleTransport', 'Meal', 'WelcomeDinner', 'Hospitality', 'Parking', 'Visa', 'Other'];
const CURRENCIES = ['AED', 'BHD', 'SAR', 'QAR', 'KWD', 'OMR', 'EUR', 'USD', 'GBP', 'CHF'];
const PEGGED = { AED: 1, USD: 3.6725, SAR: 0.9793, QAR: 1.0089, BHD: 9.7686, OMR: 9.5385 };

function eventOptions(selected) {
  const list = [...(S()?.events ?? [])].sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
  const def = selected ?? upcomingEvents()[0]?.id;
  return `<option value="">– ${esc(t('none'))} –</option>` + list.map(e => `<option value="${e.id}" ${e.id === +def ? 'selected' : ''}>${esc(eventTitle(e))} (${esc(e.startDate ?? '')})</option>`).join('');
}
const opt = (v, label, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(label)}</option>`;
function zones() {
  return [...new Set([DUBAI, ...(S()?.circuits ?? []).map(c => c.timeZoneId), 'Asia/Bahrain', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Muscat', 'Europe/Rome', 'Europe/Berlin', 'Europe/London'].filter(Boolean))];
}

function renderConsumables() {
  const d = cons.draft;
  const recBtn = d.recording
    ? `<button type="button" class="rec on" id="rec"><span class="dot"></span><span id="rect">${cons.mmss(d.seconds)}</span><small>${esc(t('Tap to stop'))}</small></button>`
    : `<button type="button" class="rec" id="rec" ${cons.supported() ? '' : 'disabled'}><span class="mic">🎙</span><small>${esc(d.audio ? t('Record again') : t('Tap and speak'))}</small></button>`;
  const quick = cons.QUICK.map(q => {
    const n = d.counts[q.id] || 0;
    return `<div class="qrow ${n ? 'on' : ''}"><span>${esc(t(q.label))}</span><span class="step"><button type="button" class="btn small ghost" data-dec="${q.id}" ${n ? '' : 'disabled'}>−</button><b>${n}</b><button type="button" class="btn small ghost" data-inc="${q.id}">+</button></span></div>`;
  }).join('');
  return `<h2>🎙 ${esc(t('Record consumables'))}</h2>
    <form id="f" class="card form">
      <label>${esc(t('Event'))}<select name="eventId" id="cev">${eventOptions(d.eventId)}</select></label>
      <p class="muted small">${esc(t('Say what was changed or used, e.g. “two sets of slicks, new brake pads at the front”. Works offline – it is sent at the next sync and checked by you on the PC.'))}</p>
      <div class="center">${recBtn}</div>
      ${cons.supported() ? '' : `<p class="warnline">${esc(t('Voice recording is not available here. Use the microphone key of the keyboard in the text field instead.'))}</p>`}
      ${d.audio ? `<div class="audio"><audio controls src="${d.audio.url}"></audio><button type="button" class="btn small ghost" id="discard">${esc(t('Delete recording'))}</button></div>` : ''}
      <label>${esc(t('Or type / dictate (microphone key on the keyboard)'))}<textarea name="text" id="ctext" rows="3" maxlength="1000">${esc(d.text)}</textarea></label>
      <details ${Object.values(d.counts).some(Boolean) ? 'open' : ''}><summary>${esc(t('Quick count (optional)'))}</summary>${quick}</details>
      <button class="btn primary">${esc(t('Save'))}</button> <button type="button" class="btn ghost" id="cancel">${esc(t('Cancel'))}</button>
    </form>`;
}

function bindConsumables() {
  const d = cons.draft, f = $('#f');
  $('#cev').addEventListener('change', e => { d.eventId = e.target.value ? +e.target.value : null; });
  $('#ctext').addEventListener('input', e => { d.text = e.target.value; });
  $('#cancel').addEventListener('click', () => { cons.stopRecording(); cons.reset(null); history.back(); });
  $('#discard')?.addEventListener('click', () => { cons.discardAudio(); route(); });
  view().querySelectorAll('[data-inc]').forEach(b => b.addEventListener('click', () => { d.counts[b.dataset.inc] = (d.counts[b.dataset.inc] || 0) + 1; route(); }));
  view().querySelectorAll('[data-dec]').forEach(b => b.addEventListener('click', () => { d.counts[b.dataset.dec] = Math.max(0, (d.counts[b.dataset.dec] || 0) - 1); route(); }));
  $('#rec').addEventListener('click', async () => {
    if (d.recording) { cons.stopRecording(); return; }
    try {
      cons.discardAudio();
      await cons.startRecording(s => { const el = $('#rect'); if (el) el.textContent = cons.mmss(s); }, () => route());
      route();
    } catch (e) { toast(t('The microphone could not be started ({0}). Allow microphone access for this app in the iPhone settings.', e.message || e.name), 'bad'); }
  });
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (d.recording) cons.stopRecording();
    if (!d.eventId) return toast(t('Please fill in: {0}', t('Event')), 'bad');
    const its = cons.items();
    if (!d.audio && !d.text.trim() && !its.length) return toast(t('Record a voice note, type a text or count at least one item.'), 'bad');
    const e = eventById(d.eventId);
    const tz = circuit(e?.circuitId)?.timeZoneId || DUBAI;
    const payload = { eventId: d.eventId, date: new Date().toLocaleDateString('en-CA', { timeZone: tz }), recordedUtc: new Date().toISOString(),
      text: d.text.trim() || null, items: its };
    const attachment = d.audio ? { fileName: `voice-note-${Date.now()}${d.audio.ext}`, contentType: d.audio.type, base64: await cons.audioBase64(d.audio.blob) } : null;
    const summary = `${t('Consumables')} – ${e ? eventTitle(e) : '#' + d.eventId}: ${cons.summary(d.audio?.seconds, its, d.text.trim())}`;
    await sync.queueProposal('LogConsumables', payload, summary, null, attachment, d.audio?.seconds ?? null);
    cons.reset(null);
    toast(t('Saved. It is sent at the next sync and appears on the PC in Approvals.'), 'ok');
    location.hash = `#/event/${payload.eventId}`;
    doSync(false);
  });
}

function renderNew(kind, eventId) {
  if (kind === 'consumables') return renderConsumables();
  if (kind === 'invoice') return `<h2>📄 ${esc(t('Upload invoice'))}</h2><form id="f" class="card form">
    <p class="muted small">${esc(t('Photo or PDF of an invoice or receipt. The PC reads it, compares it with your consumables log and puts it into Invoices for your review.'))}</p>
    <label class="filepick"><span class="btn primary big">📷 ${esc(t('Take photo or choose file'))}</span><input type="file" name="file" id="invfile" accept="image/*,application/pdf"></label>
    <div id="fileinfo" class="muted"></div>
    <label>${esc(t('Event'))}<select name="eventId">${eventOptions(eventId)}</select></label>
    <label>${esc(t('Note (optional)'))}<input name="note" maxlength="300"></label>
    <button class="btn primary" id="send" disabled>${esc(t('Save for upload'))}</button> <button type="button" class="btn ghost" id="cancel">${esc(t('Cancel'))}</button></form>`;
  const ev = eventId ? eventById(+eventId) : null;
  const tz = circuit(ev?.circuitId)?.timeZoneId || DUBAI;
  if (kind === 'expense') return `<h2>${esc(t('Record expense'))}</h2><form id="f" class="card form">
    <label>${esc(t('Description'))}<input name="description" required maxlength="200"></label>
    <label>${esc(t('Category'))}<select name="category">${CATS.map(c => opt(c, en(c), 'Travel')).join('')}</select></label>
    <div class="two"><label>${esc(t('Amount (incl. VAT)'))}<input name="grossAmount" inputmode="decimal" required></label>
    <label>${esc(t('Currency'))}<select name="currency">${CURRENCIES.map(c => opt(c, c, ev && tz === 'Asia/Bahrain' ? 'BHD' : 'AED')).join('')}</select></label></div>
    <label id="fxl">${esc(t('AED per 1 unit'))}<input name="fxRateToAed" inputmode="decimal"></label>
    <label>${esc(t('Date'))}<input type="date" name="date" value="${todayIso()}" required></label>
    <label>${esc(t('Event'))}<select name="eventId">${eventOptions(eventId)}</select></label>
    <label>${esc(t('Supplier (optional)'))}<input name="supplier" maxlength="120"></label>
    <div class="two"><label class="check"><input type="checkbox" name="alreadyPaid" checked> ${esc(t('Already paid'))}</label>
    <label>${esc(t('Payment method'))}<select name="paymentMethod">${['Card', 'Cash', 'Bank transfer'].map(c => opt(c, t(c), 'Card')).join('')}</select></label></div>
    <label>${esc(t('Note for approval (optional)'))}<input name="rationale" maxlength="300"></label>
    <button class="btn primary">${esc(t('Save as proposal'))}</button> <button type="button" class="btn ghost" id="cancel">${esc(t('Cancel'))}</button></form>`;
  return `<h2>${esc(t('Record travel'))}</h2><form id="f" class="card form">
    <div class="two"><label>${esc(t('Type'))}<select name="type">${TRAVEL_TYPES.map(c => opt(c, en(c), 'Flight')).join('')}</select></label>
    <label>${esc(t('Status'))}<select name="status">${['Booked', 'Confirmed', 'Planned'].map(c => opt(c, en(c), 'Booked')).join('')}</select></label></div>
    <label>${esc(t('Title'))}<input name="title" required maxlength="200" placeholder="EK 123 DXB–BAH"></label>
    <div class="two"><label>${esc(t('Provider'))}<input name="provider"></label><label>${esc(t('Flight no. / reference'))}<input name="reference"></label></div>
    <label>${esc(t('Booking reference'))}<input name="bookingReference"></label>
    <div class="two"><label>${esc(t('From'))}<input name="fromLocation"></label><label>${esc(t('To'))}<input name="toLocation"></label></div>
    <div class="two"><label>${esc(t('Start (local time)'))}<input type="datetime-local" name="startLocal" required></label>
    <label>${esc(t('Time zone'))}<select name="startTimeZone">${zones().map(z => opt(z, z, DUBAI)).join('')}</select></label></div>
    <div class="two"><label>${esc(t('End (local time)'))}<input type="datetime-local" name="endLocal"></label>
    <label>${esc(t('Time zone'))}<select name="endTimeZone">${zones().map(z => opt(z, z, tz)).join('')}</select></label></div>
    <label>${esc(t('Event'))}<select name="eventId">${eventOptions(eventId)}</select></label>
    <div class="two"><label>${esc(t('Total cost'))}<input name="totalCost" inputmode="decimal"></label>
    <label>${esc(t('Currency'))}<select name="currency">${CURRENCIES.map(c => opt(c, c, 'AED')).join('')}</select></label></div>
    <label>${esc(t('Notes'))}<input name="notes" maxlength="500"></label>
    <button class="btn primary">${esc(t('Save as proposal'))}</button> <button type="button" class="btn ghost" id="cancel">${esc(t('Cancel'))}</button></form>`;
}

const num = v => { if (v == null || String(v).trim() === '') return null; const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

/** Photos are scaled down to JPEG (max. 2400 px) so they upload quickly and stay readable for OCR; PDFs are sent as they are. */
async function prepareUpload(file) {
  const MAX = 6 * 1024 * 1024;
  const toB64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const base = (file.name || 'invoice').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'invoice';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX) throw new Error(t('The PDF is larger than 6 MB.'));
    return { fileName: base + '.pdf', contentType: 'application/pdf', base64: toB64(await file.arrayBuffer()), size: file.size };
  }
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  let q = 0.85, blob;
  do { blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q)); q -= 0.15; } while (blob.size > MAX && q > 0.3);
  if (blob.size > MAX) throw new Error(t('The photo is too large.'));
  return { fileName: base + '.jpg', contentType: 'image/jpeg', base64: toB64(await blob.arrayBuffer()), size: blob.size };
}

function bindInvoice() {
  const f = $('#f');
  let prepared = null;
  $('#cancel').addEventListener('click', () => history.back());
  $('#invfile').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    prepared = null; $('#send').disabled = true;
    if (!file) { $('#fileinfo').textContent = ''; return; }
    $('#fileinfo').textContent = t('Preparing…');
    try {
      prepared = await prepareUpload(file);
      $('#fileinfo').textContent = `✓ ${prepared.fileName} · ${(prepared.size / 1024 / 1024).toFixed(1)} MB`;
      $('#send').disabled = false;
    } catch (err) { $('#fileinfo').textContent = t('Could not read the file: {0}', err.message); }
  });
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!prepared) return toast(t('Please take a photo or choose a file first.'), 'bad');
    const d = Object.fromEntries(new FormData(f));
    const e = d.eventId ? eventById(+d.eventId) : null;
    const summary = `${t('Invoice')}: ${prepared.fileName}${e ? ' – ' + eventTitle(e) : ''}`;
    await sync.queueProposal('UploadDocument', { eventId: e ? e.id : null, note: d.note || null }, summary, null,
      { fileName: prepared.fileName, contentType: prepared.contentType, base64: prepared.base64 });
    toast(t('Saved. It is sent at the next sync and appears on the PC in Invoices.'), 'ok');
    location.hash = '#/proposals';
    doSync(false);
  });
}

function bindNew(kind) {
  if (kind === 'invoice') return bindInvoice();
  const f = $('#f');
  const fx = () => { const c = f.currency.value; const l = $('#fxl'); if (l) { l.style.display = c === 'AED' ? 'none' : ''; if (PEGGED[c] && !f.fxRateToAed.value) f.fxRateToAed.value = PEGGED[c]; } };
  if (kind === 'expense') { f.currency.addEventListener('change', () => { f.fxRateToAed.value = ''; fx(); }); fx(); }
  $('#cancel').addEventListener('click', () => history.back());
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    let payload, summary;
    if (kind === 'expense') {
      const amount = num(d.grossAmount), rate = d.currency === 'AED' ? null : num(d.fxRateToAed);
      const missing = [!d.description && t('Description'), !(amount > 0) && t('Amount (incl. VAT)'), d.currency !== 'AED' && !(rate > 0) && t('AED per 1 unit')].filter(Boolean);
      if (missing.length) return toast(t('Please fill in: {0}', missing.join(', ')), 'bad');
      payload = { description: d.description, category: d.category, grossAmount: amount, currency: d.currency, fxRateToAed: rate, date: d.date,
        supplier: d.supplier || null, createSupplierIfMissing: !!d.supplier, eventId: d.eventId ? +d.eventId : null, alreadyPaid: !!d.alreadyPaid, paymentMethod: d.alreadyPaid ? d.paymentMethod : null };
      summary = `${t('Expense')} (${en(d.category)}): ${d.description} – ${d.currency} ${amount.toFixed(2)}`;
    } else {
      const cost = num(d.totalCost);
      if (!d.title || !d.startLocal) return toast(t('Please fill in: {0}', [!d.title && t('Title'), !d.startLocal && t('Start (local time)')].filter(Boolean).join(', ')), 'bad');
      if (Number.isNaN(cost)) return toast(t('Please fill in: {0}', t('Total cost')), 'bad');
      payload = { type: d.type, status: d.status, title: d.title, provider: d.provider || null, reference: d.reference || null, bookingReference: d.bookingReference || null,
        fromLocation: d.fromLocation || null, toLocation: d.toLocation || null, startLocal: d.startLocal, startTimeZone: d.startTimeZone,
        endLocal: d.endLocal || null, endTimeZone: d.endLocal ? d.endTimeZone : null, eventId: d.eventId ? +d.eventId : null,
        totalCost: cost, currency: cost != null ? d.currency : null, fxRateToAed: cost != null && d.currency !== 'AED' ? (PEGGED[d.currency] ?? null) : null, notes: d.notes || null };
      summary = `${en(d.type)}: ${d.title} · ${d.startLocal.replace('T', ' ')}`;
    }
    await sync.queueProposal(kind === 'expense' ? 'AddExpense' : 'UpsertTravelItem', payload, summary, d.rationale);
    toast(t('Saved. It is sent at the next sync and appears on the PC in Approvals.'), 'ok');
    location.hash = '#/proposals';
    doSync(false);
  });
}

async function renderSettings() {
  const acc = await auth.account();
  return `<div class="card list">
    <div class="li"><span class="muted">${esc(t('Device'))}</span><span class="right">${esc(state.cfg.name)} (#${state.cfg.deviceId})</span></div>
    <div class="li"><span class="muted">${esc(t('Microsoft account'))}</span><span class="right">${esc(acc ?? '–')}</span></div>
    <div class="li"><span class="muted">${esc(t('OneDrive folder'))}</span><span class="right">${esc(state.cfg.folder)}</span></div>
    <div class="li"><span class="muted">${esc(t('Language'))}</span><span class="right"><select id="lang">${opt('de', 'Deutsch', getLang())}${opt('en', 'English', getLang())}</select></span></div>
    <div class="li"><span class="muted">${esc(t('Data from PC'))}</span><span class="right">${esc(stamp(state.bundle?.publishedUtc))}</span></div>
    <div class="li"><span class="muted">${esc(t('Last successful transfer'))}</span><span class="right">${esc(stamp(state.lastTransfer))}</span></div>
    <div class="li"><span class="muted">Version</span><span class="right">${APP_VERSION}</span></div></div>
    <button class="btn" id="fullsync">⟳ ${esc(t('Force full sync'))}</button>
    <p class="muted small">${esc(t('Deletes the copy on this device and downloads all data from OneDrive again. Proposals not yet sent are kept.'))}</p>
    <button class="btn" id="signin2">${esc(t('Sign in with Microsoft'))}</button> <button class="btn ghost" id="signout">${esc(t('Sign out'))}</button>
    <p><button class="btn danger" id="unpair">${esc(t('Unpair and delete all data on this device'))}</button></p>
    <p class="muted small">${esc(t('Unofficial private team software – not a Ferrari product.'))}</p>`;
}

function bindSettings() {
  $('#lang').addEventListener('change', e => { setLang(e.target.value); route(); });
  $('#fullsync').addEventListener('click', () => doSync(true, true));
  $('#signin2').addEventListener('click', () => auth.signIn(state.cfg.clientId, true));
  $('#signout').addEventListener('click', async () => { await auth.signOut(); state.needsSignIn = true; route(); });
  $('#unpair').addEventListener('click', async () => { if (confirm(t('Delete all MM Racing data on this device? Proposals not yet sent are lost.'))) { await store.clear(); location.hash = ''; location.reload(); } });
}

// ───────────── Pairing ─────────────
function parsePairing(text) {
  const i = text.indexOf('pair=');
  if (i < 0) return null;
  const p = new URLSearchParams(text.slice(text.lastIndexOf('#', i) + 1 || i));
  try {
    const key = p.get('pair');
    if (b64urlToBytes(key).length !== 32 || !p.get('cid') || !(+p.get('d') > 0)) return null;
    return { key, deviceId: +p.get('d'), clientId: p.get('cid'), name: p.get('n') || 'iPhone', folder: p.get('f') || 'MM Racing 333 Companion', raw: text.slice(i) };
  } catch { return null; }
}

function renderWelcome(message) {
  return `<div class="welcome">
    ${message ? `<div class="banner bad">${esc(message)}</div>` : ''}
    <div class="card"><h2>${esc(t('Welcome'))}</h2><div class="brand">MM RACING 333</div>
      <p class="muted">${esc(t('Pair this browser once with the MM Racing app on your PC. Your data stays encrypted in your OneDrive.'))}</p></div>
    <div class="cols">
    <div class="card"><h2>🔑 ${esc(t('Pair with invitation code'))}</h2>
      <p class="muted small">${esc(t('For a PC or tablet: on the PC open Settings → Companion app → Invite another PC or tablet. Then sign in here with the same Microsoft account and enter the code.'))}</p>
      <form id="if" class="form"><label>${esc(t('Invitation code'))}<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX" maxlength="14" required></label>
        <details><summary>${esc(t('Other OneDrive folder'))}</summary><label>${esc(t('OneDrive folder'))}<input name="folder" value="${esc(DEFAULT_FOLDER)}"></label></details>
        <button class="btn primary">${esc(t('Continue: sign in with Microsoft'))}</button></form></div>
    <div class="card"><h2>📷 ${esc(t('Pair with QR code'))}</h2>
      <p class="muted small">${esc(t('For iPhone and iPad: on the PC open Settings → Companion app → Show QR code and scan it with the camera.'))}</p>
      <button class="btn" id="paste">${esc(t('Paste pairing'))}</button>
      <form id="pf" class="form"><label>${esc(t('or paste the pairing link here'))}<textarea name="link" rows="3"></textarea></label><button class="btn">${esc(t('Pair'))}</button></form></div>
    </div>
    <p class="muted small">${esc(t('Only pair your own devices. On a shared computer use Settings → Unpair when you are done.'))}</p></div>`;
}

/** Pairing with an invitation code (1.3): sign in to OneDrive first, then find the invitation the code opens. */
async function startInvite(code, folder) {
  if (normalizeInviteCode(code).length !== 10) return toastWelcome(t('The invitation code has 10 characters, e.g. 7KQ2M-XW9PA.'));
  await store.set('pendingInvite', { code: normalizeInviteCode(code), folder: (folder || DEFAULT_FOLDER).trim(), created: Date.now() });
  await auth.signIn(DEFAULT_CLIENT_ID, true);
}

async function claimInvite(pending) {
  const drive = new Drive(() => auth.accessToken(DEFAULT_CLIENT_ID), pending.folder);
  const files = (await drive.list('invites')).filter(f => f.name.endsWith('.json'));
  for (const f of files) {
    let inv;
    try { inv = JSON.parse(await drive.readText(`invites/${f.name}`)); } catch { continue; }
    if (inv?.format !== 'mmracing333.invite' || Date.parse(inv.expiresUtc) < Date.now()) continue;
    try {
      const key = await inviteKey(pending.code, inv.salt, inv.iterations);
      const fragment = await openSealed(inv.sealed, key, 'invite');
      const p = parsePairing('#' + fragment);
      if (!p) continue;
      try { await drive.remove(f); } catch { /* the PC removes it when it expires */ }
      return p;
    } catch { /* another invitation or a wrong code */ }
  }
  return null;
}

function toastWelcome(text) { document.body.classList.add('bare'); view().innerHTML = renderWelcome(text); bindWelcome(); }

/** After the Microsoft sign-in of an invitation: pair, or explain what went wrong. Returns true when paired. */
async function finishInvite() {
  const pending = await store.get('pendingInvite');
  if (!pending) return false;
  view().innerHTML = `<div class="card center muted">${esc(t('Looking for the invitation in your OneDrive…'))}</div>`;
  try {
    await auth.handleRedirect(DEFAULT_CLIENT_ID);
    if (!(await store.get('auth'))) { await store.del('pendingInvite'); return false; }
    const p = await claimInvite(pending);
    await store.del('pendingInvite');
    if (!p) { toastWelcome(t('No valid invitation for this code in the OneDrive of {0}. Check the code and the account (same as on the PC), or create a new invitation on the PC.', (await auth.account()) ?? '–')); return true; }
    if (p.clientId !== DEFAULT_CLIENT_ID) await auth.signOut(); // signed in for another app registration: sign in again for the PC's
    await acceptPairing(p);
    state.message = { text: t('Paired with {0}.', p.name), kind: 'ok' };
    await start();
    return true;
  } catch (e) {
    await store.del('pendingInvite');
    toastWelcome(e.name === 'DriveError' ? t('Sync failed: {0}', await driveHint(e)) : e.message);
    return true;
  }
}

async function acceptPairing(p) {
  if (!p) return toast(t('This pairing link is not valid.'), 'bad');
  const old = await store.get('config');
  if (old && (old.deviceId !== p.deviceId || old.key !== p.key)) await store.clear();
  const { raw, ...cfg } = p;
  await store.set('config', cfg);
  state.cfg = cfg;
  return cfg;
}

function bindWelcome() {
  $('#if').addEventListener('submit', async e => { e.preventDefault(); const fd = new FormData(e.target); await startInvite(fd.get('code'), fd.get('folder')); });
  $('#paste').addEventListener('click', async () => {
    try { const p = parsePairing(await navigator.clipboard.readText()); if (await acceptPairing(p)) start(); } catch { toast(t('This pairing link is not valid.'), 'bad'); }
  });
  $('#pf').addEventListener('submit', async e => { e.preventDefault(); if (await acceptPairing(parsePairing(new FormData(e.target).get('link') || ''))) start(); });
}

function renderPairedInSafari(p) {
  return `<div class="card center"><h2>${esc(t('Paired ✓'))}</h2><p>${esc(t('Paired with {0}.', p.name))}</p>
    <p>${esc(t('For offline use add the app to your Home Screen: tap Share, then “Add to Home Screen”. Then open it there and tap “Paste pairing”.'))}</p>
    <button class="btn primary" id="copy">${esc(t('Copy pairing'))}</button> <button class="btn ghost" id="cont">${esc(t('Continue in Safari'))}</button></div>`;
}

// ───────────── Routing and sync ─────────────
let toastTimer;
function toast(text, kind = '') { state.message = { text, kind }; clearTimeout(toastTimer); toastTimer = setTimeout(() => { state.message = null; route(); }, 6000); route(); }

const ctx = () => ({ bundle: state.bundle, scope: view_(), scopeSelect: scopeSelect(), rerender: route });

async function route() {
  setTabs();
  const [r, a, b] = (location.hash.slice(2) || '').split('/');
  if (location.hash !== state.lastHash) {
    if (r === 'new' && a === 'consumables') cons.reset(b ? +b : activeEvent()?.id ?? upcomingEvents()[0]?.id ?? null);
    else if (cons.draft.recording) cons.stopRecording();
    if (state.lastHash !== undefined) window.scrollTo(0, 0);
    state.lastHash = location.hash;
  }
  state.outbox = (await store.get('outbox')) ?? [];
  let html;
  switch (r) {
    case 'calendar': html = renderCalendar(); break;
    case 'event': html = renderEvent(a); break;
    case 'travel': html = renderTravel(); break;
    case 'money': html = renderMoney(); break;
    case 'invoices': html = S() ? desk.renderInvoices(ctx(), a || 'documents') : renderOverview(); break;
    case 'doc': html = S() ? desk.renderDocument(ctx(), a) : renderOverview(); break;
    case 'parts': html = S() ? desk.renderParts(ctx()) : renderOverview(); break;
    case 'analytics': html = S() ? desk.renderAnalytics(ctx()) : renderOverview(); break;
    case 'documents': html = S() ? desk.renderFiles(ctx()) : renderOverview(); break;
    case 'proposals': html = await renderProposals(); break;
    case 'new': html = renderNew(a, b); break;
    case 'drive': html = S() ? renderDrive(a) : renderOverview(); break;
    case 'odo': html = S() ? renderOdo(a) : renderOverview(); break;
    case 'settings': html = await renderSettings(); break;
    default: html = renderOverview();
  }
  view().innerHTML = banner() + html;
  document.body.dataset.route = r || 'overview';
  hydrate(view());
  bindCommon();
  if (S() && ['invoices', 'doc', 'parts', 'analytics', 'documents'].includes(r)) desk.bindDesk(view(), ctx());
  if (r === 'new') { if (a === 'consumables') bindConsumables(); else bindNew(a); }
  if (r === 'settings') bindSettings();
  if (r === 'drive' && S()) bindDrive(a);
  if (r === 'odo' && S()) bindOdo();
  bindScope();
  document.getElementById('updatebtn')?.addEventListener('click', installUpdate);
  view().querySelectorAll('[data-hide]').forEach(el => el.addEventListener('click', async () => {
    await sync.removeLocal(el.dataset.hide);
    state.outbox = (await store.get('outbox')) ?? [];
    route();
  }));
  view().querySelectorAll('[data-del]').forEach(el => el.addEventListener('click', async () => {
    if (!el.dataset.armed) { el.dataset.armed = '1'; el.textContent = t('Really delete?'); el.classList.add('danger'); return; }
    const how = await sync.withdraw(el.dataset.del);
    state.outbox = (await store.get('outbox')) ?? [];
    state.message = { text: how === 'removed' ? t('Deleted.') : t('Will be deleted on the PC with the next sync.'), kind: 'ok' };
    route();
    if (how !== 'removed' && navigator.onLine) doSync(false);
  }));
}

async function driveHint(e) {
  const acc = (await auth.account()) ?? '–';
  if (e.status === 423) return t('The OneDrive of {0} is locked (no OneDrive licence in that organisation). Sign in with the account that is connected on the PC.', acc);
  if (e.status === 401) return t('Microsoft no longer accepts the sign-in. Settings → Sign in with Microsoft.');
  if (e.status === 403) return t('Microsoft refused access to the OneDrive of {0}. Sign in with the account that is connected on the PC.', acc);
  if (e.status === 404) return t('A file in OneDrive was not found ({0}). Tap Synchronise again; if it stays, synchronise on the PC first.', e.message);
  if (e.status === 429 || e.status >= 500) return t('OneDrive is busy right now ({0}). Try again in a few minutes.', e.message);
  return e.message;
}

async function doSync(manual, force = false) {
  if (state.syncing || !navigator.onLine) { if (manual && !navigator.onLine) route(); return; }
  state.syncing = true; route();
  try {
    if (force) { await sync.forgetCopy(); state.bundle = null; state.lastTransfer = null; }
    else await autoSendStints();
    const r = await sync.run(force, APP_VERSION);
    state.bundle = await store.get('bundle');
    state.lastSync = await store.get('lastSync');
    state.lastTransfer = await store.get('lastTransfer');
    state.needsSignIn = false;
    if (!r.snapshot && !state.bundle) state.message = { text: t('No data for this device in the OneDrive of {0} yet. The PC must be connected to the same Microsoft account and have synchronised once.', (await auth.account()) ?? '–'), kind: 'bad' };
    else if (force) state.message = { text: r.snapshot ? t('Full sync done: all data replaced with the PC data from {0}.', stamp(state.bundle?.publishedUtc)) : t('Full sync: no data for this device in OneDrive yet.'), kind: r.snapshot ? 'ok' : 'bad' };
    else if (manual) state.message = { text: t('Synchronised: {0} sent, {1} receipts.', r.uploaded, r.receipts), kind: 'ok' };
  } catch (e) {
    if (e instanceof auth.SignInRequired) { state.needsSignIn = true; if (await renewQuietly()) return; }
    else if (e.name === 'WrongKeyError') state.message = { text: t('The data on the PC is a different pairing. Pair this device again.'), kind: 'bad' };
    else if (e.name === 'DriveError') state.message = { text: t('Sync failed: {0}', await driveHint(e)), kind: 'bad' };
    else if (e instanceof TypeError) state.message = { text: t('Sync failed: {0}', t('No connection to OneDrive. Check the internet connection and try again.')), kind: 'bad' };
    else state.message = { text: t('Sync failed: {0}', e.message), kind: 'bad' };
  } finally { state.syncing = false; route(); }
}

/** Nothing typed, chosen or recorded that a page change would lose (the stopwatch is stored and survives). */
function safeToLeave() {
  if (state.syncing && !state.needsSignIn) return false;
  const d = cons.draft;
  if (d.recording || d.audio || d.text || Object.values(d.counts ?? {}).some(n => n > 0)) return false;
  return ![...document.querySelectorAll('input, textarea, select')].some(el =>
    el.type === 'file' ? el.files?.length > 0
      : ['hidden', 'button', 'submit', 'checkbox', 'radio', 'range'].includes(el.type) ? false
      : el.tagName === 'SELECT' ? [...el.options].some(o => o.selected !== o.defaultSelected)
      : el.value !== el.defaultValue);
}

/** Renews the Microsoft sign-in without asking, when nothing on screen would be lost. True = the page is leaving. */
async function renewQuietly() {
  if (!state.cfg || !safeToLeave()) return false;
  return auth.trySilentRenewal(state.cfg.clientId);
}

/** Back in the app: renew the sign-in first if it is due, otherwise sync when the last one is older than 5 minutes. */
async function resumed() {
  if (state.syncing) return;
  if ((state.needsSignIn || await auth.renewalDue()) && await renewQuietly()) return;
  if (!state.needsSignIn && (!state.lastSync || Date.now() - Date.parse(state.lastSync) > 5 * 60000)) doSync(false);
}

async function start() {
  state.cfg = await store.get('config');
  if (!state.cfg) {
    if (await finishInvite()) return;
    document.body.classList.add('bare'); view().innerHTML = renderWelcome(); bindWelcome(); return;
  }
  document.body.classList.remove('bare');
  state.bundle = await store.get('bundle');
  state.lastSync = await store.get('lastSync');
  state.lastTransfer = (await store.get('lastTransfer')) ?? state.lastSync;
  let signin = false;
  try { signin = await auth.handleRedirect(state.cfg.clientId); } catch (e) { state.message = { text: e.message, kind: 'bad' }; }
  const tok = await store.get('auth');
  state.needsSignIn = !tok || (!tok.refresh && !(tok.access && tok.expires > Date.now()));
  // Microsoft ends a web app's sign-in after 24 h: renew it now, at app start, before it is needed.
  if (tok && signin !== true && (state.needsSignIn || await auth.renewalDue()) && await renewQuietly()) return;
  if (state.needsSignIn && !state.bundle) {
    document.body.classList.add('bare');
    view().innerHTML = `<div class="card center"><h2>${esc(t('Paired with {0}.', state.cfg.name))}</h2><p>${esc(t('Sign in with the same Microsoft account as on the PC.'))}</p>
      <button class="btn primary" id="signin">${esc(t('Sign in with Microsoft'))}</button></div>`;
    $('#signin').addEventListener('click', () => auth.signIn(state.cfg.clientId, true));
    return;
  }
  document.body.classList.remove('bare');
  route();
  if (!state.needsSignIn) doSync(false);
}

/** Compares this app with the published version (version.json, never cached). */
async function checkForUpdate() {
  if (!navigator.onLine) return;
  try {
    const v = await (await fetch('./version.json', { cache: 'no-store' })).json();
    if (v?.version && v.version !== APP_VERSION) { state.updateTo = v.version; if (state.cfg) route(); }
  } catch { /* offline or not published yet */ }
}

/** Throws away the cached app files and loads the published version. Data (IndexedDB) and pairing stay. */
async function installUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    for (const k of await caches.keys()) await caches.delete(k);
  } catch { /* reload anyway */ }
  location.replace(location.pathname + '?v=' + encodeURIComponent(state.updateTo ?? Date.now()) + location.hash);
}

async function boot() {
  window.addEventListener('hashchange', () => { if (state.cfg) route(); });
  // Stopwatch display: always computed from the stored start time, so it is right after a locked screen or a restart.
  setInterval(() => { const r = sw.running(); if (r) document.querySelectorAll('[data-swclock]').forEach(el => { el.textContent = sw.clock(sw.elapsed(r)); }); }, 1000);
  window.addEventListener('online', () => state.cfg && doSync(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
    if (document.visibilityState === 'visible' && state.cfg) resumed();
  });
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
    // A new version took over: load it once.
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  }
  checkForUpdate();
  // Pairing link from the QR code: the key is in the fragment, which never leaves the phone.
  const p = location.hash.includes('pair=') ? parsePairing(location.hash) : null;
  if (p) {
    history.replaceState(null, '', auth.redirectUri());
    await acceptPairing(p);
    if (!standalone()) {
      document.body.classList.add('bare');
      view().innerHTML = renderPairedInSafari(p);
      $('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(p.raw); $('#copy').textContent = t('Copied.'); } catch { /* clipboard blocked */ } });
      $('#cont').addEventListener('click', start);
      return;
    }
  }
  start();
}

boot();

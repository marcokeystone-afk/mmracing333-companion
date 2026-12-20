// Event calendar cards with the circuit layout and the track guide (1.4): the same picture as the desktop calendar cards,
// plus length, corners T1, T2 … and onboard videos. Everything comes from the PC in the bundle; nothing is drawn here.
import { t, getLang } from './i18n.js';
import { esc } from './ui.js';

/** Track data of a circuit from the bundle (layout picture + built-in guide), or null for an older PC version. */
export const trackOf = (bundle, circuitId) => (bundle?.tracks ?? []).find(x => x.circuitId === circuitId) ?? null;

const txt = v => (v ? (getLang() === 'de' ? v.de ?? v.en : v.en ?? v.de) : null);
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? u : null);
const initials = name => String(name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');

/** Picture area of a calendar card: authorised layout from the PC, else the circuit initials (like the desktop). */
export function layoutPicture(track, circuitName) {
  const img = typeof track?.layoutImage === 'string' && track.layoutImage.startsWith('data:image/') ? track.layoutImage : null;
  return img ? `<div class="trackpic"><img src="${img}" alt="${esc(circuitName ?? '')}" loading="lazy"></div>`
    : `<div class="trackpic empty"><span>${esc(initials(circuitName) || '–')}</span></div>`;
}

const dirLabel = d => (d === 'L' ? t('left') : d === 'R' ? t('right') : '');
const direction = d => (d === 'clockwise' ? t('clockwise') : d === 'anticlockwise' ? t('anticlockwise') : '–');
const kindLabel = k => ({ pro: t('Pro reference lap'), challenge: 'Ferrari Challenge', official: t('Ferrari stream'), gt: 'Ferrari', event: t('Event video'), other: t('Other car') }[k] ?? '');

/** Track guide section of the event page. */
export function guideSection(track, circuitName) {
  const search = safeUrl(track?.videoSearchUrl);
  const g = track?.guide;
  const searchBtn = search ? `<a class="btn small" href="${esc(search)}" target="_blank" rel="noopener">${esc(t('Search more onboards on YouTube'))}</a>` : '';
  if (!g) return track ? `<h2>${esc(t('Track guide'))}</h2><div class="card"><p class="muted">${esc(t('No track guide for this circuit yet.'))}</p>${searchBtn}</div>` : '';
  const row = (l, v) => `<div class="li"><span class="muted">${esc(l)}</span><span class="right">${esc(v)}</span></div>`;
  const turns = (g.turns ?? '–') + (txt(g.turnsNote) ? ` (${txt(g.turnsNote)})` : '');
  const facts = row(t('Track length'), g.lengthKm ? `${Number(g.lengthKm).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { minimumFractionDigits: 3 })} km` : '–')
    + row(t('Corners'), turns) + row(t('Direction'), direction(g.direction))
    + (g.longestStraightM ? row(t('Longest straight'), `${Number(g.longestStraightM).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB')} m`) : '');
  const corners = (g.corners ?? []).map(c => `<div class="corner"><div class="tn">T${esc(c.t)}<span>${esc(dirLabel(c.dir))}</span></div>
      <div>${c.name ? `<div class="cn">${esc(c.name)}</div>` : ''}<div>${esc(txt({ de: c.de, en: c.en }) ?? '')}</div></div></div>`).join('');
  const videos = (g.videos ?? []).filter(v => safeUrl(v.url)).map(v => `<a class="li video" href="${esc(v.url)}" target="_blank" rel="noopener">
      <div>${v.kind === 'pro' ? `<span class="badge pro">${esc(kindLabel(v.kind))}</span> ` : ''}<span>${esc(v.title)}</span>
        <div class="muted small">${esc([v.driver, v.car, v.layout ? t('Layout {0}', v.layout) : null, v.channel].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · '))}</div></div>
      <span class="right play">▶</span></a>`).join('');
  const sources = (g.sources ?? []).filter(s => safeUrl(s.url)).map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join(' · ');
  const layout = txt(g.layout);
  return `<h2>${esc(t('Track guide'))}</h2>
    <div class="card"><div class="title">${esc(g.name)}${layout ? ` – ${esc(layout)}` : ''}</div>
      <div class="list">${facts}</div>
      ${txt(g.summary) ? `<p>${esc(txt(g.summary))}</p>` : ''}</div>
    ${corners ? `<h2>${esc(t('Corner by corner'))}</h2><div class="card corners">${corners}</div>` : ''}
    ${txt(g.cornersNote) ? `<p class="muted small">${esc(txt(g.cornersNote))}</p>` : ''}
    <h2>${esc(t('Onboard videos'))}</h2>
    <div class="card list">${videos}</div>
    ${searchBtn}
    ${sources ? `<p class="muted small">${esc(t('Sources'))}: ${sources}</p>` : ''}
    ${track.guideChecked ? `<p class="muted small">${esc(t('Video links and data checked on {0}.', track.guideChecked))}</p>` : ''}`;
}

const ownSize = b => (b >= 1e9 ? `${(b / 1e9).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 })} GB` : `${Math.round(b / 1e6)} MB`);
const ownDate = d => (d ? d.split('-').reverse().join('.') : null);

/**
 * The owner's own onboard videos of the circuit (1.4.4): videos of this event first. The files stay on the PC / in OneDrive;
 * the bundle only carries the OneDrive web link, which opens after signing in with the same Microsoft account.
 */
export function ownVideosSection(track, eventId) {
  const list = (track?.ownVideos ?? []).map(v => ({ ...v, here: (v.eventIds ?? []).includes(eventId) }))
    .sort((a, b) => (b.here - a.here) || ((a.kind === 'reference' ? 0 : a.kind === 'best' ? 1 : 2) - (b.kind === 'reference' ? 0 : b.kind === 'best' ? 1 : 2)) || String(b.date ?? '').localeCompare(String(a.date ?? '')));
  if (!list.length) return '';
  const item = v => {
    const url = safeUrl(v.url);
    const badges = (v.here ? `<span class="badge next">${esc(t('This event'))}</span> ` : '')
      + (v.kind === 'reference' ? `<span class="badge pro">${esc(t('Reference lap'))}</span> ` : v.kind === 'best' ? `<span class="badge">${esc(t('Best lap'))}</span> ` : '');
    const meta = [ownDate(v.date), v.folder, ownSize(v.sizeBytes ?? 0), v.hasTelemetry ? t('VBOX data in folder') : null, url ? null : t('Only on the PC')].filter(Boolean).join(' · ');
    const body = `<div>${badges}<span>${esc(v.title)}</span><div class="muted small">${esc(meta)}</div></div>`;
    return url ? `<a class="li video" href="${esc(url)}" target="_blank" rel="noopener">${body}<span class="right play">▶</span></a>` : `<div class="li video">${body}</div>`;
  };
  return `<h2>${esc(t('My onboard videos'))}</h2>
    <div class="card list">${list.map(item).join('')}</div>
    <p class="muted small">${esc(t('Opens in OneDrive (signed in with the same Microsoft account). Large videos play best on Wi-Fi.'))}</p>`;
}

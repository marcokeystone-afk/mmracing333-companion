// "Driving time" (1.5): stopwatch for the pure driving time (pit exit → pit entry). Works offline and survives a locked
// screen, a closed app or a restart: only the start time is stored and the elapsed time is always computed from the clock.
// Stints stay on this device until they are sent to the PC (one proposal per event, approved there). Usage data – never a cost.

const RUN = 'mmr-stopwatch', STINTS = 'mmr-stints';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

/** Running stopwatch { eventId, startMs, label } or null. */
export const running = () => read(RUN, null);
/** Stints not yet sent to the PC: [{ id, eventId, startUtc, endUtc, seconds, label }]. */
export const pending = eventId => read(STINTS, []).filter(s => eventId == null || s.eventId === eventId);

export function start(eventId, label) {
  if (running()) return running();
  const r = { eventId, startMs: Date.now(), label: label || null };
  write(RUN, r);
  return r;
}

/** Stops the stopwatch and keeps the stint on this device. Very short presses (under 20 s) are discarded as mistakes. */
export function stop() {
  const r = running();
  if (!r) return null;
  write(RUN, null);
  const end = Date.now(), seconds = Math.round((end - r.startMs) / 1000);
  if (seconds < 20) return { discarded: true, seconds };
  const s = { id: `${r.eventId}-${r.startMs}`, eventId: r.eventId, startUtc: new Date(r.startMs).toISOString(), endUtc: new Date(end).toISOString(), seconds, label: r.label };
  write(STINTS, [...read(STINTS, []), s]);
  return s;
}

/** Cancels a running stopwatch without keeping anything (started by mistake). */
export function cancel() { write(RUN, null); }

export function update(id, changes) {
  write(STINTS, read(STINTS, []).map(s => s.id === id ? { ...s, ...changes } : s));
}
export function remove(id) { write(STINTS, read(STINTS, []).filter(s => s.id !== id)); }
/** Removes the stints that were handed over to the outbox. */
export function forget(ids) { const set = new Set(ids); write(STINTS, read(STINTS, []).filter(s => !set.has(s.id))); }

export const elapsed = r => r ? Math.max(0, Math.floor((Date.now() - r.startMs) / 1000)) : 0;
export const clock = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
/** "1 h 05 min" / "24 min". */
export const hm = s => s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')} min` : `${Math.round(s / 60)} min`;

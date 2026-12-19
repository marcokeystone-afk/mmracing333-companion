// "Record consumables": what was used at the track (tyre sets, brake pads …), mainly as a voice note.
// Works offline: the recording stays on the phone until the next sync. The PC transcribes it with the owner's own key
// (no key on the phone) and the owner approves it in the desktop app. A memo for checking the invoice later – never a cost.
import { t } from './i18n.js';

export const QUICK = [
  { id: 'tyres', kind: 'TyreSet', unit: 'set', label: 'Tyre set' },
  { id: 'padsF', kind: 'BrakePads', unit: 'axle', position: 'Front', label: 'Brake pads front' },
  { id: 'padsR', kind: 'BrakePads', unit: 'axle', position: 'Rear', label: 'Brake pads rear' },
  { id: 'discF', kind: 'BrakeDiscs', unit: 'axle', position: 'Front', label: 'Brake discs front' },
  { id: 'discR', kind: 'BrakeDiscs', unit: 'axle', position: 'Rear', label: 'Brake discs rear' },
  { id: 'fluid', kind: 'BrakeFluid', unit: 'pcs', label: 'Brake fluid change' },
  { id: 'oil', kind: 'EngineOil', unit: 'pcs', label: 'Engine oil change' },
];

export const MAX_SECONDS = 120;

/** Draft kept outside the DOM so that a re-render (sync, toast) never loses the recording or typed text. */
export const draft = { eventId: null, text: '', counts: {}, audio: null, recording: false, seconds: 0 };
let recorder = null, stream = null, chunks = [], timer = null;

export function reset(eventId) {
  stopStream();
  Object.assign(draft, { eventId, text: '', counts: {}, audio: null, recording: false, seconds: 0 });
}

export function supported() { return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder); }

function mime() {
  for (const m of ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm']) if (MediaRecorder.isTypeSupported?.(m)) return m;
  return '';
}
const extFor = m => m.includes('mp4') || m.includes('aac') ? '.m4a' : m.includes('webm') ? '.webm' : m.includes('ogg') ? '.ogg' : '.m4a';

function stopStream() {
  clearInterval(timer); timer = null;
  stream?.getTracks().forEach(tr => tr.stop());
  stream = null;
}

/** Starts recording. onTick(seconds) is called every second, onDone() when the recording is ready. */
export async function startRecording(onTick, onDone) {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = mime();
  recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64000 });
  chunks = [];
  recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
  recorder.onstop = async () => {
    stopStream();
    const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/mp4' });
    draft.audio = { blob, url: URL.createObjectURL(blob), type: blob.type, ext: extFor(blob.type), seconds: draft.seconds };
    draft.recording = false;
    onDone();
  };
  draft.recording = true; draft.seconds = 0; draft.audio = null;
  recorder.start(1000);
  timer = setInterval(() => {
    draft.seconds++;
    onTick(draft.seconds);
    if (draft.seconds >= MAX_SECONDS) stopRecording();
  }, 1000);
}

export function stopRecording() { if (recorder && recorder.state !== 'inactive') recorder.stop(); }

export function discardAudio() { if (draft.audio?.url) URL.revokeObjectURL(draft.audio.url); draft.audio = null; draft.seconds = 0; }

export function items() {
  return QUICK.filter(q => draft.counts[q.id] > 0).map(q => ({ kind: q.kind, quantity: draft.counts[q.id], unit: q.unit, position: q.position ?? null, description: null }));
}

export const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export async function audioBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Short text for lists, e.g. "🎙 0:23 · 2 × Tyre set". */
export function summary(seconds, its, text) {
  const parts = [];
  if (seconds) parts.push('🎙 ' + mmss(seconds));
  for (const i of its) parts.push(`${i.quantity} × ${itemLabel(i)}`);
  if (!parts.length && text) parts.push(text.length > 60 ? text.slice(0, 57) + '…' : text);
  return parts.join(' · ');
}

const KIND_LABEL = { TyreSet: 'Tyre set', Tyre: 'Tyre', BrakePads: 'Brake pads', BrakeDiscs: 'Brake discs', BrakeFluid: 'Brake fluid', EngineOil: 'Engine oil',
  GearboxOil: 'Gearbox oil', Fuel: 'Fuel', OtherFluid: 'Other fluid', Part: 'Part', Other: 'Other' };
export function itemLabel(i) {
  const q = QUICK.find(x => x.kind === i.kind && (x.position ?? null) === (i.position ?? null));
  return t(q?.label ?? KIND_LABEL[i.kind] ?? i.kind) + (q || !i.position ? '' : ` (${t(i.position)})`) + (i.description ? ` – ${i.description}` : '');
}

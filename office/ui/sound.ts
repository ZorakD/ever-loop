/**
 * Sonidos sutiles estilo UI de videojuego / estudio usando Web Audio API
 * (sin archivos externos y con interruptor de silencio persistido en localStorage).
 */

const KEY = "everloop sound";
let ctx: AudioContext | null = null;

export function isSoundOn(): boolean {
  if (typeof localStorage === "undefined") return true;
  return localStorage.getItem(KEY) !== "off";
}

export function setSoundOn(on: boolean): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, on ? "on" : "off");
}

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !isSoundOn()) return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

/** Clic táctil corto al navegar menús o pestañas. */
export function playClick(): void {
  const c = audio();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(760, now + 0.045);
  gain.gain.setValueAtTime(0.055, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.065);
}

/** Acorde suave ascendente al guardar una idea, fecha o cambio. */
export function playSave(): void {
  const c = audio();
  if (!c) return;
  const now = c.currentTime;
  [523.25, 659.25].forEach((freq, i) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    const start = now + i * 0.055;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.05, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
    osc.connect(gain).connect(c.destination);
    osc.start(start);
    osc.stop(start + 0.15);
  });
}

/** Suave "miau" / ronroneo tierno al hacer clic en Ori en el 3D. */
export function playPurr(): void {
  const c = audio();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(560, now);
  osc.frequency.exponentialRampToValueAtTime(790, now + 0.09);
  osc.frequency.exponentialRampToValueAtTime(490, now + 0.24);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.06, now + 0.05);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.27);
}

/** Acorde táctil de 3 notas estilo RPG indie al subir una misión de etapa o marcarla como Principal. */
export function playQuestAdvance(): void {
  const c = audio();
  if (!c) return;
  const now = c.currentTime;
  [523.25, 659.25, 783.99].forEach((freq, i) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = i === 2 ? "triangle" : "sine";
    const start = now + i * 0.052;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.048, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.19);
    osc.connect(gain).connect(c.destination);
    osc.start(start);
    osc.stop(start + 0.2);
  });
}

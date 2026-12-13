// Bannerfall Tactics — synthesized sound. No audio files: every effect is a few
// oscillators and filtered noise shaped in WebAudio, created on first user gesture.

let ctx = null;
let muted = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function ensure() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null, delay = 0) {
  const ac = ensure();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur, gain = 0.1, lowpass = 1200, delay = 0) {
  const ac = ensure();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const len = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = lowpass;
  const amp = ac.createGain();
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(amp).connect(ac.destination);
  src.start(t0);
}

export const sfx = {
  select() { tone(660, 0.07, 'triangle', 0.06); },
  step()   { noise(0.05, 0.035, 500); },
  swing()  { noise(0.14, 0.09, 2400); tone(320, 0.12, 'sawtooth', 0.03, 140); },
  bow()    { tone(900, 0.16, 'triangle', 0.05, 300); noise(0.08, 0.04, 3000); },
  spell()  { tone(520, 0.28, 'sine', 0.09, 1180); tone(780, 0.24, 'triangle', 0.05, 1560, 0.05); },
  hit()    { noise(0.16, 0.14, 700); tone(130, 0.18, 'square', 0.07, 70); },
  miss()   { noise(0.12, 0.05, 3200); },
  heal()   { tone(523, 0.22, 'sine', 0.08); tone(659, 0.22, 'sine', 0.08, null, 0.1); tone(784, 0.3, 'sine', 0.08, null, 0.2); },
  fall()   { tone(220, 0.45, 'triangle', 0.1, 55); noise(0.3, 0.08, 400); },
  turn()   { tone(392, 0.14, 'triangle', 0.08); tone(523, 0.2, 'triangle', 0.08, null, 0.12); },
  enemy()  { tone(196, 0.2, 'triangle', 0.09); tone(147, 0.28, 'triangle', 0.09, null, 0.14); },
  victory(){ [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.34, 'triangle', 0.1, null, i * 0.15)); },
  defeat() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.4, 'triangle', 0.1, null, i * 0.2)); },
};

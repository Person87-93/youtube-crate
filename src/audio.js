// Needle sounds, generated in the browser: a soft thump when the needle lands
// and a looping crackle of surface noise and pops.

let ac = null, buf = null, gain = null, src = null;

export function initAudio() {
  try {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ac = new AC();
      const sr = ac.sampleRate, len = sr * 4;
      buf = ac.createBuffer(1, len, sr);
      const ch = buf.getChannelData(0);
      let pop = 0, amp = 0;
      for (let i = 0; i < len; i++) {
        if (pop <= 0 && Math.random() < 0.0009) { pop = 20 + Math.random() * 60; amp = 0.25 + Math.random() * 0.75; }
        let v = (Math.random() * 2 - 1) * 0.025;
        if (pop > 0) { v += (Math.random() * 2 - 1) * amp * (pop / 80); pop--; }
        ch[i] = v;
      }
      gain = ac.createGain();
      gain.gain.value = 0;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 5000;
      gain.connect(lp);
      lp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    prepareScratch(); // load the scratch sound early so it's ready on first grab
  } catch (e) { /* no audio available */ }
}

export function crackle(level, fade = 0.12) {
  try {
    if (!ac) return;
    if (!src) {
      src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(gain);
      src.start();
    }
    gain.gain.setTargetAtTime(level, ac.currentTime, fade);
  } catch (e) { /* ignore */ }
}

export function stopCrackle() {
  try {
    if (!src) return;
    gain.gain.setTargetAtTime(0, ac.currentTime, 0.05);
    const s = src;
    src = null;
    setTimeout(() => {
      try { s.stop(); } catch (e) { /* already stopped */ }
      if (!src && !sc) ac.suspend().catch(() => {}); // release the audio device while the song plays
    }, 400);
  } catch (e) { /* ignore */ }
}

// ---------- Scratch: a vocal "ahh" sample dragged back and forth by your hand, like a DJ ----------
// The record's position follows the pointer exactly, so pushing forward plays the sample forward,
// pulling back plays it in reverse, and the pitch rises and falls with hand speed. That
// back-and-forth is the classic "wikka-wikka" scratch.

const SCRUB_WORKLET = `
class Scrub extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = null; this.pos = 0; this.target = 0; this.vel = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.buf) this.buf = d.buf;
      if (d.reset !== undefined) { this.pos = this.target = d.reset; this.vel = 0; }
      if (d.move !== undefined) this.target += d.move;
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    const b = this.buf;
    if (!b) return true;
    const n = b.length;
    for (let i = 0; i < out.length; i++) {
      // Chase the hand: aim to reach the target within ~8ms, smoothing the speed so it doesn't click.
      const want = Math.max(-4, Math.min(4, (this.target - this.pos) / 350));
      this.vel += (want - this.vel) * 0.03;
      this.pos += this.vel;
      const p = ((this.pos % n) + n) % n;
      const i0 = p | 0, f = p - i0;
      const s = b[i0] * (1 - f) + b[(i0 + 1) % n] * f;
      // A still record makes no sound; fade in with speed like a real needle.
      out[i] = s * Math.min(1, Math.abs(this.vel) * 1.4);
    }
    return true;
  }
}
registerProcessor('scrub', Scrub);
`;

let scratchReady = null; // promise: worklet loaded and sample rendered
let scratchSample = null;
let sc = null;
const TURN_SECONDS = 1.8; // one full turn of a 33⅓ rpm record covers about 1.8 seconds of sound

// Renders a sung "ahh" (a buzzing voice through vowel formants), the classic thing DJs scratch.
async function renderSample(sr) {
  const len = Math.round(sr * TURN_SECONDS * 2);
  const off = new OfflineAudioContext(1, len, sr);
  const voice = off.createOscillator();
  voice.type = 'sawtooth';
  voice.frequency.setValueAtTime(165, 0);
  voice.frequency.linearRampToValueAtTime(185, 0.25);
  voice.frequency.linearRampToValueAtTime(150, len / sr);
  const vib = off.createOscillator();
  vib.frequency.value = 5.5;
  const vibAmt = off.createGain();
  vibAmt.gain.value = 4;
  vib.connect(vibAmt);
  vibAmt.connect(voice.frequency);
  const mix = off.createGain();
  mix.gain.value = 0.9;
  for (const [freq, q, g] of [[800, 6, 1], [1150, 7, 0.55], [2600, 8, 0.12]]) {
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const gn = off.createGain();
    gn.gain.value = g * 3;
    voice.connect(bp);
    bp.connect(gn);
    gn.connect(mix);
  }
  // Two syllables ("ahh—ahh") so scratching has a shape to it, not one flat tone.
  const env = off.createGain();
  const T = len / sr;
  env.gain.setValueAtTime(0, 0);
  env.gain.linearRampToValueAtTime(1, 0.03);
  env.gain.setValueAtTime(1, T * 0.42);
  env.gain.linearRampToValueAtTime(0.15, T * 0.5);
  env.gain.linearRampToValueAtTime(1, T * 0.53);
  env.gain.setValueAtTime(1, T * 0.94);
  env.gain.linearRampToValueAtTime(0, T);
  // Round off the buzzy top end of the voice so it sounds sung, not harsh.
  const soften = off.createBiquadFilter();
  soften.type = 'lowpass';
  soften.frequency.value = 3200;
  soften.Q.value = 0.5;
  mix.connect(soften);
  soften.connect(env);
  env.connect(off.destination);
  voice.start(); vib.start();
  const rendered = await off.startRendering();
  const data = rendered.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak > 0) for (let i = 0; i < data.length; i++) data[i] = (data[i] / peak) * 0.8;
  return data;
}

export function prepareScratch() {
  if (scratchReady || !ac || !ac.audioWorklet) return scratchReady;
  const url = URL.createObjectURL(new Blob([SCRUB_WORKLET], { type: 'application/javascript' }));
  scratchReady = Promise.all([ac.audioWorklet.addModule(url), renderSample(ac.sampleRate)])
    .then(([, data]) => { scratchSample = data; })
    .catch(() => { scratchReady = null; });
  return scratchReady;
}

export async function startScratch() {
  try {
    initAudio();
    if (!ac || sc) return;
    sc = { pending: true };
    await prepareScratch();
    if (!sc || !sc.pending || !scratchSample) { sc = null; return; }
    const node = new AudioWorkletNode(ac, 'scrub');
    node.port.postMessage({ buf: scratchSample, reset: 0 });
    // Fast scratches raise the pitch a lot; this filter removes the harsh, gritty overtones that
    // creates, and the limiter stops loud flicks from clipping.
    const smooth = ac.createBiquadFilter();
    smooth.type = 'lowpass';
    smooth.frequency.value = 4500;
    smooth.Q.value = 0.5;
    const out = ac.createGain();
    out.gain.value = 0.55;
    const limit = ac.createDynamicsCompressor();
    limit.threshold.value = -10;
    limit.knee.value = 6;
    limit.ratio.value = 12;
    limit.attack.value = 0.002;
    limit.release.value = 0.1;
    node.connect(smooth);
    smooth.connect(out);
    out.connect(limit);
    limit.connect(ac.destination);
    sc = { node, out, limit };
  } catch (e) { sc = null; }
}

// turns: how far the record moved since last time (positive = forward / clockwise).
export function scratchMove(turns) {
  if (!sc || !sc.node) return;
  sc.node.port.postMessage({ move: turns * TURN_SECONDS * ac.sampleRate });
}

export function stopScratch() {
  if (!sc) return;
  const s = sc;
  sc = null;
  if (!s.node) return; // still loading: nothing playing yet
  try {
    s.out.gain.setTargetAtTime(0, ac.currentTime, 0.03);
    setTimeout(() => {
      try { s.node.disconnect(); s.out.disconnect(); s.limit.disconnect(); } catch (e) { /* already gone */ }
      if (!src && !sc) ac.suspend().catch(() => {});
    }, 200);
  } catch (e) { /* ignore */ }
}

export function thump() {
  try {
    if (!ac) return;
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g);
    g.connect(ac.destination);
    o.start(t);
    o.stop(t + 0.3);
  } catch (e) { /* ignore */ }
}

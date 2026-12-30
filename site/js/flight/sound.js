// The sound of the flight, made live with WebAudio: weather, a slow score, and the air your pull moves.
// There are no recordings. Everything is in C major, like the pull and release notes in audio.js, so they always fit.

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const between = (a, b) => a + (b - a) * Math.random();

// Chords as MIDI notes, low to high, one after another every CHORD seconds. `bell` notes are scattered on top.
const CHORD = 17;
const SCORE = {
  sea: { chords: [[48, 55, 62, 64], [45, 52, 59, 60], [41, 48, 55, 57], [43, 50, 57, 62]], bell: [72, 76, 79, 81, 86], gap: [2.6, 6], tone: 900 },
  pines: { chords: [[45, 52, 55, 60], [41, 48, 52, 57], [50, 57, 60, 65], [40, 47, 55, 59]], bell: [69, 72, 76, 79], gap: [4, 9], tone: 600 },
  valley: { chords: [[41, 48, 57, 64], [48, 55, 62, 64], [43, 50, 59, 64], [45, 52, 60, 64]], bell: [72, 74, 76, 79, 84], gap: [1.8, 4.5], tone: 1200 },
  tops: { chords: [[48, 55, 59, 62], [52, 59, 62, 67], [45, 52, 59, 64]], bell: [79, 83, 84, 88, 91], gap: [2.5, 7], tone: 800 },
  edge: { chords: [[45, 52, 59, 60], [50, 57, 60, 64], [41, 48, 55, 57], [43, 50, 59, 62]], bell: [69, 72, 74, 76, 81], gap: [2.4, 6], tone: 1000 },
  lake: { chords: [[41, 48, 52, 55], [45, 52, 55, 59], [48, 55, 62, 64], [43, 50, 57, 60]], bell: [76, 79, 81, 84, 88], gap: [3, 7.5], tone: 700 },
};

export class FlightSound {
  constructor(ctx, out = ctx.destination) {
    this.ctx = ctx;
    this.next = {}; // when each scattered sound is due, on the audio clock
    const g = (value, to) => { const n = ctx.createGain(); n.gain.value = value; if (to) n.connect(to); return n; };
    this.gain = g;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 5;
    limit.connect(out);
    this.master = g(0, limit);
    this.room = ctx.createConvolver();
    this.room.buffer = this._room(3.2);
    this.room.connect(g(0.9, this.master));
    this.music = g(1, this.master);
    this.send = g(0.5, this.room);
    this.music.connect(this.send);

    // Weather beds: loops of noise, each through its own filter.
    this.pink = this._noise(6);
    const bed = (type, freq, q, high = null) => {
      const src = ctx.createBufferSource();
      src.buffer = this.pink;
      src.loop = true;
      src.loopStart = 0;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      src.connect(f);
      let last = f;
      if (high) { last = ctx.createBiquadFilter(); last.type = 'highpass'; last.frequency.value = high; f.connect(last); }
      const level = g(0, this.master);
      last.connect(level);
      src.start(0, Math.random() * 5);
      return { f, level, src };
    };
    this.wind = bed('bandpass', 320, 0.6);
    this.air = bed('bandpass', 1400, 1.1); // the air over the wings: only there while you pull
    this.swell = bed('lowpass', 420, 0.3);
    this.foam = bed('lowpass', 5200, 0.2, 1500);
    this.rain = bed('lowpass', 7500, 0.2, 1800);
    this.hush = bed('lowpass', 900, 0.2, 250);

    // A soft held note that swells and fades exactly with the pull.
    this.voice = g(0, this.music);
    this.voiceTone = ctx.createBiquadFilter();
    this.voiceTone.type = 'lowpass';
    this.voiceTone.frequency.value = 500;
    this.voiceTone.connect(this.voice);
    this.voices = [['triangle', 1, 0.5], ['sine', 2, 0.25], ['triangle', 2.004, 0.22]].map(([type, ratio, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz(48) * ratio;
      o.connect(g(level, this.voiceTone));
      o.start();
      return { o, ratio };
    });
    this.level = 1;
  }

  _noise(seconds) {
    const { ctx } = this;
    const n = Math.floor(seconds * ctx.sampleRate);
    const fade = Math.floor(0.4 * ctx.sampleRate);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(n + fade);
      let [a, b, c] = [0, 0, 0];
      for (let i = 0; i < raw.length; i++) {
        const w = Math.random() * 2 - 1;
        a = 0.99765 * a + w * 0.099046;
        b = 0.963 * b + w * 0.2965164;
        c = 0.57 * c + w * 1.0526913;
        raw[i] = (a + b + c + w * 0.1848) * 0.16;
      }
      const d = buf.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = i < fade ? raw[i] * Math.sqrt(i / fade) + raw[n + i] * Math.sqrt(1 - i / fade) : raw[i]; // seamless loop
    }
    return buf;
  }
  _room(seconds) {
    const { ctx } = this;
    const n = Math.floor(seconds * ctx.sampleRate);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        low += ((Math.random() * 2 - 1) - low) * (0.55 - 0.45 * t); // darker as it dies away
        d[i] = low * (1 - t) ** 3.2 * Math.min(1, i / 400);
      }
    }
    return buf;
  }

  /** One short note or call: freqs is [[time offset, Hz], …], bent smoothly between them. */
  _note(at, freqs, { type = 'sine', attack = 0.01, dur = 0.5, gain = 0.1, pan = 0, dry = 1, wet = 0.6, vibrato = 0 }) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freqs[0][1], at);
    for (const [t, f] of freqs.slice(1)) o.frequency.exponentialRampToValueAtTime(f, at + t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    o.connect(env).connect(p);
    p.connect(this.gain(dry, this.master));
    p.connect(this.gain(wet, this.room));
    if (vibrato) {
      const v = ctx.createOscillator();
      v.frequency.value = 5.5;
      v.connect(this.gain(vibrato, o.frequency));
      v.start(at);
      v.stop(at + dur + 0.05);
    }
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  _chord(notes, at, tone) {
    const { ctx } = this;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(tone * 0.5, at);
    f.frequency.linearRampToValueAtTime(tone, at + CHORD * 0.5);
    f.frequency.linearRampToValueAtTime(tone * 0.5, at + CHORD + 5);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(1, at + 5);
    env.gain.setValueAtTime(1, at + CHORD - 1);
    env.gain.linearRampToValueAtTime(0, at + CHORD + 6);
    f.connect(env).connect(this.music);
    notes.forEach((m, i) => {
      for (const [type, cents, level] of [['triangle', -5, 0.034], ['sawtooth', 6, 0.0095]]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = hz(m);
        o.detune.value = cents + between(-2, 2);
        const p = ctx.createStereoPanner();
        p.pan.value = (i / (notes.length - 1) - 0.5) * 1.1 * (cents > 0 ? -1 : 1);
        o.connect(this.gain(level * (i ? 1 : 1.25), p));
        p.connect(f);
        o.start(at);
        o.stop(at + CHORD + 6.1);
      }
    });
  }

  /** Is this scattered sound due? Asks for the next gap in seconds. */
  _due(key, amount, gap) {
    const t = this.ctx.currentTime;
    if (amount < 0.08) { this.next[key] = null; return false; }
    if (this.next[key] == null) { this.next[key] = t + gap() * Math.random(); return false; }
    if (t < this.next[key]) return false;
    this.next[key] = t + gap() / amount;
    return true;
  }

  /** Call 10–20 times a second. m: mood amounts from places.js, key: the place, pull: live force ÷ target. */
  update({ m, key, pull = 0, paused = false }) {
    const { ctx } = this;
    const t = ctx.currentTime;
    const go = (param, value, tau) => param.setTargetAtTime(value, t, tau);
    const p = paused ? 0 : clamp(pull, 0, 2);
    const near = Math.min(1.2, p);
    const over = clamp((p - 1.15) / 0.55);
    const gust = 0.6 + 0.25 * Math.sin(t * 0.31) + 0.15 * Math.sin(t * 0.83 + 1);
    go(this.master.gain, (paused ? 0.35 : 1) * this.level, paused ? 0.5 : 0.9);

    const windy = m.wind * gust;
    go(this.wind.level.gain, 0.05 + 0.3 * windy + 0.14 * near, 0.25);
    go(this.wind.f.frequency, 230 + 330 * windy + 260 * near + 260 * over, 0.2);
    go(this.air.level.gain, 0.15 * near ** 1.5 + 0.16 * over, 0.09); // quick: this is what answers the scale
    go(this.air.f.frequency, 800 + 1100 * near + 1500 * over, 0.1);
    // Waves: a slow swell in, then foam running out.
    const wave = Math.sin(t * 0.62) * 0.5 + 0.5;
    go(this.swell.level.gain, m.sea * (0.11 + 0.22 * wave ** 2), 0.3);
    go(this.foam.level.gain, m.sea * (0.01 + 0.075 * (Math.sin(t * 0.62 - 0.9) * 0.5 + 0.5) ** 3), 0.3);
    go(this.rain.level.gain, m.rain * (0.3 + 0.08 * Math.sin(t * 0.2)), 0.5);
    go(this.hush.level.gain, 0.12 * m.snow + 0.05 * m.night, 0.8);

    const score = SCORE[key] || SCORE.sea;
    if (this.nextChord == null || t >= this.nextChord) {
      this.step = this.place === key ? (this.step + 1) % score.chords.length : 0;
      this.place = key;
      const notes = score.chords[this.step];
      this._chord(notes, t + 0.05, score.tone);
      this.nextChord = t + CHORD;
      for (const v of this.voices) go(v.o.frequency, hz(notes[1]) * v.ratio, 1.2);
    }
    // The held note: in from the first touch, brighter with the pull, a slight beat when it is too hard.
    go(this.voice.gain, 0.11 * Math.min(1, p) ** 1.3, p > (this.last || 0) ? 0.12 : 0.35);
    go(this.voiceTone.frequency, 260 + 900 * near + 1100 * over, 0.12);
    go(this.voices[2].o.detune, over * 45, 0.2);
    this.last = p;
    if (paused) return;

    const soon = t + 0.02;
    if (this._due('bell', 1, () => between(...score.gap))) {
      const f = hz(pick(score.bell));
      const glass = m.snow > 0.5;
      this._note(soon, [[0, f]], { type: glass ? 'sine' : 'triangle', attack: glass ? 0.004 : 0.02, dur: glass ? 3 : 2.2, gain: glass ? 0.045 : 0.04, pan: between(-0.7, 0.7), dry: 0.6, wet: 1.1 });
      if (glass) this._note(soon, [[0, f * 2.76]], { dur: 0.9, gain: 0.012, pan: between(-0.7, 0.7), wet: 1 });
    }
    if (this._due('drop', m.rain, () => between(0.05, 0.3))) {
      const f = between(900, 2600);
      this._note(soon, [[0, f], [0.05, f * 1.25]], { attack: 0.002, dur: 0.07, gain: between(0.006, 0.03), pan: between(-1, 1), wet: 0.35 });
    }
    if (this._due('song', m.song, () => between(1.2, 4))) this._song(soon);
    if (this._due('cricket', m.night, () => between(1.1, 2.4))) {
      const f = between(3900, 4300);
      const pan = between(-0.9, 0.9);
      for (let k = 0; k < 3; k++) this._note(soon + k * 0.055, [[0, f]], { attack: 0.008, dur: 0.045, gain: 0.007, pan, wet: 0.2 });
    }
    if (this._due('hoot', m.night, () => between(16, 38))) {
      const pan = between(-0.8, 0.8);
      const f = between(370, 400);
      for (const [d, len] of [[0, 0.55], [2.1, 0.25], [2.5, 1.1]]) this._note(soon + d, [[0, f * 0.95], [0.12, f], [len, f * 0.93]], { attack: 0.08, dur: len, gain: 0.03, pan, dry: 0.25, wet: 1.1, vibrato: len > 1 ? 7 : 0 });
    }
  }

  /** A phrase of birdsong, never the same twice: a few whistles, each repeated like a real bird would. */
  _song(at) {
    const pan = between(-0.95, 0.95);
    const far = between(0.25, 1);
    const top = between(2600, 4200);
    let t = at;
    const phrases = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < phrases; i++) {
      const f = top * between(0.75, 1.15);
      const bend = between(0.75, 1.35);
      const len = between(0.06, 0.2);
      const times = 1 + Math.floor(Math.random() * 4);
      for (let k = 0; k < times; k++) {
        this._note(t, [[0, f], [len * 0.6, f * bend], [len, f * between(0.95, 1.05)]], { attack: 0.012, dur: len, gain: 0.02 * far, pan, dry: 0.7 * far, wet: 0.5 });
        t += len + between(0.03, 0.06);
      }
      t += between(0.05, 0.25);
    }
  }

  /** Another bird joins: three quick notes up. */
  join() {
    const at = this.ctx.currentTime + 0.02;
    [72, 76, 79].forEach((n, i) => this._note(at + i * 0.11, [[0, hz(n)]], { type: 'triangle', dur: 0.9, gain: 0.05, pan: (i - 1) * 0.5, dry: 0.6, wet: 1 }));
  }

  setLevel(v) { this.level = v; }

  stop() {
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0, t, 0.5);
    setTimeout(() => {
      for (const n of [this.wind, this.air, this.swell, this.foam, this.rain, this.hush]) n.src.stop();
      for (const v of this.voices) v.o.stop();
      this.master.disconnect();
    }, 3000);
  }
}

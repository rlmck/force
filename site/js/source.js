// The live force stream: WH-C06 advertisements (Web Bluetooth) or the simulator.
// Every packet is timestamped with performance.now() on arrival.
import { parseWHC06, toHex, rateStats, steadyFor, WHC06 } from './core.js';
import { SimModel, SimStream } from './sim.js';

export function detectSupport() {
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const chrome = /Chrome\/\d+/.test(ua) && !/EdgA|OPR|SamsungBrowser|Firefox/i.test(ua);
  const bluetooth = !!navigator.bluetooth;
  const watch = bluetooth && typeof BluetoothDevice !== 'undefined' && 'watchAdvertisements' in BluetoothDevice.prototype;
  const leScan = bluetooth && typeof navigator.bluetooth.requestLEScan === 'function';
  const secure = window.isSecureContext;
  return { iOS, android, chrome, bluetooth, watch, leScan, secure, scanning: watch || leScan, ok: secure && bluetooth && (watch || leScan) };
}

const now = () => performance.now() / 1000;
const LOG_MAX = 30000;
const OFF_AFTER = 10; // seconds of silence before we say the scale is off; shorter gaps can be a passing signal drop

class ForceSource extends EventTarget {
  constructor() {
    super();
    this.mode = 'none'; // none | ble | sim
    this.status = 'idle'; // idle | picking | scanning | error
    this.times = [];
    this.last = null;
    this.tare = 0;
    this.log = [];
    this.packets = 0;
    this.duplicates = 0;
    this.restarts = 0;
    this.lastError = null;
    this.device = null;
    this.firstPacketAt = null;
    this._lastHex = null;
    this._ac = null;
    this._scan = null;
    this._lastRestart = 0;
    this._watchdog = setInterval(() => this._checkStale(), 1000);
  }

  // ---- packets -------------------------------------------------------------------------------
  handleBytes(bytes, t = now()) {
    const parsed = parseWHC06(bytes);
    if (!parsed) return;
    const hex = toHex(bytes);
    const dup = hex === this._lastHex;
    this._lastHex = hex;
    this.packets++;
    if (dup) this.duplicates++;
    if (this.firstPacketAt == null) this.firstPacketAt = t;
    this.times.push(t);
    if (this.times.length > 1200) this.times.splice(0, this.times.length - 1000);
    this.log.push([t, hex, parsed.kg, parsed.stable, parsed.unit]);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX + 2000);
    const f = parsed.kg - this.tare;
    this.last = { t, raw: parsed.kg, f, hex, parsed, dup };
    this.dispatchEvent(new CustomEvent('sample', { detail: this.last }));
  }

  get value() {
    return this.last ? this.last.f : null;
  }

  /** Software tare: the current reading (average of the last ~0.6 s) becomes zero. */
  zero() {
    if (!this.last) return;
    const t = now();
    const recent = this.log.filter((r) => r[0] >= t - 0.6).map((r) => r[2]);
    this.tare = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : this.last.raw;
    this.last = { ...this.last, f: this.last.raw - this.tare };
    this.dispatchEvent(new CustomEvent('tare', { detail: this.tare }));
  }

  stats(windowS = 10) {
    const t = now();
    return { ...rateStats(this.times, t, windowS), steady: steadyFor(this.times, t, 1.5) };
  }

  /** none | waiting | live | stale (>1 s) | lost (>3 s; `off` is true once the silence passes 10 s) */
  signal() {
    if (this.mode === 'none') return { state: 'none' };
    if (!this.times.length) return { state: 'waiting' };
    const since = now() - this.times[this.times.length - 1];
    return { state: since > 3 ? 'lost' : since > 1 ? 'stale' : 'live', since, off: since > OFF_AFTER };
  }

  _set(patch) {
    Object.assign(this, patch);
    this.dispatchEvent(new Event('status'));
  }

  // ---- Bluetooth ------------------------------------------------------------------------------
  _onAdvert = (e) => {
    const t = now();
    const dv = e.manufacturerData && e.manufacturerData.get(WHC06.companyId);
    if (!dv) return;
    this.handleBytes(new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength)), t);
  };

  async connect({ acceptAll = false } = {}) {
    this.stopSim();
    const opts = acceptAll
      ? { acceptAllDevices: true, optionalManufacturerData: [WHC06.companyId] }
      : { filters: [{ manufacturerData: [{ companyIdentifier: WHC06.companyId }] }], optionalManufacturerData: [WHC06.companyId] };
    this._set({ status: 'picking', lastError: null });
    try {
      if (typeof BluetoothDevice !== 'undefined' && 'watchAdvertisements' in BluetoothDevice.prototype) {
        const device = await navigator.bluetooth.requestDevice(opts);
        await this._watch(device);
        try { localStorage.setItem('force.deviceId', device.id); } catch {}
      } else if (navigator.bluetooth?.requestLEScan) {
        await this._leScan();
      } else {
        throw new Error('Advertisement scanning is not available in this browser.');
      }
    } catch (err) {
      this._set({ status: this.mode === 'ble' ? 'scanning' : 'idle', lastError: err.message || String(err) });
      throw err;
    }
  }

  async _watch(device) {
    if (this.device && this.device !== device) this.device.removeEventListener('advertisementreceived', this._onAdvert);
    this.device = device;
    device.removeEventListener('advertisementreceived', this._onAdvert);
    device.addEventListener('advertisementreceived', this._onAdvert);
    this._ac?.abort();
    this._ac = new AbortController();
    await device.watchAdvertisements({ signal: this._ac.signal });
    this._set({ mode: 'ble', status: 'scanning' });
  }

  async _leScan() {
    try { this._scan?.stop(); } catch {}
    navigator.bluetooth.removeEventListener('advertisementreceived', this._onAdvert);
    navigator.bluetooth.addEventListener('advertisementreceived', this._onAdvert);
    this._scan = await navigator.bluetooth.requestLEScan({ filters: [{ manufacturerData: [{ companyIdentifier: WHC06.companyId }] }], keepRepeatedDevices: true });
    this._set({ mode: 'ble', status: 'scanning' });
  }

  /** Re-attach to a previously chosen scale without the picker (needs getDevices support). */
  async resume() {
    if (this.mode !== 'none' || !navigator.bluetooth?.getDevices) return false;
    try {
      const devices = await navigator.bluetooth.getDevices();
      const id = localStorage.getItem('force.deviceId');
      const d = devices.find((x) => x.id === id) || (id ? null : devices[0]);
      if (!d || typeof d.watchAdvertisements !== 'function') return false;
      await this._watch(d);
      return true;
    } catch (err) {
      this.lastError = err.message || String(err);
      return false;
    }
  }

  async _checkStale() {
    if (this.mode !== 'ble' || document.visibilityState !== 'visible') return;
    const t = now();
    const since = this.times.length ? t - this.times[this.times.length - 1] : t - this._lastRestart;
    if (since < 4 || t - this._lastRestart < 8) return;
    // Packets stopped: quietly restart the watcher. Never tears down a running test.
    this._lastRestart = t;
    try {
      if (this.device) await this._watch(this.device);
      else if (this._scan) await this._leScan();
      this.restarts++;
    } catch (err) {
      this.lastError = `Restart failed: ${err.message || err}`;
    }
  }

  // ---- Simulator ------------------------------------------------------------------------------
  startSim() {
    this.disconnect();
    this.model = new SimModel((Date.now() % 100000) + 1);
    this.stream = new SimStream(this.model, (Date.now() % 7919) + 3);
    this.tare = 0;
    this._set({ mode: 'sim', status: 'scanning' });
    const step = () => {
      if (this.mode !== 'sim') return;
      // the simulator respects backgrounding like real Chrome would: no packets while hidden
      if (document.visibilityState === 'visible') this.handleBytes(this.stream.sample(now()));
      this._simTimer = setTimeout(step, this.stream.nextDelay() * 1000);
    };
    step();
  }
  stopSim() {
    clearTimeout(this._simTimer);
    if (this.mode === 'sim') this._set({ mode: 'none', status: 'idle' });
  }
  simStartCF(t0) {
    if (this.mode === 'sim') this.model.startCF(t0);
  }
  /** Simulator: one rehab set (the fake climber pulls to `target`; ~1 in 8 reps overshoots for demo). */
  simStartSet(t0, protocol, target) {
    if (this.mode !== 'sim') return;
    const overshootReps = [];
    for (let i = 0; i < protocol.reps; i++) if (Math.random() < 0.12) overshootReps.push(i);
    this.model.startSet(t0, protocol, target, { overshootReps });
  }
  /** Simulator: one strength set. The fake climber holds the target; on a top set the last rep or two may fall short. */
  simStartStrength(t0, protocol, target, topSet = false) {
    if (this.mode !== 'sim') return;
    const targets = Array.from({ length: protocol.reps }, (_, i) => target * (topSet && i >= protocol.reps - 2 && Math.random() < 0.4 ? 0.85 : 1.04));
    this.model.startSet(t0, protocol, target, { targets });
  }
  /** Simulator: an all-out load-test pull that fades by about a quarter over 12 s. */
  simStartTest(t0, protocol) {
    if (this.mode !== 'sim') return;
    this.model.startSet(t0, protocol, this.model.p0 * 1.1, { fade: 0.25, accuracy: 0.05 });
  }
  /** Simulator: a warm-up ramp. The fake climber pulls `efforts` (% of a max ~1.3 × its CF rep-1 force); a small error per pull. */
  simStartWarmup(t0, protocol, efforts) {
    if (this.mode !== 'sim') return;
    const max = this.model.p0 * 1.3;
    this.model.startSet(t0, protocol, max, { targets: efforts.map((e) => (max * e) / 100), accuracy: 0.08 });
  }
  /** Simulator: one block of ARC repeaters near the target, with the odd pull skipped. */
  simStartArc(t0, protocol, target) {
    if (this.mode !== 'sim') return;
    this.model.startSet(t0, protocol, target, { accuracy: 0.08, targets: Array.from({ length: protocol.reps }, () => (Math.random() < 0.06 ? 0 : target)) });
  }
  simQuiet(on) {
    if (this.mode === 'sim') this.model.quiet = on;
  }
  simStopCF() {
    if (this.mode === 'sim') this.model.stopCF();
  }

  disconnect() {
    this._ac?.abort();
    this._ac = null;
    try { this._scan?.stop(); } catch {}
    this._scan = null;
    if (this.device) this.device.removeEventListener('advertisementreceived', this._onAdvert);
    this.device = null;
    clearTimeout(this._simTimer);
    this.times = [];
    this.last = null;
    this.firstPacketAt = null;
    this._set({ mode: 'none', status: 'idle' });
  }

  clearLog() {
    this.log = [];
    this.packets = 0;
    this.duplicates = 0;
  }
}

export const source = new ForceSource();
export { now };

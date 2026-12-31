// Synthesized Web Audio API SFX — 100% Offline, zero external files
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _tone({ freq = 440, endFreq = null, type = 'sine', dur = 0.14, gain = 0.15, delay = 0 }) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  jump() {
    this._tone({ freq: 260, endFreq: 560, type: 'triangle', dur: 0.14, gain: 0.14 });
  }

  dash() {
    this._tone({ freq: 520, endFreq: 160, type: 'sawtooth', dur: 0.13, gain: 0.09 });
    this._tone({ freq: 280, endFreq: 740, type: 'sine', dur: 0.09, gain: 0.08 });
  }

  hit(power = 1) {
    const p = Math.min(1.6, Math.max(0.5, power));
    this._tone({ freq: 180 * p, endFreq: 52, type: 'square', dur: 0.12, gain: 0.12 * Math.min(1.2, p) });
    this._tone({ freq: 340, endFreq: 120, type: 'triangle', dur: 0.09, gain: 0.12 });
  }

  bumper() {
    this._tone({ freq: 320, endFreq: 690, type: 'triangle', dur: 0.16, gain: 0.18 });
    this._tone({ freq: 640, endFreq: 240, type: 'sine', dur: 0.18, gain: 0.12, delay: 0.02 });
  }

  pickup() {
    this._tone({ freq: 523, endFreq: 523, type: 'triangle', dur: 0.09, gain: 0.13 });
    this._tone({ freq: 659, endFreq: 659, type: 'triangle', dur: 0.09, gain: 0.13, delay: 0.07 });
    this._tone({ freq: 784, endFreq: 1046, type: 'triangle', dur: 0.18, gain: 0.15, delay: 0.14 });
  }

  crownGrab() {
    this._tone({ freq: 587, type: 'triangle', dur: 0.11, gain: 0.15 });
    this._tone({ freq: 880, type: 'triangle', dur: 0.18, gain: 0.16, delay: 0.08 });
    this._tone({ freq: 1174, type: 'sine', dur: 0.25, gain: 0.12, delay: 0.16 });
  }

  ko() {
    this._tone({ freq: 420, endFreq: 95, type: 'sine', dur: 0.32, gain: 0.16 });
    this._tone({ freq: 210, endFreq: 60, type: 'triangle', dur: 0.35, gain: 0.13, delay: 0.08 });
  }

  ringWarn() {
    this._tone({ freq: 440, type: 'square', dur: 0.12, gain: 0.08 });
    this._tone({ freq: 440, type: 'square', dur: 0.12, gain: 0.08, delay: 0.2 });
    this._tone({ freq: 587, type: 'square', dur: 0.16, gain: 0.09, delay: 0.4 });
  }

  ringFall() {
    this._tone({ freq: 190, endFreq: 48, type: 'sawtooth', dur: 0.45, gain: 0.14 });
  }

  tick() {
    this._tone({ freq: 520, type: 'sine', dur: 0.08, gain: 0.12 });
  }

  go() {
    this._tone({ freq: 659, type: 'triangle', dur: 0.1, gain: 0.15 });
    this._tone({ freq: 880, type: 'triangle', dur: 0.25, gain: 0.18, delay: 0.08 });
  }

  win() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, i) => {
      this._tone({ freq: f, type: 'triangle', dur: i === 3 ? 0.45 : 0.14, gain: 0.16, delay: i * 0.11 });
    });
  }
}

export const sfx = new SoundEngine();

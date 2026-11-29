// Chiptune-style sound effects synthesised with WebAudio (no audio files).

function load(key) { try { return localStorage.getItem(key); } catch { return null; } }
function save(key, v) { try { localStorage.setItem(key, v); } catch { /* ignore */ } }

export class SoundFX {
  constructor() {
    this.ac = null;
    this.muted = load('artilleryDuel.muted') === '1';
    this.lastMove = 0;
  }

  // Must be called from a user gesture (browsers block audio before that).
  ensure() {
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ac = new AC();
      this.out = this.ac.createGain();
      this.out.gain.value = 0.35;
      this.out.connect(this.ac.destination);
      // Sample-and-hold noise gives a crunchy 8-bit texture.
      const len = this.ac.sampleRate * 2;
      this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let v = 0;
      for (let i = 0; i < len; i++) {
        if (i % 3 === 0) v = Math.random() * 2 - 1;
        d[i] = v;
      }
    }
    if (this.ac.state === 'suspended') this.ac.resume();
    return true;
  }

  toggleMute() {
    this.muted = !this.muted;
    save('artilleryDuel.muted', this.muted ? '1' : '0');
    return this.muted;
  }

  tone({ f, f2 = f, dur = 0.1, type = 'square', vol = 0.15, delay = 0 }) {
    const ac = this.ac, t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2 !== f) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noise({ dur = 0.3, vol = 0.3, f = 1500, f2 = 120, type = 'lowpass', delay = 0 }) {
    const ac = this.ac, t = ac.currentTime + delay;
    const s = ac.createBufferSource();
    s.buffer = this.noiseBuf;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.setValueAtTime(f, t);
    fl.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl).connect(g).connect(this.out);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
  }

  ui() {
    if (this.muted || !this.ac) return;
    this.tone({ f: 1200, dur: 0.03, vol: 0.05 });
  }

  onEvent(e) {
    if (this.muted || !this.ac || this.ac.state !== 'running') return;
    switch (e.type) {
      case 'fire':
        this.noise({ dur: 0.18, vol: 0.35, f: 3000, f2: 300 });
        this.tone({ f: 180, f2: 60, dur: 0.15, vol: 0.12 });
        break;
      case 'explosion': {
        const dur = 0.25 + e.r / 50;
        this.noise({ dur, vol: Math.min(0.6, 0.25 + e.r / 80), f: 1800, f2: 60 });
        this.tone({ f: 90, f2: 30, dur, type: 'triangle', vol: 0.3 });
        break;
      }
      case 'bounce': this.tone({ f: 420, f2: 260, dur: 0.07, vol: 0.08 }); break;
      case 'dirt': this.noise({ dur: 0.25, vol: 0.25, f: 700, f2: 100 }); break;
      case 'split': this.tone({ f: 900, f2: 1400, dur: 0.08, vol: 0.08 }); break;
      case 'drill': this.noise({ dur: 0.4, vol: 0.15, f: 2500, f2: 600, type: 'bandpass' }); break;
      case 'magma': this.noise({ dur: 0.6, vol: 0.2, f: 4000, f2: 800, type: 'highpass' }); break;
      case 'turn':
        if (e.player.control === 'human') {
          this.tone({ f: 660, dur: 0.06, vol: 0.08 });
          this.tone({ f: 990, dur: 0.08, vol: 0.08, delay: 0.07 });
        }
        break;
      case 'destroyed': this.tone({ f: 400, f2: 60, dur: 0.6, type: 'sawtooth', vol: 0.12 }); break;
      case 'timeout': this.tone({ f: 220, dur: 0.25, vol: 0.12 }); break;
      case 'select':
      case 'weapon': this.tone({ f: 1200, dur: 0.03, vol: 0.05 }); break;
      case 'move': {
        const now = this.ac.currentTime;
        if (now - this.lastMove > 0.09) { this.lastMove = now; this.tone({ f: 70, dur: 0.05, vol: 0.05 }); }
        break;
      }
      case 'roundOver':
        [523, 659, 784, 1046].forEach((f, i) => this.tone({ f, dur: 0.12, vol: 0.08, delay: i * 0.1 }));
        break;
    }
  }
}

// Procedural Web Audio sound engine for Wishfield (ambient twilight pad + chime foley)

class WishfieldSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private muted: boolean = false;
  private started: boolean = false;
  private chordTimer: number | null = null;
  private chordIndex: number = 0;

  // Dreamy D-major-9 / B-minor-9 twilight pentatonic voicings (Hz)
  private readonly chords: readonly number[][] = [
    [146.83, 220.0, 293.66, 369.99, 440.0], // Dmaj9
    [123.47, 185.0, 246.94, 329.63, 369.99], // Bm9
    [196.0, 246.94, 293.66, 369.99, 493.88], // Gmaj7
    [164.81, 220.0, 277.18, 329.63, 440.0], // A6/E
  ];

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.24;
      this.ambientGain.connect(this.masterGain);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.started) {
      this.started = true;
      this.scheduleAmbientLoop();
    }
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(nextMuted ? 0 : 0.72, now, 0.08);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private scheduleAmbientLoop(): void {
    if (this.chordTimer !== null) return;
    this.playAmbientChord();
    this.chordTimer = window.setInterval(() => {
      if (!this.muted && this.ctx && this.ctx.state === 'running') {
        this.playAmbientChord();
      }
    }, 5600);
  }

  private playAmbientChord(): void {
    if (!this.ctx || !this.ambientGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = this.chords[this.chordIndex % this.chords.length];
    this.chordIndex += 1;

    notes.forEach((freq, i) => {
      if (!this.ctx || !this.ambientGain) return;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(i === 0 ? 320 : 620, now);

      const peak = i === 0 ? 0.14 : 0.045;
      const start = now + i * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 1.4);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 6.4);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ambientGain);

      osc.start(start);
      osc.stop(start + 6.6);
    });

    // Soft sparse music-box sparkle note
    const sparklePool = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
    const sparkleNote = sparklePool[(this.chordIndex * 3) % sparklePool.length];
    const sparkOsc = this.ctx.createOscillator();
    const sparkGain = this.ctx.createGain();
    sparkOsc.type = 'sine';
    const sparkTime = now + 1.8 + Math.random() * 1.4;
    sparkOsc.frequency.setValueAtTime(sparkleNote, sparkTime);
    sparkGain.gain.setValueAtTime(0.0001, sparkTime);
    sparkGain.gain.linearRampToValueAtTime(0.032, sparkTime + 0.04);
    sparkGain.gain.exponentialRampToValueAtTime(0.0001, sparkTime + 1.8);
    sparkOsc.connect(sparkGain);
    sparkGain.connect(this.ambientGain);
    sparkOsc.start(sparkTime);
    sparkOsc.stop(sparkTime + 1.9);
  }

  public playPlantChime(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Ascending celestial harp arpeggio
    const arp = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    arp.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.085;
      const osc = this.ctx.createOscillator();
      const harmonic = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(freq * 2, t);

      const hGain = this.ctx.createGain();
      hGain.gain.value = 0.22;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11 - idx * 0.012, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);

      osc.connect(gain);
      harmonic.connect(hGain);
      hGain.connect(gain);
      gain.connect(this.masterGain);

      osc.start(t);
      harmonic.start(t);
      osc.stop(t + 1.45);
      harmonic.stop(t + 1.45);
    });
  }

  public playSpellCutscene(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Deep overflowing mana aura bass swell + rising shimmer (0.0 -> 2.1s)
    const swellNotes = [73.42, 146.83, 220.0, 293.66]; // D2, D3, A3, D4
    swellNotes.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = i === 0 ? 'sawtooth' : i === 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f * 0.92, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.0, now + 2.05);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(i === 0 ? 110 : 260, now);
      filter.frequency.exponentialRampToValueAtTime(i === 0 ? 480 : 2100, now + 2.05);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.055 : 0.052 - i * 0.008, now + 1.9);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 3.5);
    });

    // 2. Piercing 4-point star glint ping (0.68s)
    const glintOsc = this.ctx.createOscillator();
    const glintGain = this.ctx.createGain();
    glintOsc.type = 'sine';
    glintOsc.frequency.setValueAtTime(1760, now + 0.68);
    glintOsc.frequency.exponentialRampToValueAtTime(2349.32, now + 0.85);
    glintGain.gain.setValueAtTime(0.0001, now + 0.68);
    glintGain.gain.linearRampToValueAtTime(0.055, now + 0.71);
    glintGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
    glintOsc.connect(glintGain);
    glintGain.connect(this.masterGain);
    glintOsc.start(now + 0.68);
    glintOsc.stop(now + 1.6);

    // 3. Blazing sky-pillar ignition impact + radiant Dmaj9 choir chord (2.12s)
    const impactAt = now + 2.12;
    const subBoom = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subBoom.type = 'sine';
    subBoom.frequency.setValueAtTime(125, impactAt);
    subBoom.frequency.exponentialRampToValueAtTime(38, impactAt + 0.55);
    subGain.gain.setValueAtTime(0.0001, impactAt);
    subGain.gain.linearRampToValueAtTime(0.24, impactAt + 0.02);
    subGain.gain.exponentialRampToValueAtTime(0.0001, impactAt + 0.9);
    subBoom.connect(subGain);
    subGain.connect(this.masterGain);
    subBoom.start(impactAt);
    subBoom.stop(impactAt + 0.95);

    const chord = [293.66, 369.99, 440.0, 554.37, 659.25, 880.0, 1174.66];
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = impactAt + idx * 0.04;
      const osc = this.ctx.createOscillator();
      const shimmer = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const sGain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(freq * 2, t);
      sGain.gain.value = 0.2;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.088 - idx * 0.008, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      osc.connect(gain);
      shimmer.connect(sGain);
      sGain.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      shimmer.start(t);
      osc.stop(t + 2.5);
      shimmer.stop(t + 2.5);
    });

    // 4. Stained-glass crystalline sky dome shatter cascade (2.78 -> 3.95s)
    const shards = [2093.0, 1760.0, 2349.32, 1479.98, 2637.02, 1975.53, 1318.51];
    shards.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + 2.78 + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.048 - idx * 0.004, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 1.1);
    });
  }

  public playSelectBlip(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.07);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playWishHover(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.024, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playSoftStep(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const base = 115 + Math.random() * 24;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.06);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.026, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playWaterRipple(skips: number = 1): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const count = Math.max(1, Math.min(4, skips));
    for (let i = 0; i < count; i++) {
      const t = now + i * 0.22;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const base = 420 + i * 95;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.55, t + 0.14);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.07 - i * 0.012, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.48);
    }
  }

  public playCrystalChime(index: number = 0): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [587.33, 659.25, 783.99, 880.0]; // D5, E5, G5, A5
    const f = notes[Math.abs(index) % notes.length];
    [f, f * 1.5, f * 2].forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.04;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.08 / (idx + 1), t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 1.9);
    });
  }

  public playShrineBell(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [293.66, 587.33, 880.0, 1174.66].forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.095 / (i + 1), now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 - i * 0.35);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 3.0);
    });
  }

  public playLanternSpark(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  public dispose(): void {
    if (this.chordTimer !== null) {
      window.clearInterval(this.chordTimer);
      this.chordTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.ambientGain = null;
      this.started = false;
    }
  }
}

export const soundEngine = new WishfieldSoundEngine();

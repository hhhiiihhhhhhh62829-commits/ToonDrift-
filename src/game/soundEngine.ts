export class DriftSoundEngine {
  private ctx: AudioContext | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = false;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (!this.ctx) {
      this.init();
    }
    this.enabled = !this.enabled;
    if (this.ctx && this.ctx.state === 'suspended' && this.enabled) {
      this.ctx.resume().catch(() => {});
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.25 : 0.0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  private init() {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 4-cylinder / rotary JDM exhaust tone
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 3.2;

    const eGain = ctx.createGain();
    eGain.gain.value = 0.28;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 65;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 130;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(eGain);
    eGain.connect(master);

    osc1.start();
    osc2.start();

    this.osc1 = osc1;
    this.osc2 = osc2;
    this.engineFilter = filter;
    this.engineGain = eGain;

    // Shared noise buffer for tire screech & exhaust pops
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = noiseBuffer;

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const sFilter = ctx.createBiquadFilter();
    sFilter.type = 'bandpass';
    sFilter.frequency.value = 1280;
    sFilter.Q.value = 5.5;

    const sGain = ctx.createGain();
    sGain.gain.value = 0;

    noise.connect(sFilter);
    sFilter.connect(sGain);
    sGain.connect(master);
    noise.start();

    this.screechFilter = sFilter;
    this.screechGain = sGain;
  }

  public triggerBackfirePop() {
    if (!this.ctx || !this.enabled || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(240, now);
    bp.frequency.exponentialRampToValueAtTime(95, now + 0.09);
    bp.Q.value = 2.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.11);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, 0.12);
  }

  /** HKS-style JDM turbo blow-off valve "psshhh" flutter on throttle lift */
  public triggerTurboBlowOff() {
    if (!this.ctx || !this.enabled || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2200, now);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4400, now);
    bp.frequency.exponentialRampToValueAtTime(2100, now + 0.24);
    bp.Q.value = 3.2;

    const gain = this.ctx.createGain();
    // Rapid BOV flutter pulses followed by smooth "psshhh" decay
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.42, now + 0.015);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.055);
    gain.gain.linearRampToValueAtTime(0.30, now + 0.085);
    gain.gain.linearRampToValueAtTime(0.10, now + 0.125);
    gain.gain.exponentialRampToValueAtTime(0.008, now + 0.26);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.28);
  }

  /** Metallic crunch + bumper scrape synthesis on wall taps and tandem door rubs */
  public triggerMetallicCrunch(intensity = 0.6) {
    if (!this.ctx || !this.enabled || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.25, Math.min(1.0, intensity));

    // Gritty sheet-metal crunch noise burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const crunchBp = this.ctx.createBiquadFilter();
    crunchBp.type = 'bandpass';
    crunchBp.frequency.setValueAtTime(1650, now);
    crunchBp.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    crunchBp.Q.value = 2.4;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(clamped * 0.72, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);

    src.connect(crunchBp);
    crunchBp.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, 0.24);

    // Metallic inharmonic clang partials
    const clangFreqs = [320, 585, 1140];
    clangFreqs.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(freq * (0.94 + Math.random() * 0.12), now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + 0.14);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(clamped * (0.22 / (idx + 1)), now);
      g.gain.exponentialRampToValueAtTime(0.005, now + 0.15);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.16);
    });
  }

  public triggerImpact(intensity = 0.6) {
    this.triggerMetallicCrunch(intensity);
  }

  public update(rpm: number, throttle: boolean, slipIntensity: number) {
    if (
      !this.ctx ||
      !this.enabled ||
      !this.osc1 ||
      !this.osc2 ||
      !this.engineFilter ||
      !this.engineGain ||
      !this.screechGain ||
      !this.screechFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const baseFreq = 42 + (rpm / 8500) * 155;
    this.osc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.osc2.frequency.setTargetAtTime(baseFreq * 1.99, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(
      throttle ? 580 + (rpm / 8500) * 900 : 320,
      now,
      0.05
    );
    this.engineGain.gain.setTargetAtTime(throttle ? 0.32 : 0.16, now, 0.05);

    const screechVol = Math.min(0.34, slipIntensity * 0.32);
    this.screechGain.gain.setTargetAtTime(screechVol, now, 0.04);
    this.screechFilter.frequency.setTargetAtTime(1080 + slipIntensity * 580, now, 0.05);
  }

  public dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

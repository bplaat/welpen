/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Tiny WebAudio synth for effects and a gentle generative lute-like soundtrack.
export class Sound {
    private ctx: AudioContext | null = null;
    private master!: GainNode;
    private musicBus!: GainNode;
    private noiseBuf!: AudioBuffer;
    private last = new Map<string, number>();
    private musicT = 0;
    private bar = 0;
    muted = false;
    music = true;

    unlock() {
        if (this.ctx) {
            void this.ctx.resume();
            return;
        }
        try {
            const ctx = new AudioContext();
            this.ctx = ctx;
            this.master = ctx.createGain();
            this.master.gain.value = 0.5;
            this.master.connect(ctx.destination);
            this.musicBus = ctx.createGain();
            this.musicBus.gain.value = 0.22;
            this.musicBus.connect(this.master);
            this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
            const d = this.noiseBuf.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        } catch {
            this.ctx = null;
        }
    }

    setMuted(m: boolean) {
        this.muted = m;
        if (this.master) this.master.gain.value = m ? 0 : 0.5;
    }

    private ok(key: string, gap: number) {
        if (!this.ctx || this.muted) return false;
        const now = this.ctx.currentTime;
        if (now - (this.last.get(key) ?? -9) < gap) return false;
        this.last.set(key, now);
        return true;
    }

    private tone(freq: number, dur: number, type: OscillatorType, vol: number, at = 0, slide = 0, bus?: GainNode) {
        const c = this.ctx!,
            t = c.currentTime + at;
        const o = c.createOscillator(),
            g = c.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(bus ?? this.master);
        o.start(t);
        o.stop(t + dur + 0.05);
    }

    private noise(dur: number, vol: number, type: BiquadFilterType, freq: number, at = 0, q = 1) {
        const c = this.ctx!,
            t = c.currentTime + at;
        const s = c.createBufferSource(),
            f = c.createBiquadFilter(),
            g = c.createGain();
        s.buffer = this.noiseBuf;
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        s.connect(f).connect(g).connect(this.master);
        s.start(t, Math.random() * 0.5);
        s.stop(t + dur + 0.05);
    }

    // A short sung vowel: a buzzy voice source through two formant filters (f1, f2 pick the vowel).
    private vowel(f0: number, f1: number, f2: number, dur: number, vol: number, at = 0, glide = 1) {
        const c = this.ctx!,
            t = c.currentTime + at,
            o = c.createOscillator(),
            g = c.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f0, t);
        o.frequency.exponentialRampToValueAtTime(f0 * glide, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        for (const [f, q, v] of [
            [f1, 7, 1],
            [f2, 9, 0.55],
        ]) {
            const b = c.createBiquadFilter(),
                bg = c.createGain();
            b.type = 'bandpass';
            b.frequency.value = f;
            b.Q.value = q;
            bg.gain.value = v;
            o.connect(b).connect(bg).connect(g);
        }
        g.connect(this.master);
        o.start(t);
        o.stop(t + dur + 0.05);
    }

    // Acknowledgement when units are selected or ordered, in a voice that fits the unit.
    voice(kind: 'villager' | 'infantry' | 'archer' | 'cavalry' | 'monk' | 'siege' | 'ship', order: boolean) {
        if (!this.ok('voice', 0.35)) return;
        const p = 0.94 + Math.random() * 0.12; // a little variety between soldiers
        switch (kind) {
            case 'villager':
                order
                    ? this.vowel(175 * p, 500, 900, 0.16, 0.16, 0, 1.15)
                    : (this.vowel(185 * p, 720, 1200, 0.1, 0.14), this.vowel(205 * p, 380, 2100, 0.13, 0.12, 0.1));
                break;
            case 'infantry':
                this.noise(0.05, 0.05, 'highpass', 3000);
                this.vowel(112 * p, order ? 720 : 600, order ? 1150 : 1000, 0.15, 0.18, 0.02, order ? 1.2 : 0.9);
                break;
            case 'archer':
                this.vowel(150 * p, 530, 1850, 0.15, 0.15, 0, order ? 1.12 : 0.95);
                break;
            case 'cavalry':
                this.noise(0.22, 0.12, 'bandpass', 520, 0, 2);
                if (order) this.vowel(430 * p, 900, 1650, 0.3, 0.07, 0.08, 0.7);
                else this.vowel(118 * p, 600, 1000, 0.12, 0.13, 0.12);
                break;
            case 'monk':
                this.vowel(196, 400, 800, 0.45, 0.1);
                this.vowel(294, 400, 800, 0.45, 0.06);
                break;
            case 'siege':
                this.noise(0.3, 0.12, 'bandpass', order ? 380 : 260, 0, 6);
                this.tone(85, 0.25, 'sawtooth', 0.03, 0, 1.3);
                break;
            case 'ship':
                this.noise(0.35, 0.1, 'bandpass', 300, 0, 5);
                this.tone(98, 0.4, 'triangle', 0.08);
                break;
        }
    }

    play(kind: string) {
        switch (kind) {
            case 'click':
                if (this.ok(kind, 0.03)) this.tone(880, 0.06, 'triangle', 0.08);
                break;
            case 'select':
                if (this.ok(kind, 0.08)) {
                    this.tone(520, 0.07, 'triangle', 0.07);
                    this.tone(780, 0.08, 'triangle', 0.05, 0.04);
                }
                break;
            case 'order':
                if (this.ok(kind, 0.08)) this.tone(392, 0.09, 'square', 0.035, 0, 1.3);
                break;
            case 'wood':
                if (this.ok(kind, 0.18)) {
                    this.noise(0.08, 0.18, 'bandpass', 900, 0, 3);
                    this.tone(180, 0.07, 'sine', 0.12);
                }
                break;
            case 'mine':
                if (this.ok(kind, 0.2)) {
                    this.tone(1900 + Math.random() * 300, 0.12, 'triangle', 0.05);
                    this.noise(0.05, 0.1, 'highpass', 3000);
                }
                break;
            case 'build':
                if (this.ok(kind, 0.22)) {
                    this.tone(140, 0.08, 'sine', 0.18);
                    this.noise(0.04, 0.15, 'bandpass', 2400, 0, 2);
                }
                break;
            case 'food':
                if (this.ok(kind, 0.3)) this.noise(0.07, 0.06, 'bandpass', 1600, 0, 1);
                break;
            case 'sword':
                if (this.ok(kind, 0.09)) {
                    this.noise(0.09, 0.2, 'highpass', 2500);
                    this.tone(1200 + Math.random() * 800, 0.15, 'square', 0.025, 0, 0.7);
                }
                break;
            case 'arrow':
                if (this.ok(kind, 0.1)) this.noise(0.18, 0.08, 'bandpass', 2200, 0, 0.8);
                break;
            case 'boom':
                if (this.ok(kind, 0.15)) {
                    this.noise(0.4, 0.35, 'lowpass', 400);
                    this.tone(70, 0.35, 'sine', 0.3, 0, 0.5);
                }
                break;
            case 'death':
                if (this.ok(kind, 0.12)) this.tone(220, 0.25, 'sawtooth', 0.04, 0, 0.4);
                break;
            case 'collapse':
                if (this.ok(kind, 0.3)) {
                    this.noise(1.2, 0.35, 'lowpass', 300);
                    this.tone(55, 0.9, 'sine', 0.3, 0, 0.6);
                }
                break;
            case 'trained':
                if (this.ok(kind, 0.2)) {
                    this.tone(660, 0.12, 'triangle', 0.08);
                    this.tone(990, 0.2, 'triangle', 0.07, 0.09);
                }
                break;
            case 'built':
                if (this.ok(kind, 0.3)) {
                    [523, 659, 784].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.08, i * 0.08));
                }
                break;
            case 'research':
                if (this.ok(kind, 0.3)) {
                    [587, 740, 880, 1175].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.07, i * 0.07));
                }
                break;
            case 'age':
                if (this.ok(kind, 1)) {
                    [392, 392, 523, 659, 784, 1046].forEach((f, i) => {
                        this.tone(f, 0.45, 'sawtooth', 0.045, i * 0.16);
                        this.tone(f / 2, 0.45, 'triangle', 0.06, i * 0.16);
                    });
                }
                break;
            case 'alarm':
                if (this.ok(kind, 4)) {
                    for (let i = 0; i < 2; i++) {
                        this.tone(196, 0.5, 'sawtooth', 0.07, i * 0.6, 1.02);
                        this.tone(294, 0.5, 'sawtooth', 0.05, i * 0.6 + 0.05);
                    }
                }
                break;
            case 'convert':
                if (this.ok(kind, 0.5)) {
                    const c = this.ctx!,
                        t = c.currentTime,
                        o = c.createOscillator(),
                        g = c.createGain();
                    o.type = 'sine';
                    o.frequency.setValueAtTime(330, t);
                    for (let i = 0; i < 6; i++)
                        o.frequency.linearRampToValueAtTime(i % 2 ? 330 : 520, t + 0.12 * (i + 1));
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
                    o.connect(g).connect(this.master);
                    o.start(t);
                    o.stop(t + 0.85);
                }
                break;
            case 'error':
                if (this.ok(kind, 0.3)) this.tone(160, 0.18, 'square', 0.05);
                break;
            case 'win':
                [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.1, i * 0.2));
                break;
            case 'lose':
                [392, 349, 311, 262].forEach((f, i) => this.tone(f, 0.7, 'sawtooth', 0.05, i * 0.35));
                break;
        }
    }

    // Generative music in D dorian: a soft drone plus plucked arpeggios.
    tick(dt: number) {
        if (!this.ctx || this.muted || !this.music) return;
        this.musicT -= dt;
        if (this.musicT > 0) return;
        const beat = 0.42;
        this.musicT = beat;
        const scale = [146.8, 164.8, 174.6, 196, 220, 246.9, 261.6, 293.7, 329.6, 349.2, 392];
        const chords = [
            [0, 2, 4],
            [3, 5, 7],
            [2, 4, 6],
            [0, 3, 5],
        ];
        const ch = chords[Math.floor(this.bar / 8) % chords.length];
        const step = this.bar % 8;
        if (step === 0) this.tone(scale[ch[0]] / 2, beat * 8, 'triangle', 0.05, 0, 0, this.musicBus);
        if (Math.random() < (step % 2 ? 0.45 : 0.8)) {
            const n = ch[Math.floor(Math.random() * 3)] + (Math.random() < 0.3 ? 4 : 0);
            this.tone(
                scale[Math.min(n, scale.length - 1)] * (Math.random() < 0.25 ? 2 : 1),
                beat * 2.2,
                'triangle',
                0.07,
                0,
                0,
                this.musicBus,
            );
        }
        this.bar++;
    }
}

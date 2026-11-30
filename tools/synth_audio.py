#!/usr/bin/env python3
"""Deterministic clean-room audio synthesizer for Clack Clack Rewrite (M4).

Generates 5 original synthesized WAV files from scratch using pure mathematical
oscillators, filtered noise, envelopes, and formant biquad filters (zero
sampling, resampling, or reuse of any original waveforms):

  - mx-blue.wav  : 44.1 kHz, 16-bit mono,   120.00 ms (bright clicky key switch)
  - mx-clear.wav : 44.1 kHz, 16-bit mono,   120.00 ms (warm tactile key switch)
  - crisp.wav    : 44.1 kHz, 16-bit mono,   180.00 ms (crisp high-freq mouse click)
  - g502.wav     : 44.1 kHz, 16-bit mono,   180.00 ms (deeper hollow-body mouse click)
  - duel.wav     : 48.0 kHz, 16-bit stereo, 3000.00 ms (two-cat standoff synth cue)

Usage:
    python tools/synth_audio.py
"""

from __future__ import annotations

import array
import math
import random
import wave
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "assets" / "audio"

TWO_PI = 2.0 * math.pi


# ---------------------------------------------------------------------------
# DSP Primitives (pure Python stdlib, deterministic)
# ---------------------------------------------------------------------------


def biquad_bandpass_coeffs(
    sr: float, fc: float, q: float
) -> tuple[float, float, float, float, float]:
    """Constant-skirt-gain (peak gain = Q) / normalized peak-0dB RBJ bandpass."""
    w0 = TWO_PI * fc / sr
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * q)
    # Constant 0 dB peak gain bandpass: b0 = alpha, b1 = 0, b2 = -alpha
    a0 = 1.0 + alpha
    b0 = alpha / a0
    b1 = 0.0
    b2 = -alpha / a0
    a1 = (-2.0 * cos_w0) / a0
    a2 = (1.0 - alpha) / a0
    return b0, b1, b2, a1, a2


def biquad_lowpass_coeffs(
    sr: float, fc: float, q: float = 0.70710678
) -> tuple[float, float, float, float, float]:
    w0 = TWO_PI * fc / sr
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * q)
    a0 = 1.0 + alpha
    b0 = (1.0 - cos_w0) * 0.5 / a0
    b1 = (1.0 - cos_w0) / a0
    b2 = b0
    a1 = (-2.0 * cos_w0) / a0
    a2 = (1.0 - alpha) / a0
    return b0, b1, b2, a1, a2


def biquad_highpass_coeffs(
    sr: float, fc: float, q: float = 0.70710678
) -> tuple[float, float, float, float, float]:
    w0 = TWO_PI * fc / sr
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * q)
    a0 = 1.0 + alpha
    b0 = (1.0 + cos_w0) * 0.5 / a0
    b1 = -(1.0 + cos_w0) / a0
    b2 = b0
    a1 = (-2.0 * cos_w0) / a0
    a2 = (1.0 - alpha) / a0
    return b0, b1, b2, a1, a2


def apply_biquad(
    samples: list[float], coeffs: tuple[float, float, float, float, float]
) -> list[float]:
    b0, b1, b2, a1, a2 = coeffs
    x1 = x2 = y1 = y2 = 0.0
    out = [0.0] * len(samples)
    for i, x0 in enumerate(samples):
        y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        out[i] = y0
        x2, x1 = x1, x0
        y2, y1 = y1, y0
    return out


def make_noise(n: int, rng: random.Random) -> list[float]:
    gauss = rng.gauss
    return [gauss(0.0, 1.0) for _ in range(n)]


def make_burst_env(
    n: int,
    sr: float,
    start_ms: float,
    attack_ms: float,
    decay_ms: float,
    tail_cut_ms: float | None = None,
) -> list[float]:
    """Exponential attack-decay envelope starting at start_ms."""
    env = [0.0] * n
    start_idx = int(round(start_ms * sr / 1000.0))
    atk_s = max(1e-5, attack_ms / 1000.0)
    dec_s = max(1e-5, decay_ms / 1000.0)
    cut_idx = n if tail_cut_ms is None else min(n, int(round(tail_cut_ms * sr / 1000.0)))
    inv_sr = 1.0 / sr
    exp = math.exp
    for i in range(max(0, start_idx), cut_idx):
        t = (i - start_idx) * inv_sr
        if t < atk_s:
            # Smooth raised-cosine attack
            u = t / atk_s
            a = 0.5 * (1.0 - math.cos(math.pi * u))
        else:
            a = exp(-(t - atk_s) / dec_s)
        env[i] = a
    return env


def add_damped_sine(
    buf: list[float],
    sr: float,
    start_ms: float,
    freq_start: float,
    freq_end: float,
    decay_ms: float,
    amp: float,
    attack_ms: float = 0.3,
    phase0: float = 0.0,
) -> None:
    """Adds a pitch-swept exponentially damped sinusoid into buf in-place."""
    n = len(buf)
    start_idx = max(0, int(round(start_ms * sr / 1000.0)))
    atk_s = max(1e-5, attack_ms / 1000.0)
    dec_s = max(1e-5, decay_ms / 1000.0)
    inv_sr = 1.0 / sr
    phase = phase0
    sin = math.sin
    exp = math.exp
    for i in range(start_idx, n):
        t = (i - start_idx) * inv_sr
        decay = exp(-t / dec_s)
        if decay < 1e-5:
            break
        atk = 1.0 if t >= atk_s else t / atk_s
        f = freq_end + (freq_start - freq_end) * exp(-t / (dec_s * 0.45))
        phase += TWO_PI * f * inv_sr
        buf[i] += amp * atk * decay * sin(phase)


def add_filtered_noise_burst(
    buf: list[float],
    sr: float,
    rng: random.Random,
    start_ms: float,
    attack_ms: float,
    decay_ms: float,
    fc: float,
    q: float,
    amp: float,
    cascades: int = 2,
) -> None:
    """Adds a bandpassed noise burst shaped by an attack-decay envelope."""
    n = len(buf)
    noise = make_noise(n, rng)
    env = make_burst_env(n, sr, start_ms, attack_ms, decay_ms)
    shaped = [noise[i] * env[i] for i in range(n)]
    coeffs = biquad_bandpass_coeffs(sr, fc, q)
    filtered = shaped
    for _ in range(cascades):
        filtered = apply_biquad(filtered, coeffs)
    pk = max((abs(v) for v in filtered), default=1.0)
    if pk > 1e-12:
        scale = amp / pk
        for i in range(n):
            buf[i] += filtered[i] * scale


def apply_edge_fades(buf: list[float], sr: float, fade_in_ms: float = 0.5, fade_out_ms: float = 4.0) -> None:
    """Guarantees click-free start and clean zero end."""
    n = len(buf)
    fi = min(n, int(round(fade_in_ms * sr / 1000.0)))
    fo = min(n, int(round(fade_out_ms * sr / 1000.0)))
    for i in range(fi):
        buf[i] *= 0.5 * (1.0 - math.cos(math.pi * i / max(1, fi)))
    for i in range(fo):
        idx = n - 1 - i
        buf[idx] *= 0.5 * (1.0 - math.cos(math.pi * i / max(1, fo)))


def normalize_peak_dbfs(channels: list[list[float]], target_dbfs: float) -> None:
    """Scales all channels together so max(|sample|) hits target_dbfs."""
    pk = max(max(abs(s) for s in ch) for ch in channels)
    if pk <= 1e-12:
        return
    target_lin = 10.0 ** (target_dbfs / 20.0)
    gain = target_lin / pk
    for ch in channels:
        for i in range(len(ch)):
            ch[i] *= gain


def write_wav_16bit(path: Path, sr: int, channels: list[list[float]]) -> None:
    """Writes 16-bit PCM WAV with hard safety clamp (never clips)."""
    nch = len(channels)
    nf = len(channels[0])
    interleaved = array.array("h", [0] * (nf * nch))
    for i in range(nf):
        base = i * nch
        for c in range(nch):
            v = channels[c][i]
            if v > 0.9999:
                v = 0.9999
            elif v < -0.9999:
                v = -0.9999
            interleaved[base + c] = int(round(v * 32767.0))
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(nch)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(interleaved.tobytes())


# ---------------------------------------------------------------------------
# 1. mx-blue.wav — Keyboard: Bright Clicky Switch (120 ms, 44.1 kHz, mono)
# ---------------------------------------------------------------------------


def synth_mx_blue() -> tuple[int, list[list[float]]]:
    sr = 44100
    n = 5292  # Exact 120.000 ms
    rng = random.Random(104729)
    buf = [0.0] * n

    # Pre-click stem engagement (soft crisp tick at 6 ms)
    add_filtered_noise_burst(buf, sr, rng, 5.5, 1.0, 3.2, fc=7800.0, q=3.2, amp=0.18, cascades=2)

    # Primary click-jacket snap (bright 7.8–8.5 kHz resonance, crisp decay)
    add_filtered_noise_burst(buf, sr, rng, 12.0, 1.4, 3.8, fc=8150.0, q=4.5, amp=0.95, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 12.2, 1.2, 3.4, fc=10100.0, q=3.0, amp=0.44, cascades=2)
    add_damped_sine(buf, sr, 12.6, 8350.0, 7950.0, decay_ms=3.4, amp=0.28, attack_ms=0.8)
    add_damped_sine(buf, sr, 13.0, 6650.0, 6200.0, decay_ms=4.0, amp=0.12, attack_ms=0.9)

    # Subtle keycap plastic body tap (low-mid anchor, kept quiet so centroid stays ~7.8 kHz)
    add_damped_sine(buf, sr, 13.8, 210.0, 135.0, decay_ms=5.0, amp=0.05, attack_ms=0.6)

    # Secondary bottom-out bounce / plate echo (~29 ms, decays below -40 dB by ~46 ms)
    add_filtered_noise_burst(buf, sr, rng, 28.5, 1.2, 4.6, fc=7550.0, q=3.8, amp=0.28, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 33.0, 1.2, 4.4, fc=5400.0, q=2.8, amp=0.10, cascades=2)

    # Gentle high-pass to remove DC and clean fades
    buf = apply_biquad(buf, biquad_highpass_coeffs(sr, 70.0, 0.707))
    apply_edge_fades(buf, sr, fade_in_ms=1.0, fade_out_ms=12.0)
    # Clean zero tail past 58 ms to match crisp mechanical decay
    for i in range(int(sr * 0.056), n):
        buf[i] *= math.exp(-(i - int(sr * 0.056)) / (sr * 0.003))

    normalize_peak_dbfs([buf], -2.2)
    return sr, [buf]


# ---------------------------------------------------------------------------
# 2. mx-clear.wav — Keyboard: Warm Tactile Switch (120 ms, 44.1 kHz, mono)
# ---------------------------------------------------------------------------


def synth_mx_clear() -> tuple[int, list[list[float]]]:
    sr = 44100
    n = 5292  # Exact 120.000 ms
    rng = random.Random(209715)
    buf = [0.0] * n

    # Early tactile leaf bump (subtle muted friction click around 10 ms)
    add_filtered_noise_burst(buf, sr, rng, 9.0, 1.2, 4.5, fc=2950.0, q=2.8, amp=0.10, cascades=2)

    # Pre-bottom stem contact (~24 ms)
    add_filtered_noise_burst(buf, sr, rng, 23.0, 1.4, 4.8, fc=3400.0, q=2.8, amp=0.16, cascades=2)

    # Main damped bottom-out thock (centered 2–4 kHz + 1.6 kHz warmth + 140 Hz body)
    add_filtered_noise_burst(buf, sr, rng, 34.0, 1.0, 2.8, fc=2950.0, q=3.2, amp=0.95, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 34.5, 1.0, 2.8, fc=1700.0, q=2.5, amp=0.36, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 34.2, 0.9, 2.4, fc=4800.0, q=2.8, amp=0.28, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 34.3, 0.7, 2.0, fc=10200.0, q=3.2, amp=0.26, cascades=2)
    add_damped_sine(buf, sr, 34.5, 2750.0, 2350.0, decay_ms=2.4, amp=0.18, attack_ms=0.6)
    add_damped_sine(buf, sr, 34.5, 165.0, 115.0, decay_ms=4.5, amp=0.10, attack_ms=0.6)

    # Subtle keycap rebound / top-out echo (~56 ms, decays cleanly before 76 ms)
    add_filtered_noise_burst(buf, sr, rng, 54.0, 1.0, 3.4, fc=3350.0, q=3.0, amp=0.16, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 55.5, 0.8, 2.8, fc=9800.0, q=3.4, amp=0.14, cascades=2)

    buf = apply_biquad(buf, biquad_highpass_coeffs(sr, 60.0, 0.707))
    apply_edge_fades(buf, sr, fade_in_ms=1.0, fade_out_ms=10.0)
    for i in range(int(sr * 0.082), n):
        buf[i] *= math.exp(-(i - int(sr * 0.082)) / (sr * 0.004))
    normalize_peak_dbfs([buf], -2.3)
    return sr, [buf]


# ---------------------------------------------------------------------------
# 3. crisp.wav — Mouse: High-Freq Microswitch Click (180 ms, 44.1 kHz, mono)
# ---------------------------------------------------------------------------


def synth_crisp() -> tuple[int, list[list[float]]]:
    sr = 44100
    n = 7938  # Exact 180.000 ms
    rng = random.Random(314159)
    buf = [0.0] * n

    # Press microswitch snap (~5 ms): ultra-sharp metal-leaf spring snap (9–13 kHz)
    add_filtered_noise_burst(buf, sr, rng, 4.5, 0.30, 2.8, fc=10300.0, q=3.4, amp=0.74, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 4.6, 0.25, 2.5, fc=13000.0, q=3.8, amp=0.68, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 5.0, 0.35, 3.2, fc=7800.0, q=3.2, amp=0.32, cascades=2)
    add_damped_sine(buf, sr, 4.7, 13050.0, 12550.0, decay_ms=2.3, amp=0.25, attack_ms=0.2)

    # Release microswitch snap (~94 ms): slightly louder, super tight decay
    add_filtered_noise_burst(buf, sr, rng, 93.5, 0.30, 2.7, fc=12100.0, q=3.6, amp=0.95, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 93.8, 0.25, 2.5, fc=9750.0, q=3.2, amp=0.70, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 94.2, 0.35, 3.0, fc=7600.0, q=3.0, amp=0.36, cascades=2)
    add_damped_sine(buf, sr, 94.0, 10150.0, 9800.0, decay_ms=2.4, amp=0.26, attack_ms=0.2)
    add_damped_sine(buf, sr, 94.1, 13150.0, 12800.0, decay_ms=2.1, amp=0.24, attack_ms=0.2)

    # Strict high-pass above 5.5 kHz to keep it ultra-crisp like a microswitch
    buf = apply_biquad(buf, biquad_highpass_coeffs(sr, 5200.0, 0.75))
    apply_edge_fades(buf, sr, fade_in_ms=0.5, fade_out_ms=12.0)
    for i in range(int(sr * 0.112), n):
        buf[i] *= math.exp(-(i - int(sr * 0.112)) / (sr * 0.004))

    normalize_peak_dbfs([buf], -2.5)
    return sr, [buf]


# ---------------------------------------------------------------------------
# 4. g502.wav — Mouse: Deeper Hollow-Shell Click (180 ms, 44.1 kHz, mono)
# ---------------------------------------------------------------------------


def synth_g502() -> tuple[int, list[list[float]]]:
    sr = 44100
    n = 7938  # Exact 180.000 ms
    rng = random.Random(424242)
    buf = [0.0] * n

    # Press click (~6 ms): heavier plastic shell thump + mid-high switch click (~82% of release)
    add_filtered_noise_burst(buf, sr, rng, 5.5, 0.6, 5.2, fc=5100.0, q=2.2, amp=0.56, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 5.7, 0.5, 4.5, fc=10200.0, q=2.4, amp=0.44, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 6.0, 0.8, 6.5, fc=2900.0, q=2.0, amp=0.34, cascades=2)
    # Hollow mouse body resonance (110–185 Hz)
    add_damped_sine(buf, sr, 5.8, 175.0, 118.0, decay_ms=9.5, amp=0.30, attack_ms=0.6)
    add_damped_sine(buf, sr, 6.2, 340.0, 260.0, decay_ms=6.5, amp=0.10, attack_ms=0.7)

    # Subtle internal spring settle murmur between press and release
    add_filtered_noise_burst(buf, sr, rng, 46.0, 2.5, 9.0, fc=3800.0, q=2.5, amp=0.04, cascades=2)

    # Release click (~126 ms): primary peak with fuller rebound snap + body resonance
    add_filtered_noise_burst(buf, sr, rng, 125.0, 0.55, 5.6, fc=5500.0, q=2.4, amp=0.88, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 125.2, 0.50, 4.8, fc=10800.0, q=2.5, amp=0.64, cascades=2)
    add_filtered_noise_burst(buf, sr, rng, 125.5, 0.70, 6.4, fc=3100.0, q=2.1, amp=0.46, cascades=2)
    add_damped_sine(buf, sr, 125.5, 165.0, 112.0, decay_ms=8.5, amp=0.34, attack_ms=0.5)

    buf = apply_biquad(buf, biquad_highpass_coeffs(sr, 55.0, 0.707))
    apply_edge_fades(buf, sr, fade_in_ms=0.8, fade_out_ms=12.0)
    for i in range(int(sr * 0.155), n):
        buf[i] *= math.exp(-(i - int(sr * 0.155)) / (sr * 0.004))

    normalize_peak_dbfs([buf], -3.6)
    return sr, [buf]


# ---------------------------------------------------------------------------
# 5. duel.wav — Two-Cat Standoff Synth Cue (3000 ms, 48.0 kHz, stereo)
# ---------------------------------------------------------------------------


def _interp_curve(t: float, points: list[tuple[float, float]]) -> float:
    """Smooth piecewise-linear interpolation over (time_s, value) knots."""
    if t <= points[0][0]:
        return points[0][1]
    for idx in range(len(points) - 1):
        t0, v0 = points[idx]
        t1, v1 = points[idx + 1]
        if t <= t1:
            u = (t - t0) / max(1e-9, t1 - t0)
            # Cosine smoothstep for organic vocal/formant motion
            s = 0.5 - 0.5 * math.cos(math.pi * u)
            return v0 + (v1 - v0) * s
    return points[-1][1]


def _synth_feline_voice(
    n: int,
    sr: int,
    rng: random.Random,
    f0_knots: list[tuple[float, float]],
    env_knots: list[tuple[float, float]],
    formant1_knots: list[tuple[float, float]],
    formant2_knots: list[tuple[float, float]],
    growl_hz: float,
    growl_depth: float,
    vibrato_hz: float,
    vibrato_cents: float,
    breath_amt: float,
) -> list[float]:
    """Synthesizes an expressive feline growl/yowl purely from oscillators + TV biquads.

    Zero external samples: uses band-limited harmonic glottal waveform + feline
    throat-trill amplitude modulation + time-varying 2-formant vocal tract resonator
    + filtered breathy air noise.
    """
    inv_sr = 1.0 / sr
    sin = math.sin
    cos = math.cos
    gauss = rng.gauss

    # Pre-build glottal source + breath noise
    src = [0.0] * n
    breath = [0.0] * n
    phase = 0.0
    sub_phase = 0.0
    vib_phase = rng.uniform(0.0, TWO_PI)
    gr_phase = rng.uniform(0.0, TWO_PI)

    # Update slow control parameters every 32 samples (~0.67 ms) for efficiency
    ctrl_step = 32
    f0 = f0_knots[0][1]
    env = env_knots[0][1]

    for i in range(n):
        if (i & 31) == 0:
            t = i * inv_sr
            f0 = _interp_curve(t, f0_knots)
            env = _interp_curve(t, env_knots)

        vib_phase += TWO_PI * vibrato_hz * inv_sr
        gr_phase += TWO_PI * growl_hz * inv_sr
        vib_mul = 1.0 + (vibrato_cents / 1200.0) * 0.693 * sin(vib_phase)
        inst_f0 = f0 * vib_mul

        phase += TWO_PI * inst_f0 * inv_sr
        if phase > TWO_PI:
            phase -= TWO_PI
        sub_phase += TWO_PI * (inst_f0 * 0.5) * inv_sr
        if sub_phase > TWO_PI:
            sub_phase -= TWO_PI

        # Rich glottal-like harmonic series (fundamental + 2nd + 3rd + 4th + slight subharmonic)
        # Soft-clipped with tanh for organic animal reed warmth
        raw_glottal = (
            1.00 * sin(phase)
            + 0.68 * sin(2.0 * phase + 0.3)
            + 0.42 * sin(3.0 * phase + 0.7)
            + 0.22 * sin(4.0 * phase + 1.1)
            + 0.14 * sin(sub_phase)
        )
        glottal = math.tanh(0.85 * raw_glottal)

        # Feline throat growl modulation (organic rough rumble)
        trill = 1.0 - growl_depth * (0.5 + 0.5 * sin(gr_phase))
        src[i] = glottal * env * trill
        breath[i] = gauss(0.0, 1.0) * env * breath_amt

    # Time-varying dual-formant resonator (updated every 32 samples)
    out = [0.0] * n
    # Resonator 1 (primary feline yowl formant, ~550-950 Hz)
    x1a = x2a = y1a = y2a = 0.0
    # Resonator 2 (upper feline nasal/snarl formant, ~1100-1650 Hz)
    x1b = x2b = y1b = y2b = 0.0
    b0a = b1a = b2a = a1a = a2a = 0.0
    b0b = b1b = b2b = a1b = a2b = 0.0

    for i in range(n):
        if (i & 31) == 0:
            t = i * inv_sr
            f1 = _interp_curve(t, formant1_knots)
            f2 = _interp_curve(t, formant2_knots)
            b0a, b1a, b2a, a1a, a2a = biquad_bandpass_coeffs(sr, f1, 5.2)
            b0b, b1b, b2b, a1b, a2b = biquad_bandpass_coeffs(sr, f2, 4.2)

        x0 = src[i] + breath[i] * 0.45
        y0a = b0a * x0 + b1a * x1a + b2a * x2a - a1a * y1a - a2a * y2a
        x2a, x1a = x1a, x0
        y2a, y1a = y1a, y0a

        y0b = b0b * x0 + b1b * x1b + b2b * x2b - a1b * y1b - a2b * y2b
        x2b, x1b = x1b, x0
        y2b, y1b = y1b, y0b

        # Blend primary formant (dominant 550-950 Hz) + secondary formant + faint chest body
        out[i] = 1.15 * y0a + 0.24 * y0b + 0.02 * src[i]

    # Gentle band shaping to focus energy in the expressive 300–2200 Hz feline vocal band
    out = apply_biquad(out, biquad_lowpass_coeffs(sr, 2200.0, 0.707))
    out = apply_biquad(out, biquad_highpass_coeffs(sr, 360.0, 0.8))
    return out


def synth_duel() -> tuple[int, list[list[float]]]:
    sr = 48000
    n = 144000  # Exact 3000.000 ms
    rng = random.Random(7772026)

    # Voice A — Resident Cat (panned slightly Right, initiates tense warning & yields at end)
    # Arc: 0.0-0.65s rise (起), 0.65-1.15s hold, 1.15-1.75s peak confrontation (转), 1.80-2.95s retreating grumble (合)
    resident = _synth_feline_voice(
        n=n,
        sr=sr,
        rng=rng,
        f0_knots=[
            (0.00, 310.0),
            (0.25, 365.0),
            (0.55, 425.0),
            (0.85, 380.0),
            (1.15, 410.0),
            (1.42, 460.0),
            (1.68, 415.0),
            (2.00, 355.0),
            (2.35, 320.0),
            (2.58, 385.0),
            (2.85, 295.0),
            (3.00, 270.0),
        ],
        env_knots=[
            (0.00, 0.00),
            (0.12, 0.14),
            (0.28, 0.78),
            (0.58, 1.00),
            (0.82, 0.56),
            (1.05, 0.48),
            (1.30, 0.96),
            (1.52, 0.84),
            (1.78, 0.42),
            (2.00, 0.44),
            (2.24, 0.20),
            (2.52, 0.30),
            (2.76, 0.24),
            (2.94, 0.04),
            (3.00, 0.00),
        ],
        formant1_knots=[
            (0.00, 620.0),
            (0.45, 790.0),
            (0.80, 720.0),
            (1.35, 860.0),
            (1.75, 740.0),
            (2.20, 650.0),
            (2.55, 760.0),
            (2.95, 610.0),
        ],
        formant2_knots=[
            (0.00, 1180.0),
            (0.55, 1400.0),
            (1.40, 1560.0),
            (2.10, 1260.0),
            (2.95, 1120.0),
        ],
        growl_hz=26.0,
        growl_depth=0.22,
        vibrato_hz=5.8,
        vibrato_cents=28.0,
        breath_amt=0.14,
    )

    # Voice B — Challenger Cat (panned slightly Left, steps in during 承/转 to contest the spot)
    challenger = _synth_feline_voice(
        n=n,
        sr=sr,
        rng=rng,
        f0_knots=[
            (0.00, 350.0),
            (0.55, 385.0),
            (0.85, 445.0),
            (1.08, 490.0),
            (1.32, 435.0),
            (1.52, 505.0),
            (1.80, 395.0),
            (2.15, 345.0),
            (2.60, 325.0),
            (3.00, 300.0),
        ],
        env_knots=[
            (0.00, 0.00),
            (0.52, 0.08),
            (0.76, 0.62),
            (0.98, 0.96),
            (1.18, 0.90),
            (1.38, 0.72),
            (1.56, 0.74),
            (1.82, 0.30),
            (2.05, 0.24),
            (2.30, 0.08),
            (2.65, 0.10),
            (2.92, 0.00),
            (3.00, 0.00),
        ],
        formant1_knots=[
            (0.00, 700.0),
            (0.85, 840.0),
            (1.10, 900.0),
            (1.50, 870.0),
            (1.95, 720.0),
            (2.70, 660.0),
        ],
        formant2_knots=[
            (0.00, 1280.0),
            (1.05, 1600.0),
            (1.55, 1680.0),
            (2.30, 1300.0),
            (3.00, 1180.0),
        ],
        growl_hz=31.0,
        growl_depth=0.18,
        vibrato_hz=6.7,
        vibrato_cents=34.0,
        breath_amt=0.16,
    )

    # Independent subtle stereo feline hiss/air tension layer during standoff peak (1.10-1.95 s)
    hiss_l_raw = make_noise(n, rng)
    hiss_r_raw = make_noise(n, rng)
    hiss_l_env = [0.0] * n
    hiss_r_env = [0.0] * n
    inv_sr = 1.0 / sr
    hiss_knots = [
        (0.00, 0.00),
        (0.40, 0.03),
        (1.10, 0.07),
        (1.38, 0.30),
        (1.62, 0.24),
        (1.95, 0.08),
        (2.45, 0.04),
        (2.90, 0.00),
        (3.00, 0.00),
    ]
    cur_e = 0.0
    for i in range(n):
        if (i & 31) == 0:
            cur_e = _interp_curve(i * inv_sr, hiss_knots)
        hiss_l_env[i] = hiss_l_raw[i] * cur_e
        hiss_r_env[i] = hiss_r_raw[i] * cur_e
    bp_hiss = biquad_bandpass_coeffs(sr, 1550.0, 2.0)
    lp_hiss = biquad_lowpass_coeffs(sr, 2600.0, 0.707)
    hiss_l = apply_biquad(apply_biquad(hiss_l_env, bp_hiss), lp_hiss)
    hiss_r = apply_biquad(apply_biquad(hiss_r_env, bp_hiss), lp_hiss)

    # Mix to phase-coherent stereo with gentle left-right standoff imaging:
    # - Resident cat slightly Right (L=0.72, R=1.00)
    # - Challenger cat slightly Left (L=1.00, R=0.72)
    # - Zero Haas delay ensures mono-safe positive L/R correlation (~0.94–0.97)
    left = [0.0] * n
    right = [0.0] * n
    for i in range(n):
        l_val = 0.72 * resident[i] + 0.96 * challenger[i] + 0.34 * hiss_l[i]
        r_val = 1.00 * resident[i] + 0.70 * challenger[i] + 0.36 * hiss_r[i]
        left[i] = math.tanh(l_val * 1.05)
        right[i] = math.tanh(r_val * 1.05)

    # Clean fade-in / fade-out
    apply_edge_fades(left, sr, fade_in_ms=25.0, fade_out_ms=80.0)
    apply_edge_fades(right, sr, fade_in_ms=25.0, fade_out_ms=80.0)

    # Normalize peak to -4.6 dBFS (safe headroom <= -1 dBFS, comfortable direct-to-destination level)
    normalize_peak_dbfs([left, right], -4.6)
    return sr, [left, right]


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------


def main() -> None:
    generators = [
        ("mx-blue.wav", synth_mx_blue),
        ("mx-clear.wav", synth_mx_clear),
        ("crisp.wav", synth_crisp),
        ("g502.wav", synth_g502),
        ("duel.wav", synth_duel),
    ]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for filename, fn in generators:
        sr, channels = fn()
        out_path = OUT_DIR / filename
        write_wav_16bit(out_path, sr, channels)
        dur_ms = 1000.0 * len(channels[0]) / sr
        pk = max(max(abs(s) for s in ch) for ch in channels)
        pk_db = 20.0 * math.log10(max(pk, 1e-12))
        print(
            f"[ok] {out_path.relative_to(ROOT_DIR)} | "
            f"{sr} Hz, 16-bit, {len(channels)}ch, {len(channels[0])} frames ({dur_ms:.2f} ms), "
            f"peak={pk_db:.2f} dBFS"
        )


if __name__ == "__main__":
    main()

"""Builds sounds/pack.js from the downloaded CC0 recordings: the engine, the zombies and Siren Head.

    python -I tools/make_sounds.py <folder of mono 44.1 kHz wavs>

One-shots are cut at the start of the sound, and end where the sound has died away
(or fade out smoothly), so nothing is clipped mid-note.
Loops are made seamless: the end is cross-faded into the start, then the cycle is written
twice so the game can loop the middle of it whatever padding the mp3 decoder adds.
"""
import base64, json, subprocess, sys, tempfile, wave
from pathlib import Path
import numpy as np

SR = 44100
SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parent.parent / 'sounds'
OUT.mkdir(exist_ok=True)


def load(name):
    with wave.open(str(SRC / (name + '.wav'))) as w:
        assert w.getframerate() == SR and w.getnchannels() == 1
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


def db(x):
    return 20 * np.log10(max(float(x), 1e-9))


def env(a, win=0.01):
    n = int(SR * win)
    k = len(a) // n
    return np.sqrt((a[:k * n].reshape(k, n) ** 2).mean(1)) + 1e-9


def peak_to(a, target=-1.0):
    return a * (10 ** (target / 20) / max(float(np.abs(a).max()), 1e-6))


def rate(a, r):
    """Resample: r<1 is slower and lower."""
    idx = np.arange(0, len(a) - 1, r)
    return np.interp(idx, np.arange(len(a)), a).astype(np.float32)


def shot(a, start, end=None, lead_db=-48, tail_db=-52, min_fade=0.05, peak=-1.0):
    """Cut a sound out: skip leading silence, stop where it has died away, fade the last bit."""
    a = a[int(start * SR): int((end if end else len(a) / SR) * SR)].copy()
    e = 20 * np.log10(env(a))
    first = int(np.argmax(e > e.max() - 40))  # the sound starts when it is within 40 dB of its peak
    a = a[max(0, first * int(SR * 0.01) - int(SR * 0.004)):]
    e = 20 * np.log10(env(a))
    top = e.max()
    loud = np.where(e > top - 45)[0]
    last = int(loud[-1]) if len(loud) else len(e) - 1
    a = a[: min(len(a), (last + 6) * int(SR * 0.01))]
    fade = min(max(min_fade, 0.12 * len(a) / SR), 0.35, len(a) / SR / 2)
    for _ in range(2):
        n = int(fade * SR)
        # how loud the sound still is where the fade begins: well under -30 dB means it had really died away
        tail = a[-n - int(0.03 * SR): -n] if len(a) > n + int(0.03 * SR) else a[-int(0.03 * SR):]
        LAST[0] = db(np.sqrt((tail ** 2).mean())) - db(np.abs(a).max())
        if LAST[0] > -30 and fade < 0.3:
            fade = min(0.3, len(a) / SR / 2)  # the recording stops while still sounding: ease it out instead
        else:
            break
    a[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    m = int(0.003 * SR)
    a[:m] *= np.linspace(0, 1, m)
    return peak_to(a, peak)


def steadiest(a, length, step=1.0):
    """Start time of the stretch whose loudness changes least."""
    r = env(a, 0.25)
    w = int(length / 0.25)
    best, at = 9e9, 0
    for i in range(0, len(r) - w, int(step / 0.25)):
        seg = 20 * np.log10(r[i:i + w])
        s = seg.std()
        if s < best:
            best, at = s, i
    return at * 0.25


def loop(a, start, period, xf, search=0.0, rms=-22.0, shape=0.0):
    """A seamless cycle of `period` seconds. Returns (samples written twice, period seconds)."""
    s = int(start * SR)
    p = int(period * SR)
    x = int(xf * SR)
    if search:
        # Nudge the end so the two ends of the cycle line up as closely as possible.
        w = int(0.06 * SR)
        head = a[s:s + w]
        best, bp = -9, p
        for d in range(-int(search * SR), int(search * SR), 16):
            q = p + d
            if s + q + x + w > len(a):
                continue
            tail = a[s + q:s + q + w]
            c = float((head * tail).sum() / (np.linalg.norm(head) * np.linalg.norm(tail) + 1e-9))
            if c > best:
                best, bp = c, q
        p = bp
    if shape:
        # For waves and gusts: pick the length so the swell at the end matches the swell at the start, in loudness.
        def contour(i):
            return 20 * np.log10(env(a[i:i + x], 0.1))
        head = contour(s)
        best, bp = 9e9, p
        for d in range(-int(shape * SR), int(shape * SR), int(0.02 * SR)):
            q = p + d
            if s + q + x > len(a) or q < x * 2:
                continue
            err = float(np.abs(contour(s + q)[:len(head)] - head).mean())
            if err < best:
                best, bp = err, q
        p = bp
    assert s + p + x <= len(a), 'not enough source for the cross-fade'
    cyc = a[s:s + p].copy()
    t = np.linspace(0, np.pi / 2, x)
    cyc[:x] = a[s:s + x] * np.sin(t) + a[s + p:s + p + x] * np.cos(t)
    cyc -= cyc.mean()
    cyc *= 10 ** (rms / 20) / (np.sqrt((cyc ** 2).mean()) + 1e-9)
    cyc = np.clip(cyc, -0.98, 0.98)
    return np.concatenate([cyc, cyc]), p / SR


def to_mp3(a, kbps):
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / 'a.wav'
        mp3 = Path(d) / 'a.mp3'
        with wave.open(str(wav), 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes((np.clip(a, -1, 1) * 32767).astype(np.int16).tobytes())
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(wav), '-ac', '1', '-codec:a', 'libmp3lame',
                        '-b:a', f'{kbps}k', '-write_xing', '1', str(mp3)], check=True)
        return mp3.read_bytes()


def uri(b):
    return 'data:audio/mpeg;base64,' + base64.b64encode(b).decode('ascii')


shots, loops, report = {}, {}, []
LAST = [0.0]


def add(name, a, kbps=80):
    b = to_mp3(a, kbps)
    shots.setdefault(name, []).append(uri(b))
    flag = '   <-- still loud where it ends' if LAST[0] > -30 else ''
    report.append(f'{name}[{len(shots[name]) - 1}] {len(a) / SR:.2f}s {len(b) // 1024}KB  tail {LAST[0]:.0f} dB{flag}')


def addloop(name, a, period, kbps=64):
    b = to_mp3(a, kbps)
    loops[name] = {'url': uri(b), 'period': period}
    report.append(f'LOOP {name} cycle {period:.2f}s file {len(a) / SR:.1f}s {len(b) // 1024}KB')


# ---- one-shots ------------------------------------------------------------------------------
for n in ['01', '02', '03', '04']:
    add('zombie', shot(load(f'zomby-sfx-pack__{n}_zombey'), 0))

# Siren Head's howl, which builds for eight seconds and then fades: the clip the user supplied (18 s, no known licence).
add('siren', shot(load('siren-head'), 0.3, min_fade=0.5), 96)

# ---- loops ----------------------------------------------------------------------------------
a = load('engine-sounds2__engine_sound')
cyc, p = loop(a, 1.0, 8.0, 1.0, search=0.4, rms=-18)
addloop('engine', cyc, p, 72)

js = ('// Generated by tools/make_sounds.py from CC0 recordings (see CREDITS.txt). Do not edit.\n'
      'export default ' + json.dumps({'shots': shots, 'loops': loops}) + ';\n')
(OUT / 'pack.js').write_text(js, encoding='ascii')
print('\n'.join(report))
print(f'pack.js {len(js) / 1e6:.2f} MB')

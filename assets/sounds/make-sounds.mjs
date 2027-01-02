/**
 * Makes every sound of the game from nothing but sums (own work, CC0).
 * From the project folder, with ffmpeg installed:
 *   node assets/sounds/make-sounds.mjs
 */
import { Buffer } from 'node:buffer';
import console from 'node:console';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const R = 32000;
let s = 12345;
const rnd = () => {
  s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
  return s / 2147483648 - 1;
};
const buf = (sec) => new Float32Array(Math.ceil(sec * R));
const env = (t, a, d, p = 1) => (t < 0 ? 0 : t < a ? t / a : Math.exp((-(t - a) / d) * p));
// oscillator with a pitch that can glide; duty<0 = triangle, 0 = sine, else pulse
function tone(
  b,
  at,
  len,
  f0,
  f1,
  vol,
  { duty = 0, a = 0.004, d = len / 3, vib = 0, hold = 0 } = {}
) {
  let ph = 0;
  const n0 = Math.floor(at * R);
  for (let i = 0; i < len * R && n0 + i < b.length; i++) {
    const t = i / R;
    const f =
      f0 *
      Math.pow(f1 / f0, t / len) *
      (1 + vib * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t * 4));
    ph += f / R;
    const x = ph % 1;
    const w =
      duty === 0
        ? Math.sin(2 * Math.PI * ph)
        : duty < 0
          ? 4 * Math.abs(x - 0.5) - 1
          : (x < duty ? 1 : -1) * 0.7;
    const e = t < a ? t / a : t < a + hold ? 1 : Math.exp(-(t - a - hold) / d);
    b[n0 + i] += w * e * vol * Math.min(1, (len - t) * 80);
  }
}
// noise through a state-variable filter that can glide
function noise(b, at, len, c0, c1, q, vol, { a = 0.002, d = len / 3, mode = 'band' } = {}) {
  let lo = 0,
    bp = 0;
  const n0 = Math.floor(at * R);
  for (let i = 0; i < len * R && n0 + i < b.length; i++) {
    const t = i / R,
      c = c0 * Math.pow(c1 / c0, t / len),
      f = 2 * Math.sin((Math.PI * Math.min(c, R / 6.5)) / R);
    const hi = rnd() - lo - bp / q;
    bp += f * hi;
    lo += f * bp;
    const w = mode === 'low' ? lo : mode === 'high' ? hi : bp;
    b[n0 + i] += w * env(t, a, d) * vol * Math.min(1, (len - t) * 80);
  }
}
const S = {
  tap() {
    const b = buf(0.07);
    tone(b, 0, 0.06, 880, 620, 0.4, { duty: 0.5, d: 0.015 });
    return b;
  },
  build() {
    const b = buf(0.28);
    for (const t of [0, 0.11]) {
      noise(b, t, 0.1, 1400, 500, 2, 0.7, { d: 0.02 });
      tone(b, t, 0.12, 210, 120, 0.6, { duty: -1, d: 0.03 });
    }
    return b;
  },
  horn() {
    const b = buf(1.5);
    for (const [f, v] of [
      [146.8, 0.34],
      [220, 0.2],
      [147.9, 0.24],
    ]) {
      tone(b, 0, 0.45, f * 0.94, f, v, { duty: 0.32, a: 0.05, hold: 0.25, d: 0.07 });
      tone(b, 0.45, 1, f * 1.335, f * 1.335, v, {
        duty: 0.32,
        a: 0.04,
        hold: 0.5,
        d: 0.16,
        vib: 0.008,
      });
    }
    return lp(b, 1500);
  },
  arrow() {
    const b = buf(0.2);
    tone(b, 0, 0.07, 420, 190, 0.5, { duty: -1, d: 0.02 });
    noise(b, 0.01, 0.17, 4200, 1500, 1.5, 0.35, { a: 0.02, d: 0.05 });
    return b;
  },
  volley() {
    const b = buf(0.78);
    for (let i = 0; i < 7; i++) {
      const t = i * 0.028 + Math.abs(rnd()) * 0.012;
      tone(b, t, 0.08, 380 + rnd() * 60, 180, 0.28, { duty: -1, d: 0.025 });
    }
    noise(b, 0.1, 0.45, 1200, 5200, 1.2, 0.35, { a: 0.25, d: 0.07 });
    for (let i = 0; i < 9; i++)
      noise(b, 0.45 + Math.abs(rnd()) * 0.18, 0.09, 1900 + rnd() * 700, 600, 2, 0.45, { d: 0.018 });
    return b;
  },
  hit() {
    const b = buf(0.13);
    noise(b, 0, 0.11, 2400, 700, 1.6, 0.8, { d: 0.022 });
    tone(b, 0, 0.1, 240, 110, 0.5, { duty: -1, d: 0.025 });
    return b;
  },
  crit() {
    const b = buf(0.3);
    noise(b, 0, 0.14, 3200, 700, 1.6, 0.9, { d: 0.03 });
    tone(b, 0, 0.14, 300, 80, 0.6, { duty: -1, d: 0.04 });
    tone(b, 0.02, 0.26, 1480, 1480, 0.18, { duty: 0.25, d: 0.07 });
    tone(b, 0.02, 0.26, 2217, 2217, 0.12, { duty: 0.25, d: 0.06 });
    return b;
  },
  raiderFell() {
    const b = buf(0.36);
    tone(b, 0, 0.26, 260, 70, 0.5, { duty: 0.4, d: 0.1 });
    noise(b, 0.16, 0.18, 700, 200, 1.2, 0.8, { d: 0.04, mode: 'low' });
    return lp(b, 2600);
  },
  heroFell() {
    const b = buf(0.95);
    for (const [t, f] of [
      [0, 392],
      [0.17, 311],
      [0.34, 233],
    ])
      tone(b, t, t > 0.3 ? 0.6 : 0.2, f, f * (t > 0.3 ? 0.94 : 1), 0.42, {
        duty: 0.5,
        a: 0.006,
        hold: 0.06,
        d: t > 0.3 ? 0.16 : 0.05,
      });
    noise(b, 0.36, 0.25, 500, 130, 1, 0.6, { d: 0.07, mode: 'low' });
    return lp(b, 2400);
  },
  wallHit() {
    const b = buf(0.16);
    noise(b, 0, 0.14, 900, 350, 3, 0.8, { d: 0.03 });
    tone(b, 0, 0.12, 150, 90, 0.6, { duty: -1, d: 0.03 });
    return b;
  },
  wallBreak() {
    const b = buf(0.8);
    noise(b, 0, 0.5, 900, 160, 0.9, 1, { d: 0.13, mode: 'low' });
    tone(b, 0, 0.3, 110, 45, 0.7, { duty: 0, d: 0.1 });
    for (let i = 0; i < 8; i++)
      noise(b, 0.1 + Math.abs(rnd()) * 0.45, 0.07, 1100 + rnd() * 600, 500, 3, 0.45, { d: 0.015 });
    return b;
  },
  rally() {
    const b = buf(1.15);
    for (const t of [0, 0.13, 0.26]) {
      tone(b, t, 0.16, 130, 62, 0.7, { duty: 0, d: 0.05 });
      noise(b, t, 0.06, 800, 300, 1, 0.3, { d: 0.015 });
    }
    for (const [f, v] of [
      [293.7, 0.22],
      [370, 0.17],
      [440, 0.2],
    ])
      tone(b, 0.27, 0.85, f, f, v, { duty: 0.35, a: 0.015, hold: 0.32, d: 0.16, vib: 0.006 });
    return lp(b, 2800);
  },
  waveWon() {
    const b = buf(1.05);
    [
      [0, 293.7],
      [0.11, 370],
      [0.22, 440],
      [0.33, 587.3],
    ].forEach(([t, f], i) => {
      tone(b, t, i === 3 ? 0.7 : 0.14, f, f, 0.34, {
        duty: 0.5,
        hold: i === 3 ? 0.18 : 0.05,
        d: i === 3 ? 0.16 : 0.03,
      });
      tone(b, t, i === 3 ? 0.7 : 0.14, f / 2, f / 2, 0.28, { duty: -1, hold: 0.05, d: 0.1 });
    });
    return lp(b, 3600);
  },
  lost() {
    const b = buf(1.9);
    [
      [0, 220],
      [0.32, 196],
      [0.64, 174.6],
      [0.96, 146.8],
    ].forEach(([t, f], i) => {
      for (const m of [1, 1.19])
        tone(b, t, i === 3 ? 0.9 : 0.34, f * m, f * m * (i === 3 ? 0.985 : 1), 0.26, {
          duty: 0.4,
          a: 0.02,
          hold: i === 3 ? 0.35 : 0.18,
          d: i === 3 ? 0.2 : 0.06,
        });
    });
    tone(b, 0.96, 0.7, 70, 40, 0.6, { d: 0.2 });
    return lp(b, 1500);
  },
};
function lp(b, c) {
  const k = 1 - Math.exp((-2 * Math.PI * c) / R);
  let y = 0,
    z = 0;
  for (let i = 0; i < b.length; i++) {
    y += k * (b[i] - y);
    z += k * (y - z);
    b[i] = z;
  }
  return b;
}
// loudness in the mix: quiet for what comes often, louder for what matters
const PEAK = {
  tap: 0.3,
  build: 0.5,
  arrow: 0.35,
  hit: 0.45,
  wallHit: 0.45,
  crit: 0.6,
  raiderFell: 0.55,
  volley: 0.75,
  wallBreak: 0.8,
  heroFell: 0.75,
  rally: 0.8,
  horn: 0.8,
  waveWon: 0.75,
  lost: 0.8,
};
// Drive for the noisy ones, whose single peaks would otherwise leave them thin on a phone speaker
const DRIVE = { volley: 3, hit: 3, crit: 2.5, wallHit: 2, wallBreak: 3, arrow: 2, build: 2 };
const OUT = 'public/assets/sounds';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sounds-'));
let total = 0;
for (const [n, f] of Object.entries(S)) {
  const b = f();
  let m = 0,
    dc = 0;
  for (const v of b) dc += v / b.length;
  for (let i = 0; i < b.length; i++) {
    b[i] -= dc;
    m = Math.max(m, Math.abs(b[i]));
  }
  const g = DRIVE[n] ?? 1;
  for (let i = 0; i < b.length; i++) b[i] = Math.tanh((b[i] / m) * g) / Math.tanh(g);
  m = 1;
  // 7 bits of depth and half the rate for a little grit, like the coarse textures
  const o = Buffer.alloc(44 + b.length * 2);
  let h = 0,
    sum = 0;
  for (let i = 0; i < b.length; i++) {
    if (i % 2 === 0) h = Math.round((b[i] / m) * 64) / 64;
    const fade = Math.min(1, (b.length - i) / 200, i / 20);
    const v = (h * 0.45 + (b[i] / m) * 0.55) * PEAK[n] * fade;
    sum += v * v;
    o.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  o.write('RIFF', 0);
  o.writeUInt32LE(36 + b.length * 2, 4);
  o.write('WAVEfmt ', 8);
  o.writeUInt32LE(16, 16);
  o.writeUInt16LE(1, 20);
  o.writeUInt16LE(1, 22);
  o.writeUInt32LE(R, 24);
  o.writeUInt32LE(R * 2, 28);
  o.writeUInt16LE(2, 32);
  o.writeUInt16LE(16, 34);
  o.write('data', 36);
  o.writeUInt32LE(b.length * 2, 40);
  fs.writeFileSync(`${TMP}/${n}.wav`, o);
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    `${TMP}/${n}.wav`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '48k',
    '-map_metadata',
    '-1',
    `${OUT}/${n}.mp3`,
  ]);
  const kb = fs.statSync(`${OUT}/${n}.mp3`).size / 1024;
  total += kb;
  console.log(
    n.padEnd(11),
    (b.length / R).toFixed(2) + 's',
    'rms',
    Math.sqrt(sum / b.length).toFixed(3),
    kb.toFixed(1) + ' KB',
    Number.isFinite(m) ? '' : 'BROKEN'
  );
}
console.log('total', total.toFixed(1), 'KB');

fs.rmSync(TMP, { recursive: true });

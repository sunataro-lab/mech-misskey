/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子法の CFD の結果を描くための計算（Mech-Misskey で追加。2026.12.0-mech.6）。Vue に依存しない。
// 色（渦度は発散型、速さは順序型）、速さの双一次補間、流線（RK2）、流れに乗せる粒子（RK2）。
// 座標は格子の単位で、格子 (x, y) の中心が整数の点 (x, y)。y = 0 が下。速さは代表の速さで割った値

import type { CfdInfo, CfdSnapshot } from '@/utility/cfd-cases.js';

/** 渦度 ωL/U の色を振り切る値（±） */
export const VORT_RANGE = 5;
/** 速さ |u|/U の色を振り切る値（0〜） */
export const SPEED_RANGE = 1.5;

export type Rgb = [number, number, number];

/** 発散型の両端（負は青、正は赤） */
export const DIVERGING_NEG: Rgb = [33, 102, 172];
export const DIVERGING_POS: Rgb = [178, 24, 43];
/** 発散型の中間の既定（明るいテーマの背景に近い淡い色）。暗いテーマでは描く側が背景の色を渡す */
export const DIVERGING_MID: Rgb = [247, 247, 247];

/** 順序型の色の段（viridis を 9 段で近似） */
export const SEQUENTIAL_STOPS: readonly Rgb[] = [
	[68, 1, 84],
	[71, 44, 122],
	[59, 81, 139],
	[44, 113, 142],
	[33, 144, 141],
	[39, 173, 129],
	[92, 200, 99],
	[170, 220, 50],
	[253, 231, 37],
];

/** 固体の格子の色 */
export const SOLID_COLOR: Rgb = [140, 140, 140];

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a: Rgb, b: Rgb, s: number): Rgb {
	return [
		Math.round(a[0] + (b[0] - a[0]) * s),
		Math.round(a[1] + (b[1] - a[1]) * s),
		Math.round(a[2] + (b[2] - a[2]) * s),
	];
}

/** 発散型の色。0 が mid、+range で赤、−range で青に振り切る。NaN は mid */
export function divergingColor(v: number, range: number, mid: Rgb = DIVERGING_MID): Rgb {
	if (!Number.isFinite(v) || !(range > 0)) return [mid[0], mid[1], mid[2]];
	const s = clamp01(Math.abs(v) / range);
	return mix(mid, v < 0 ? DIVERGING_NEG : DIVERGING_POS, s);
}

/** 順序型の色。0 から range まで（外は端の色）。NaN は 0 の色 */
export function sequentialColor(v: number, range: number): Rgb {
	const s = Number.isFinite(v) && range > 0 ? clamp01(v / range) : 0;
	const f = s * (SEQUENTIAL_STOPS.length - 1);
	const k = Math.min(SEQUENTIAL_STOPS.length - 2, Math.floor(f));
	return mix(SEQUENTIAL_STOPS[k], SEQUENTIAL_STOPS[k + 1], f - k);
}

/** CSS の linear-gradient に使う色の並び（凡例用）。mid に CSS の色（var(...) も可）を渡す */
export function divergingGradient(mid: string): string {
	return `linear-gradient(to right, rgb(${DIVERGING_NEG.join(',')}), ${mid}, rgb(${DIVERGING_POS.join(',')}))`;
}

export function sequentialGradient(): string {
	const stops = SEQUENTIAL_STOPS.map((c, k) => `rgb(${c.join(',')}) ${Math.round(100 * k / (SEQUENTIAL_STOPS.length - 1))}%`);
	return `linear-gradient(to right, ${stops.join(', ')})`;
}

/**
 * CSS の色の文字列（#rgb・#rrggbb・#rrggbbaa・rgb()・rgba()）を [r, g, b, a] にする。読めなければ null。
 * 描く側は canvas の fillStyle に一度入れて正規化した文字列を渡す
 */
export function parseCssColor(s: string): [number, number, number, number] | null {
	const t = s.trim().toLowerCase();
	let m = /^#([0-9a-f]{3,8})$/.exec(t);
	if (m != null) {
		const h = m[1];
		if (h.length === 3 || h.length === 4) {
			const d = [...h].map(c => parseInt(c + c, 16));
			return [d[0], d[1], d[2], h.length === 4 ? d[3] / 255 : 1];
		}
		if (h.length === 6 || h.length === 8) {
			const d = [0, 2, 4, 6].map(i => parseInt(h.slice(i, i + 2), 16));
			return [d[0], d[1], d[2], h.length === 8 ? d[3] / 255 : 1];
		}
		return null;
	}
	m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(t);
	if (m != null) {
		let a = 1;
		if (m[4] != null) a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
		const r = [Number(m[1]), Number(m[2]), Number(m[3]), a];
		if (!r.every(Number.isFinite)) return null;
		return [r[0], r[1], r[2], clamp01(r[3])];
	}
	return null;
}

/**
 * 塗る量を ImageData の画素（RGBA、幅 nx・高さ ny）に塗る。y = 0 が下なので上下を反転する。
 * field が null なら流体は mid の色（発散型）か 0 の色（順序型）
 */
export function paintField(
	info: CfdInfo,
	field: Float32Array | null,
	kind: 'vort' | 'speed',
	out: Uint8ClampedArray,
	mid: Rgb = DIVERGING_MID,
	solidColor: Rgb = SOLID_COLOR,
): void {
	const { nx, ny, solid } = info;
	const range = kind === 'vort' ? VORT_RANGE : SPEED_RANGE;
	for (let y = 0; y < ny; y++) {
		const row = ny - 1 - y;
		for (let x = 0; x < nx; x++) {
			const idx = y * nx + x;
			const c = solid[idx] === 1
				? solidColor
				: kind === 'vort'
					? divergingColor(field != null ? field[idx] : 0, range, mid)
					: sequentialColor(field != null ? field[idx] : 0, range);
			const p = (row * nx + x) * 4;
			out[p] = c[0];
			out[p + 1] = c[1];
			out[p + 2] = c[2];
			out[p + 3] = 255;
		}
	}
}

// ---- 補間 ----

/**
 * 点 (x, y) の速さを双一次補間で out に入れる。領域の外（中心を結んだ範囲 [0, nx−1] × [0, ny−1] の外）か、
 * いちばん近い格子が固体なら false（固体の格子の速さは 0 なので、壁の近くは 0 に寄る）
 */
function sampleInto(info: CfdInfo, snap: CfdSnapshot, x: number, y: number, out: [number, number]): boolean {
	const { nx, ny, solid } = info;
	if (!(x >= 0 && x <= nx - 1 && y >= 0 && y <= ny - 1)) return false;
	if (solid[Math.round(y) * nx + Math.round(x)] === 1) return false;
	const x0 = Math.min(nx - 2, Math.floor(x));
	const y0 = Math.min(ny - 2, Math.floor(y));
	const fx = x - x0;
	const fy = y - y0;
	const i00 = y0 * nx + x0;
	const i10 = i00 + 1;
	const i01 = i00 + nx;
	const i11 = i01 + 1;
	const w00 = (1 - fx) * (1 - fy);
	const w10 = fx * (1 - fy);
	const w01 = (1 - fx) * fy;
	const w11 = fx * fy;
	const { ux, uy } = snap;
	out[0] = ux[i00] * w00 + ux[i10] * w10 + ux[i01] * w01 + ux[i11] * w11;
	out[1] = uy[i00] * w00 + uy[i10] * w10 + uy[i01] * w01 + uy[i11] * w11;
	return Number.isFinite(out[0]) && Number.isFinite(out[1]);
}

/** 点 (x, y)（格子の単位）の速さ [u, v]（代表の速さで割った値）。固体・領域の外は null */
export function sample(info: CfdInfo, snap: CfdSnapshot, x: number, y: number): [number, number] | null {
	const out: [number, number] = [0, 0];
	return sampleInto(info, snap, x, y, out) ? out : null;
}

// ---- 流線 ----

/** 流線の積分の刻み [格子]（弧の長さ） */
export const STREAM_STEP = 0.5;
/** 1 本の流線の点の数の上限（点は 2 刻みに 1 つ残すので、長さは 400 格子まで） */
export const STREAM_MAX_POINTS = 400;
/** これより遅いところ（|u|/U）で流線を止める */
export const STREAM_MIN_SPEED = 1e-3;

/** 流線の種（流路は入口の縦に 12 本、キャビティは中に 8 × 8） */
export function streamSeeds(info: CfdInfo): number[] {
	const { nx, ny } = info;
	const seeds: number[] = [];
	if (info.kind === 'cavity') {
		for (let j = 0; j < 8; j++) {
			for (let i = 0; i < 8; i++) seeds.push((i + 0.5) / 8 * (nx - 1), (j + 0.5) / 8 * (ny - 1));
		}
	} else {
		for (let k = 0; k < 12; k++) seeds.push(0.5, (k + 0.5) / 12 * (ny - 1));
	}
	return seeds;
}

/**
 * 1 つの向きに流線を伸ばす（dir = 1 で前向き、−1 で後ろ向き）。
 * 中点法（RK2）で、速さの向きに STREAM_STEP ずつ進む。固体・領域の外・遅いところで止める。
 * 前向きで種の近くに戻ってきたら閉じた線として止め、closed を立てる
 */
function trace(info: CfdInfo, snap: CfdSnapshot, x0: number, y0: number, dir: 1 | -1, maxPoints: number): { pts: number[]; closed: boolean } {
	const pts = [x0, y0];
	const v: [number, number] = [0, 0];
	const h = STREAM_STEP * dir;
	let x = x0;
	let y = y0;
	let travelled = 0;
	let stepCount = 0;
	while (pts.length / 2 < maxPoints) {
		if (!sampleInto(info, snap, x, y, v)) break;
		let s = Math.hypot(v[0], v[1]);
		if (s < STREAM_MIN_SPEED) break;
		const mx = x + 0.5 * h * v[0] / s;
		const my = y + 0.5 * h * v[1] / s;
		if (!sampleInto(info, snap, mx, my, v)) break;
		s = Math.hypot(v[0], v[1]);
		if (s < STREAM_MIN_SPEED) break;
		const nx = x + h * v[0] / s;
		const ny = y + h * v[1] / s;
		if (!sampleInto(info, snap, nx, ny, v)) {
			// 最後の点は残さない（固体・外の中に入る）
			break;
		}
		x = nx;
		y = ny;
		travelled += STREAM_STEP;
		stepCount++;
		if (stepCount % 2 === 0) pts.push(x, y);
		if (travelled > 4 && Math.hypot(x - x0, y - y0) < 0.75 * STREAM_STEP) {
			pts.push(x0, y0);
			return { pts, closed: true };
		}
	}
	if (stepCount % 2 === 1) pts.push(x, y);
	return { pts, closed: false };
}

/**
 * 流線（格子の座標の折れ線 x0, y0, x1, y1, … の配列）。点が 2 つに満たない線は入れない。
 * 流路は入口から前向きだけ、キャビティは前向きと後ろ向きの両方に伸ばしてつなぐ（閉じた線は前向きだけ）
 */
export function streamlines(info: CfdInfo, snap: CfdSnapshot, seeds: number[] = streamSeeds(info)): number[][] {
	const lines: number[][] = [];
	const both = info.kind === 'cavity';
	for (let k = 0; k + 1 < seeds.length; k += 2) {
		const sx = seeds[k];
		const sy = seeds[k + 1];
		if (sample(info, snap, sx, sy) == null) continue;
		const fwd = trace(info, snap, sx, sy, 1, STREAM_MAX_POINTS);
		let line = fwd.pts;
		if (both && !fwd.closed) {
			const back = trace(info, snap, sx, sy, -1, Math.max(1, STREAM_MAX_POINTS - fwd.pts.length / 2 + 1));
			// 後ろ向きを逆に並べ（種を除く）、前向きにつなぐ
			const rev: number[] = [];
			for (let i = back.pts.length - 2; i >= 2; i -= 2) rev.push(back.pts[i], back.pts[i + 1]);
			line = rev.concat(fwd.pts);
		}
		if (line.length >= 4) lines.push(line);
	}
	return lines;
}

// ---- 粒子 ----

/** 粒子の数の上限 */
export const PARTICLE_MAX = 600;

export type CfdParticles = {
	count: number;
	x: Float32Array;
	y: Float32Array;
	/** 生まれてからの時間と寿命（どちらも stepParticles の dt の単位） */
	age: Float32Array;
	life: Float32Array;
	/** 乱数の状態（mulberry32） */
	seed: number;
};

function nextRandom(p: CfdParticles): number {
	// mulberry32
	p.seed = (p.seed + 0x6d2b79f5) | 0;
	let t = p.seed;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 寿命の幅（領域の長い辺の何倍の dt か）。流路は抜けるまで、キャビティは何周か回るまで */
function lifeOf(info: CfdInfo, r: number): number {
	const span = Math.max(info.nx, info.ny);
	return info.kind === 'cavity' ? span * (3 + 3 * r) : span * (1 + r);
}

function isFluid(info: CfdInfo, x: number, y: number): boolean {
	const { nx, ny, solid } = info;
	if (!(x >= 0 && x <= nx - 1 && y >= 0 && y <= ny - 1)) return false;
	return solid[Math.round(y) * nx + Math.round(x)] === 0;
}

/** 粒子を入口（キャビティはふたの下）に置き直す */
function respawn(info: CfdInfo, p: CfdParticles, k: number): void {
	const { nx, ny } = info;
	for (let tries = 0; tries < 20; tries++) {
		let x: number;
		let y: number;
		if (info.kind === 'cavity') {
			x = nextRandom(p) * (nx - 1);
			y = (ny - 1) - nextRandom(p) * Math.min(3, ny - 1);
		} else {
			x = nextRandom(p);
			y = nextRandom(p) * (ny - 1);
		}
		if (isFluid(info, x, y)) {
			p.x[k] = x;
			p.y[k] = y;
			break;
		}
	}
	p.age[k] = 0;
	p.life[k] = lifeOf(info, nextRandom(p));
}

/**
 * 粒子を作る。初めは流体の中に一様に散らす（止まっている間もどこに流れがあるか分かるように）。
 * 寿命は散らばるよう、すでにいくらか経った年齢から始める
 */
export function createParticles(info: CfdInfo, count = PARTICLE_MAX, seed = 1): CfdParticles {
	const n = Math.max(0, Math.min(PARTICLE_MAX, Math.floor(count)));
	const p: CfdParticles = {
		count: n,
		x: new Float32Array(n),
		y: new Float32Array(n),
		age: new Float32Array(n),
		life: new Float32Array(n),
		seed: seed | 0,
	};
	const { nx, ny } = info;
	for (let k = 0; k < n; k++) {
		let placed = false;
		for (let tries = 0; tries < 50 && !placed; tries++) {
			const x = nextRandom(p) * (nx - 1);
			const y = nextRandom(p) * (ny - 1);
			if (isFluid(info, x, y)) {
				p.x[k] = x;
				p.y[k] = y;
				placed = true;
			}
		}
		if (!placed) respawn(info, p, k);
		p.life[k] = lifeOf(info, nextRandom(p));
		p.age[k] = nextRandom(p) * p.life[k];
	}
	return p;
}

/**
 * 粒子を dt だけ進める（中点法 RK2。dt は「代表の速さで 1 格子進む時間」の単位）。
 * 出口・領域の外・固体に入った粒子と、寿命の尽きた粒子は入口（キャビティはふたの下）に置き直す。置き直した数を返す
 */
export function stepParticles(info: CfdInfo, snap: CfdSnapshot, p: CfdParticles, dt: number): number {
	if (!(dt > 0)) return 0;
	const v: [number, number] = [0, 0];
	let reborn = 0;
	for (let k = 0; k < p.count; k++) {
		const x = p.x[k];
		const y = p.y[k];
		let ok = sampleInto(info, snap, x, y, v);
		if (ok) {
			const mx = x + 0.5 * dt * v[0];
			const my = y + 0.5 * dt * v[1];
			ok = sampleInto(info, snap, mx, my, v);
			if (ok) {
				const nx = x + dt * v[0];
				const ny = y + dt * v[1];
				ok = isFluid(info, nx, ny);
				if (ok) {
					p.x[k] = nx;
					p.y[k] = ny;
				}
			}
		}
		p.age[k] += dt;
		if (!ok || p.age[k] > p.life[k]) {
			respawn(info, p, k);
			reborn++;
		}
	}
	return reborn;
}

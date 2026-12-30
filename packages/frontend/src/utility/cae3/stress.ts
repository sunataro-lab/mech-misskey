/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 変位から応力を作り直す（Mech-Misskey で追加）。
// 要素の中の点の応力を、格子の頂点のまわりごとに 2 次の多項式へ最小二乗で当てはめ、頂点の間は 1 次の形状関数でなめらかにつなぐ。
//   O. C. Zienkiewicz, J. Z. Zhu, "The superconvergent patch recovery and a posteriori error estimates. Part 1: The recovery technique,"
//   International Journal for Numerical Methods in Engineering, vol. 33, no. 7, pp. 1331–1364, 1992. doi:10.1002/nme.1620330702

import { NODES, gradient27, shape27 } from '@/utility/cae3/element.js';
import { locate } from '@/utility/cae3/grid.js';
import type { FieldGrid, Grid } from '@/utility/cae3/grid.js';
import type { Vec3 } from '@/utility/cae3/shape.js';

export type { FieldGrid } from '@/utility/cae3/grid.js';

/** 2 次の多項式の項の数と、応力の成分の数（xx, yy, zz, xy, yz, zx） */
const TERMS = 10;
export const COMPONENTS = 6;

/** 当てはめに使う範囲 [升の数]。頂点からこれより遠い点は使わない */
const REACH = 2;

const GRAD = new Float64Array(81);
const VALUES = new Float64Array(NODES);
const S6 = new Float64Array(COMPONENTS);

/** 升 c の局所座標 x での、有限要素の解のままの応力 [MPa] */
export function rawStress(g: Grid, u: Float64Array, c: number, x: number, y: number, z: number, out: Float64Array): void {
	gradient27(x, y, z, g.h, GRAD);
	let xx = 0; let yy = 0; let zz = 0; let xy = 0; let yz = 0; let zx = 0;
	for (let i = 0; i < NODES; i++) {
		const v = 3 * g.nodes[c * NODES + i];
		const a = GRAD[3 * i]; const b = GRAD[3 * i + 1]; const d = GRAD[3 * i + 2];
		const p = u[v]; const q = u[v + 1]; const r = u[v + 2];
		xx += a * p; yy += b * q; zz += d * r;
		xy += b * p + a * q; yz += d * q + b * r; zx += a * r + d * p;
	}
	const tr = g.lam * (xx + yy + zz);
	out[0] = tr + 2 * g.mu * xx; out[1] = tr + 2 * g.mu * yy; out[2] = tr + 2 * g.mu * zz;
	out[3] = g.mu * xy; out[4] = g.mu * yz; out[5] = g.mu * zx;
}

function terms(x: number, y: number, z: number, out: Float64Array): void {
	out[0] = 1; out[1] = x; out[2] = y; out[3] = z;
	out[4] = x * x; out[5] = y * y; out[6] = z * z;
	out[7] = x * y; out[8] = y * z; out[9] = z * x;
}

export type StressField = {
	/** 格子の頂点（i + (n0 + 1) * (j + (n1 + 1) * k)）→ 多項式の番号（無ければ −1） */
	vertexAt: Int32Array;
	/** 多項式の係数。頂点ごとに、成分 6 つ × 項 10 個。変数は、頂点からの距離を升の大きさで割ったもの */
	poly: Float32Array;
};

/** 升の応力を読む点の、位置（升を単位にした格子の座標）・重み・応力 */
function collectSamples(g: Grid, u: Float64Array): { start: Int32Array; at: Float64Array } {
	const start = new Int32Array(g.cells + 1);
	let total = 0;
	for (let c = 0; c < g.cells; c++) {
		total += g.own[c] >= 0 ? g.sampleStart[g.own[c] + 1] - g.sampleStart[g.own[c]] : 8;
		start[c + 1] = total;
	}
	const at = new Float64Array(10 * total);
	const q = 1 / Math.sqrt(3);
	const volume = g.h[0] * g.h[1] * g.h[2];
	for (let c = 0; c < g.cells; c++) {
		const i = g.place[c] % g.n[0]; const j = ((g.place[c] / g.n[0]) | 0) % g.n[1]; const k = (g.place[c] / (g.n[0] * g.n[1])) | 0;
		const cut = g.own[c] >= 0;
		for (let s = start[c]; s < start[c + 1]; s++) {
			let x: number; let y: number; let z: number; let w: number;
			const m = s - start[c];
			if (cut) {
				const o = 4 * (g.sampleStart[g.own[c]] + m);
				x = g.samples[o]; y = g.samples[o + 1]; z = g.samples[o + 2]; w = g.samples[o + 3] / volume;
			} else {
				x = m & 1 ? q : -q; y = m & 2 ? q : -q; z = m & 4 ? q : -q; w = 1 / 8;
			}
			rawStress(g, u, c, x, y, z, S6);
			const o = 10 * s;
			at[o] = i + (x + 1) / 2; at[o + 1] = j + (y + 1) / 2; at[o + 2] = k + (z + 1) / 2; at[o + 3] = w;
			for (let d = 0; d < COMPONENTS; d++) at[o + 4 + d] = S6[d];
		}
	}
	return { start, at };
}

/** 応力の場を作り直す */
export function recoverStress(g: Grid, u: Float64Array): StressField {
	const { start, at } = collectSamples(g, u);
	const m = g.n.map(v => v + 1);
	const vertexAt = new Int32Array(m[0] * m[1] * m[2]).fill(-1);
	const list: number[] = [];
	for (let c = 0; c < g.cells; c++) {
		const i = g.place[c] % g.n[0]; const j = ((g.place[c] / g.n[0]) | 0) % g.n[1]; const k = (g.place[c] / (g.n[0] * g.n[1])) | 0;
		for (let q = 0; q < 8; q++) {
			const v = i + (q & 1) + m[0] * (j + ((q >> 1) & 1) + m[1] * (k + (q >> 2)));
			if (vertexAt[v] < 0) {
				vertexAt[v] = list.length;
				list.push(v);
			}
		}
	}
	const poly = new Float32Array(list.length * COMPONENTS * TERMS);
	const a = new Float64Array(TERMS * TERMS);
	const b = new Float64Array(TERMS * COMPONENTS);
	const t = new Float64Array(TERMS);
	for (let p = 0; p < list.length; p++) {
		const i = list[p] % m[0]; const j = ((list[p] / m[0]) | 0) % m[1]; const k = (list[p] / (m[0] * m[1])) | 0;
		a.fill(0);
		b.fill(0);
		for (let kk = Math.max(0, k - REACH); kk < Math.min(g.n[2], k + REACH); kk++) for (let jj = Math.max(0, j - REACH); jj < Math.min(g.n[1], j + REACH); jj++) for (let ii = Math.max(0, i - REACH); ii < Math.min(g.n[0], i + REACH); ii++) {
			const c = g.cellAt[ii + g.n[0] * (jj + g.n[1] * kk)];
			if (c < 0) continue;
			for (let s = 10 * start[c]; s < 10 * start[c + 1]; s += 10) {
				const x = at[s] - i; const y = at[s + 1] - j; const z = at[s + 2] - k;
				const r = Math.sqrt(x * x + y * y + z * z) / REACH;
				if (r >= 1) continue;
				const w = at[s + 3] * (1 - r) * (1 - r);
				terms(x, y, z, t);
				for (let e = 0; e < TERMS; e++) {
					const v = w * t[e];
					for (let f = 0; f <= e; f++) a[e * TERMS + f] += v * t[f];
					for (let d = 0; d < COMPONENTS; d++) b[e * COMPONENTS + d] += v * at[s + 4 + d];
				}
			}
		}
		fit(a, b);
		for (let d = 0; d < COMPONENTS; d++) for (let e = 0; e < TERMS; e++) poly[(p * COMPONENTS + d) * TERMS + e] = b[e * COMPONENTS + d];
	}
	return { vertexAt, poly };
}

/** a x = b（対称、右辺は 6 本）を解いて、b に入れる。点が足りない向きの係数は 0 に寄せる */
function fit(a: Float64Array, b: Float64Array): void {
	const scale = a[0];
	for (let e = 1; e < TERMS; e++) a[e * TERMS + e] += (e < 4 ? 1e-6 : 1e-4) * scale;
	for (let i = 0; i < TERMS; i++) for (let j = 0; j <= i; j++) {
		let s = a[i * TERMS + j];
		for (let k = 0; k < j; k++) s -= a[i * TERMS + k] * a[j * TERMS + k];
		a[i * TERMS + j] = j < i ? s / a[j * TERMS + j] : Math.sqrt(Math.max(s, 1e-12 * scale));
	}
	for (let d = 0; d < COMPONENTS; d++) {
		for (let i = 0; i < TERMS; i++) {
			let s = b[i * COMPONENTS + d];
			for (let k = 0; k < i; k++) s -= a[i * TERMS + k] * b[k * COMPONENTS + d];
			b[i * COMPONENTS + d] = s / a[i * TERMS + i];
		}
		for (let i = TERMS - 1; i >= 0; i--) {
			let s = b[i * COMPONENTS + d];
			for (let k = i + 1; k < TERMS; k++) s -= a[k * TERMS + i] * b[k * COMPONENTS + d];
			b[i * COMPONENTS + d] = s / a[i * TERMS + i];
		}
	}
}

const LOCAL = new Float64Array(3);
const NO_MOVE: Vec3 = [0, 0, 0];

/**
 * 点 p [mm] の、作り直した応力（out の 0〜5: xx, yy, zz, xy, yz, zx [MPa]）と変位（6〜8 [mm]）。
 * 形のほんの少し外の点は、inward の向きにいちばん近い升の値を延ばす。升が無ければ false
 */
export function fieldAt(g: FieldGrid, u: ArrayLike<number>, field: StressField, p: readonly number[], out: Float64Array, inward: readonly number[] = NO_MOVE): boolean {
	const c = locate(g, p, inward, LOCAL);
	if (c < 0) return false;
	out.fill(0, 0, 9);
	shape27(LOCAL[0], LOCAL[1], LOCAL[2], VALUES);
	for (let i = 0; i < NODES; i++) {
		const v = 3 * g.nodes[c * NODES + i];
		out[6] += VALUES[i] * u[v]; out[7] += VALUES[i] * u[v + 1]; out[8] += VALUES[i] * u[v + 2];
	}
	const i = g.place[c] % g.n[0]; const j = ((g.place[c] / g.n[0]) | 0) % g.n[1]; const k = (g.place[c] / (g.n[0] * g.n[1])) | 0;
	const fx = (LOCAL[0] + 1) / 2; const fy = (LOCAL[1] + 1) / 2; const fz = (LOCAL[2] + 1) / 2;
	for (let q = 0; q < 8; q++) {
		const a = q & 1; const b = (q >> 1) & 1; const d = q >> 2;
		const w = (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (d ? fz : 1 - fz);
		if (w === 0) continue;
		const base = field.vertexAt[i + a + (g.n[0] + 1) * (j + b + (g.n[1] + 1) * (k + d))] * COMPONENTS * TERMS;
		const x = fx - a; const y = fy - b; const z = fz - d;
		for (let s = 0; s < COMPONENTS; s++) {
			const o = base + s * TERMS; const m = field.poly;
			out[s] += w * (m[o] + x * m[o + 1] + y * m[o + 2] + z * m[o + 3] + x * x * m[o + 4] + y * y * m[o + 5] + z * z * m[o + 6] + x * y * m[o + 7] + y * z * m[o + 8] + z * x * m[o + 9]);
		}
	}
	return true;
}

/** ミーゼス応力（6 成分は s の at 番目から） */
export function mises(s: ArrayLike<number>, at = 0): number {
	const a = s[at]; const b = s[at + 1]; const c = s[at + 2]; const d = s[at + 3]; const e = s[at + 4]; const f = s[at + 5];
	return Math.sqrt(Math.max(0, ((a - b) ** 2 + (b - c) ** 2 + (c - a) ** 2) / 2 + 3 * (d * d + e * e + f * f)));
}

/** 最大主応力（いちばん引っ張りの側。対称な 3×3 の固有値を、三角関数の式で出す） */
export function maxPrincipal(s: ArrayLike<number>, at = 0): number {
	const a = s[at]; const b = s[at + 1]; const c = s[at + 2]; const d = s[at + 3]; const e = s[at + 4]; const f = s[at + 5];
	const m = (a + b + c) / 3;
	const x = a - m; const y = b - m; const z = c - m;
	const p = Math.sqrt((x * x + y * y + z * z + 2 * (d * d + e * e + f * f)) / 6);
	if (p === 0) return m;
	const det = (x * (y * z - e * e) - d * (d * z - e * f) + f * (d * e - y * f)) / (2 * p * p * p);
	return m + 2 * p * Math.cos(Math.acos(Math.max(-1, Math.min(1, det))) / 3);
}

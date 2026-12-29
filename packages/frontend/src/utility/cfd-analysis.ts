/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子法の CFD の結果の読み方（Mech-Misskey で追加。2026.12.0-mech.6）。渦度・速さ・力の係数の平均・ストローハル数・キャビティの中心線・CSV。
// 速さは代表の速さで割った値、長さは代表長さで割った値、時刻は t* = tU/L で扱う

import type { CfdInfo, CfdSnapshot } from '@/utility/cfd-cases.js';

export type CfdHistory = { t: number[]; cd: number[]; cl: number[] };

/** 記録の上限（t* あたり 20 点 × 1,000） */
export const CFD_HIST_MAX = 20_000;

export function emptyHistory(): CfdHistory {
	return { t: [], cd: [], cl: [] };
}

/** 様子に付いてきた記録を足す（上限を超えた分は古いものから捨てる） */
export function appendHistory(h: CfdHistory, add: CfdHistory): CfdHistory {
	const t = h.t.concat(add.t);
	const cd = h.cd.concat(add.cd);
	const cl = h.cl.concat(add.cl);
	const drop = Math.max(0, t.length - CFD_HIST_MAX);
	return drop > 0 ? { t: t.slice(drop), cd: cd.slice(drop), cl: cl.slice(drop) } : { t, cd, cl };
}

/** 力の係数の線を描く点の数の上限（多ければ間引く） */
export const PLOT_MAX_POINTS = 1000;

/** 記録を図の点 [t*, 値] にする。多ければ一定の間隔で間引く（最後の点は残す） */
export function thin(t: number[], v: number[]): [number, number][] {
	const stride = Math.max(1, Math.ceil(t.length / PLOT_MAX_POINTS));
	const out: [number, number][] = [];
	for (let k = 0; k < t.length; k += stride) out.push([t[k], v[k]]);
	if (t.length > 0 && (t.length - 1) % stride !== 0) out.push([t[t.length - 1], v[v.length - 1]]);
	return out;
}

/** 渦度 ω L/U（反時計回りが正）。固体と、固体に接する差分は 0 か片側の差分 */
export function vorticity(info: CfdInfo, snap: CfdSnapshot): Float32Array {
	const { nx, ny, solid, L } = info;
	const { ux, uy } = snap;
	const w = new Float32Array(nx * ny);
	const at = (x: number, y: number) => y * nx + x;
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			const idx = at(x, y);
			if (solid[idx] === 1) continue;
			const xl = x > 0 && solid[idx - 1] === 0 ? x - 1 : x;
			const xr = x < nx - 1 && solid[idx + 1] === 0 ? x + 1 : x;
			const yd = y > 0 && solid[idx - nx] === 0 ? y - 1 : y;
			const yu = y < ny - 1 && solid[idx + nx] === 0 ? y + 1 : y;
			const dvdx = xr > xl ? (uy[at(xr, y)] - uy[at(xl, y)]) / (xr - xl) : 0;
			const dudy = yu > yd ? (ux[at(x, yu)] - ux[at(x, yd)]) / (yu - yd) : 0;
			w[idx] = (dvdx - dudy) * L;
		}
	}
	return w;
}

/** 速さ |u|/U */
export function speed(snap: CfdSnapshot): Float32Array {
	const { ux, uy } = snap;
	const s = new Float32Array(ux.length);
	for (let k = 0; k < ux.length; k++) s[k] = Math.hypot(ux[k], uy[k]);
	return s;
}

/** 後ろの部分（t* が全体の from 以降）の平均・最小・最大。点が少なければ null */
export function coefStats(h: CfdHistory, key: 'cd' | 'cl', from = 0.5): { mean: number; min: number; max: number } | null {
	if (h.t.length < 4) return null;
	const t0 = h.t[h.t.length - 1] * from;
	let sum = 0; let cnt = 0; let min = Infinity; let max = -Infinity;
	for (let k = 0; k < h.t.length; k++) {
		if (h.t[k] < t0) continue;
		const v = h[key][k];
		sum += v; cnt++;
		if (v < min) min = v;
		if (v > max) max = v;
	}
	return cnt >= 4 ? { mean: sum / cnt, min, max } : null;
}

/**
 * 揚力係数の線の周期からストローハル数 St = fL/U = 1/T*（後ろの部分の、平均を上向きに横切る時刻の間隔の平均）。
 * 振れ幅が小さい（渦が出ていない）・周期が 2 つに満たないときは null
 */
export function strouhal(h: CfdHistory, from = 0.5, minAmp = 0.02): { st: number; amp: number; periods: number } | null {
	const s = coefStats(h, 'cl', from);
	if (s == null) return null;
	const amp = (s.max - s.min) / 2;
	if (!(amp >= minAmp)) return null;
	const t0 = h.t[h.t.length - 1] * from;
	const ups: number[] = [];
	for (let k = 1; k < h.t.length; k++) {
		if (h.t[k - 1] < t0) continue;
		const a = h.cl[k - 1] - s.mean;
		const b = h.cl[k] - s.mean;
		if (a < 0 && b >= 0) ups.push(h.t[k - 1] + (h.t[k] - h.t[k - 1]) * (-a / (b - a)));
	}
	if (ups.length < 3) return null;
	const T = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
	return T > 0 ? { st: 1 / T, amp, periods: ups.length - 1 } : null;
}

/** キャビティの縦の中心線の横の速さ [y/N, u/U]（壁は格子の中間なので y = (j + 0.5)/N、両端に壁の値を足す） */
export function cavityCenterline(info: CfdInfo, snap: CfdSnapshot): [number, number][] {
	const { nx, ny } = info;
	const out: [number, number][] = [[0, 0]];
	const xa = Math.floor((nx - 1) / 2);
	const xb = Math.ceil((nx - 1) / 2);
	for (let y = 0; y < ny; y++) {
		const u = (snap.ux[y * nx + xa] + snap.ux[y * nx + xb]) / 2;
		out.push([(y + 0.5) / ny, u]);
	}
	out.push([1, 1]);
	return out;
}

/** 線を y で直線補間する（点は y の小さい順） */
export function interpAt(points: readonly [number, number][], y: number): number {
	if (y <= points[0][0]) return points[0][1];
	for (let k = 1; k < points.length; k++) {
		if (y <= points[k][0]) {
			const [y0, v0] = points[k - 1];
			const [y1, v1] = points[k];
			return y1 > y0 ? v0 + (v1 - v0) * (y - y0) / (y1 - y0) : v1;
		}
	}
	return points[points.length - 1][1];
}

/**
 * Ghia, Ghia & Shin（1982）の表 I（縦の中心線の u）。[y, u] の組。
 * 値は二次の資料（教科書・解説の転記）で見たもので、原典の表とは照らし合わせていない
 */
export const GHIA_U: Readonly<Record<number, readonly [number, number][]>> = {
	100: [[0, 0], [0.0547, -0.03717], [0.0625, -0.04192], [0.0703, -0.04775], [0.1016, -0.06434], [0.1719, -0.10150], [0.2813, -0.15662], [0.4531, -0.21090], [0.5, -0.20581], [0.6172, -0.13641], [0.7344, 0.00332], [0.8516, 0.23151], [0.9531, 0.68717], [0.9609, 0.73722], [0.9688, 0.78871], [0.9766, 0.84123], [1, 1]],
	400: [[0, 0], [0.0547, -0.08186], [0.0625, -0.09266], [0.0703, -0.10338], [0.1016, -0.14612], [0.1719, -0.24299], [0.2813, -0.32726], [0.4531, -0.17119], [0.5, -0.11477], [0.6172, 0.02135], [0.7344, 0.16256], [0.8516, 0.29093], [0.9531, 0.55892], [0.9609, 0.61756], [0.9688, 0.68439], [0.9766, 0.75837], [1, 1]],
	1000: [[0, 0], [0.0547, -0.18109], [0.0625, -0.20196], [0.0703, -0.22220], [0.1016, -0.29730], [0.1719, -0.38289], [0.2813, -0.27805], [0.4531, -0.10648], [0.5, -0.06080], [0.6172, 0.05702], [0.7344, 0.18719], [0.8516, 0.33304], [0.9531, 0.46604], [0.9609, 0.51117], [0.9688, 0.57492], [0.9766, 0.65928], [1, 1]],
};

/** Ghia らの表との差の最大（その Re の表が無ければ null） */
export function ghiaError(re: number, line: readonly [number, number][]): number | null {
	const table = GHIA_U[re];
	if (table == null) return null;
	let err = 0;
	for (const [y, u] of table) err = Math.max(err, Math.abs(interpAt(line, y) - u));
	return err;
}

/** 力の係数の記録の CSV（t*, C_D, C_L） */
export function historyCsv(h: CfdHistory): string {
	const rows = ['t_star,cd,cl'];
	for (let k = 0; k < h.t.length; k++) rows.push(`${h.t[k].toFixed(4)},${h.cd[k].toPrecision(6)},${h.cl[k].toPrecision(6)}`);
	return rows.join('\n') + '\n';
}

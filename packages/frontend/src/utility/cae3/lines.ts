/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 形を、格子に沿った平行な直線の束で貫き、直線ごとに形の中にある区間を求める（Mech-Misskey で追加）。
// 直線が三角形の辺や頂点の真上を通っても、隣どうしのどちらか一方だけに当たるように決めるので、閉じた形では必ず偶数回当たる

import type { Cae3Shape } from '@/utility/cae3/shape.js';

export type LineSet = {
	/** 直線の向き（0・1・2 = x・y・z） */
	dir: number;
	/** 直線の位置。向き a = (dir + 1) % 3 と b = (dir + 2) % 3 の座標（小さい順） */
	a: Float64Array;
	b: Float64Array;
	/** 直線（ia + a.length * ib）ごとの、区間の始まりの番号（長さは直線の数 + 1） */
	start: Int32Array;
	/** 区間の両端の座標と、そこの三角形 */
	from: Float64Array;
	to: Float64Array;
	fromTri: Int32Array;
	toTri: Int32Array;
	/** 向きが合わない所（−1 重）と、重なった所（2 重以上）のある直線の数 */
	reversed: number;
	doubled: number;
};

/** 小さい順の列 v で、x 以上になる最初の番号 */
function lowerBound(v: Float64Array, x: number): number {
	let a = 0; let b = v.length;
	while (a < b) {
		const m = (a + b) >> 1;
		if (v[m] < x) a = m + 1; else b = m;
	}
	return a;
}

/**
 * 点 (px, py) が、辺 (ax, ay)→(bx, by) のどちら側か。ちょうど上なら、点を (ε, ε²) だけずらしたとみなす。
 * 辺は、頂点の番号の小さいほうから見て計算する（隣の三角形と必ず逆の符号になるように）
 */
function side(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
	const v = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
	if (v !== 0) return v;
	if (by !== ay) return by > ay ? -0 : 0;
	return bx > ax ? 0 : -0;
}

/** side の符号。値が 0 のときは、0 の符号で見る（1 / 0 と 1 / −0） */
function sign(v: number): number {
	return v > 0 ? 1 : v < 0 ? -1 : 1 / v > 0 ? 1 : -1;
}

/** strip の答え（下と上） */
export const STRIP = new Float64Array(2);

/**
 * 三角形 (xi, yi) のうち、lo ≤ y ≤ hi の帯に入る部分の x の範囲を STRIP に入れる。かからなければ false。
 * 斜めの細長い三角形を、囲む長方形の全部ではなく、通る所だけで調べるために使う
 */
export function strip(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, lo: number, hi: number): boolean {
	let a = Infinity; let b = -Infinity;
	for (let e = 0; e < 3; e++) {
		if (y0 >= lo && y0 <= hi) {
			if (x0 < a) a = x0;
			if (x0 > b) b = x0;
		}
		// 辺が帯の下の線・上の線をまたぐ所
		if ((y0 < lo) !== (y1 < lo)) {
			const x = x0 + (lo - y0) / (y1 - y0) * (x1 - x0);
			if (x < a) a = x;
			if (x > b) b = x;
		}
		if ((y0 > hi) !== (y1 > hi)) {
			const x = x0 + (hi - y0) / (y1 - y0) * (x1 - x0);
			if (x < a) a = x;
			if (x > b) b = x;
		}
		const x = x0; const y = y0;
		x0 = x1; y0 = y1; x1 = x2; y1 = y2; x2 = x; y2 = y;
	}
	STRIP[0] = a; STRIP[1] = b;
	return a <= b;
}

/** 形を直線の束で貫く。tris は調べる三角形（束の範囲にかかるものが全部入っていること。省けば全部） */
export function castLines(s: Cae3Shape, dir: number, a: Float64Array, b: Float64Array, tris?: ArrayLike<number>): LineSet {
	const da = (dir + 1) % 3; const db = (dir + 2) % 3;
	const v = s.vertices;
	const nt = tris?.length ?? s.tri.length / 3;
	let cap = 2 * a.length * b.length + 64;
	let line = new Int32Array(cap);
	let depth = new Float64Array(cap);
	/** 三角形の番号 × 2 + （入るとき 1） */
	let hit = new Int32Array(cap);
	let n = 0;
	// 行ごとの範囲は、丸めの分だけ広く取る。当たるかどうかは side で決める
	const slack = 1e-6 * Math.max(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]);
	for (let k = 0; k < nt; k++) {
		const t = tris == null ? k : tris[k];
		const i0 = s.tri[3 * t]; const i1 = s.tri[3 * t + 1]; const i2 = s.tri[3 * t + 2];
		const a0 = v[3 * i0 + da]; const a1 = v[3 * i1 + da]; const a2 = v[3 * i2 + da];
		const b0 = v[3 * i0 + db]; const b1 = v[3 * i1 + db]; const b2 = v[3 * i2 + db];
		const aHi = Math.max(a0, a1, a2); const bHi = Math.max(b0, b1, b2);
		const ja = lowerBound(a, Math.min(a0, a1, a2)); const jb = lowerBound(b, Math.min(b0, b1, b2));
		if (ja >= a.length || jb >= b.length || a[ja] > aHi || b[jb] > bHi) continue;
		const z0 = v[3 * i0 + dir]; const z1 = v[3 * i1 + dir]; const z2 = v[3 * i2 + dir];
		const zLo = Math.min(z0, z1, z2); const zHi = Math.max(z0, z1, z2);
		if ((a0 === a1 && b0 === b1) || (a1 === a2 && b1 === b2) || (a2 === a0 && b2 === b0)) continue;
		const wide = ja + 3 < a.length && a[ja + 3] <= aHi;
		for (let q = jb; q < b.length && b[q] <= bHi; q++) {
			let from = ja; let aEnd = aHi;
			if (wide) {
				if (!strip(a0, b0, a1, b1, a2, b2, b[q] - slack, b[q] + slack)) continue;
				from = Math.max(ja, lowerBound(a, STRIP[0] - slack));
				aEnd = Math.min(aHi, STRIP[1] + slack);
			}
			for (let p = from; p < a.length && a[p] <= aEnd; p++) {
				const x = a[p]; const y = b[q];
				const e2 = i0 < i1 ? side(a0, b0, a1, b1, x, y) : -side(a1, b1, a0, b0, x, y);
				const e0 = i1 < i2 ? side(a1, b1, a2, b2, x, y) : -side(a2, b2, a1, b1, x, y);
				const g = sign(e2);
				if (sign(e0) !== g) continue;
				const e1 = i2 < i0 ? side(a2, b2, a0, b0, x, y) : -side(a0, b0, a2, b2, x, y);
				if (sign(e1) !== g) continue;
				const sum = e0 + e1 + e2;
				const z = sum === 0 ? (zLo + zHi) / 2 : (e0 * z0 + e1 * z1 + e2 * z2) / sum;
				if (n === cap) {
					cap *= 2;
					const line2 = new Int32Array(cap); line2.set(line); line = line2;
					const depth2 = new Float64Array(cap); depth2.set(depth); depth = depth2;
					const hit2 = new Int32Array(cap); hit2.set(hit); hit = hit2;
				}
				line[n] = p + a.length * q;
				depth[n] = Math.min(zHi, Math.max(zLo, z));
				hit[n++] = 2 * t + (g < 0 ? 1 : 0);
			}
		}
	}
	// 直線ごとに集めて、手前から並べる
	const lines = a.length * b.length;
	const at = new Int32Array(lines + 1);
	for (let i = 0; i < n; i++) at[line[i] + 1]++;
	for (let i = 0; i < lines; i++) at[i + 1] += at[i];
	const fill = at.slice();
	const order = new Int32Array(n);
	for (let i = 0; i < n; i++) order[fill[line[i]]++] = i;
	const start = new Int32Array(lines + 1);
	const from = new Float64Array(n); const to = new Float64Array(n);
	const fromTri = new Int32Array(n); const toTri = new Int32Array(n);
	const eps = 1e-6 * Math.max(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]);
	let count = 0;
	let reversed = 0;
	let doubled = 0;
	for (let l = 0; l < lines; l++) {
		start[l] = count;
		const row = order.subarray(at[l], at[l + 1]);
		if (row.length === 0) continue;
		// 同じ深さなら、出るほうを先にする（厚みの無いすき間で 2 重に見えないように）
		row.sort((i, j) => depth[i] - depth[j] || (hit[i] & 1) - (hit[j] & 1));
		let w = 0;
		let back = false; let twice = false;
		for (let i = 0; i < row.length; i++) {
			const k = row[i];
			const next = w + ((hit[k] & 1) === 1 ? 1 : -1);
			if (w <= 0 && next === 1) {
				from[count] = depth[k];
				fromTri[count] = hit[k] >> 1;
			} else if (w === 1 && next === 0) {
				to[count] = depth[k];
				toTri[count] = hit[k] >> 1;
				if (to[count] > from[count]) count++;
			}
			w = next;
			const len = i + 1 < row.length ? depth[row[i + 1]] - depth[k] : 0;
			if (len > eps && w < 0) back = true;
			if (len > eps && w > 1) twice = true;
		}
		if (back || w !== 0) reversed++;
		if (twice) doubled++;
	}
	start[lines] = count;
	return { dir, a, b, start, from: from.slice(0, count), to: to.slice(0, count), fromTri: fromTri.slice(0, count), toTri: toTri.slice(0, count), reversed, doubled };
}

/** 直線 l の上の、座標 x の所が形の中か */
export function insideAt(set: LineSet, l: number, x: number): boolean {
	for (let i = set.start[l]; i < set.start[l + 1]; i++) if (x >= set.from[i] && x <= set.to[i]) return true;
	return false;
}

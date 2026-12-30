/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元の CAE の試験に使う形（三角形の列。面は外向き）。Mech-Misskey で追加

export type P3 = [number, number, number];

export class Soup {
	public readonly out: number[] = [];

	public tri(a: P3, b: P3, c: P3): void {
		this.out.push(...a, ...b, ...c);
	}

	/** 四角形 a→b→c→d（外から見て反時計回り） */
	public quad(a: P3, b: P3, c: P3, d: P3): void {
		this.tri(a, b, c);
		this.tri(a, c, d);
	}

	public map(f: (p: P3) => P3): Soup {
		const s = new Soup();
		for (let i = 0; i < this.out.length; i += 3) s.out.push(...f([this.out[i], this.out[i + 1], this.out[i + 2]]));
		return s;
	}
}

/** 直方体。三角形の番号は、−x が 0・1、+x が 2・3、−y が 4・5、+y が 6・7、−z が 8・9、+z が 10・11 */
export function box(lx: number, ly: number, lz: number, o: P3 = [0, 0, 0]): Soup {
	const s = new Soup();
	const p = (i: number, j: number, k: number): P3 => [o[0] + i * lx, o[1] + j * ly, o[2] + k * lz];
	s.quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0));
	s.quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1));
	s.quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1));
	s.quad(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0));
	s.quad(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0));
	s.quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1));
	return s;
}

/** 軸のどれともそろわない向きへの回転（z まわりに a、そのあと y まわりに b） */
export function tilt(a = 0.5, b = 0.3): { to: (p: P3) => P3; back: (p: P3) => P3 } {
	const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
	const r = [[ca * cb, -sa, ca * sb], [sa * cb, ca, sa * sb], [-sb, 0, cb]];
	return {
		to: p => r.map(q => q[0] * p[0] + q[1] * p[1] + q[2] * p[2]) as P3,
		back: p => [0, 1, 2].map(c => r[0][c] * p[0] + r[1][c] * p[1] + r[2][c] * p[2]) as P3,
	};
}

/** 1/8 の球面（半径 r）を n² 個の三角形に分ける。outward なら原点と反対を向く */
function octant(s: Soup, r: number, n: number, outward: boolean): void {
	const at = (i: number, j: number): P3 => {
		const v: P3 = [n - i - j, i, j];
		const l = Math.hypot(...v);
		return v.map(x => r * x / l) as P3;
	};
	const put = (a: P3, b: P3, c: P3) => (outward ? s.tri(a, b, c) : s.tri(a, c, b));
	for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
		put(at(i, j), at(i + 1, j), at(i, j + 1));
		if (i + j + 2 <= n) put(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
	}
}

/** 1/4 の円弧の上の向き（軸 p から軸 q へ、octant の縁と同じ点） */
function arc(p: number, q: number, n: number): P3[] {
	return Array.from({ length: n + 1 }, (_, i) => {
		const v: P3 = [0, 0, 0];
		v[p] = n - i;
		v[q] = i;
		const l = Math.hypot(...v);
		return v.map(x => x / l) as P3;
	});
}

const scale = (p: P3, k: number): P3 => p.map(x => x * k) as P3;

/** 中空の球（内半径 a、外半径 b）の 1/8。はじめの n² 個が内面 */
export function hollowSphere(a: number, b: number, n: number): Soup {
	const s = new Soup();
	octant(s, a, n, false);
	octant(s, b, n, true);
	for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
		const d = arc(p, q, n);
		// 平面 (3 − p − q) = 0。外向きは負の向き
		for (let i = 0; i < n; i++) s.quad(scale(d[i], a), scale(d[i + 1], a), scale(d[i + 1], b), scale(d[i], b));
	}
	return s;
}

/** 真ん中に半径 a の球の空洞がある、1 辺 2L の立方体の 1/8。はじめの n² 個が空洞の面（n は偶数） */
export function cavityCube(a: number, L: number, n: number): Soup {
	const s = new Soup();
	octant(s, a, n, false);
	const rim = (d: P3) => scale(d, L / Math.max(...d));
	const corner: P3 = [L, L, L];
	for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
		const d = arc(p, q, n);
		for (let i = 0; i < n; i++) s.quad(scale(d[i], a), scale(d[i + 1], a), rim(d[i + 1]), rim(d[i]));
	}
	for (let f = 0; f < 3; f++) {
		// 軸 f の座標が L の面。縁の点は、2 つの対称面の縁と共有する
		const p = (f + 1) % 3; const q = (f + 2) % 3;
		const alongP = arc(f, p, n).slice(0, n / 2 + 1).map(rim); // 軸 p に沿って伸びる縁
		const alongQ = arc(q, f, n).slice(n / 2).map(rim); // 軸 q の側から戻る縁
		const loop = [...alongQ, ...alongP.slice(1)];
		for (let i = 0; i + 1 < loop.length; i++) s.tri(corner, loop[i], loop[i + 1]);
	}
	return s;
}

/** 円い穴（半径 r）のある板（幅 2w、高さ 2h、厚さ t）の 1/4。穴の中心が原点。x = 0 と y = 0 が対称面 */
export function plateWithHole(r: number, w: number, h: number, t: number, n: number): Soup {
	const s = new Soup();
	const inner: [number, number][] = [];
	const outer: [number, number][] = [];
	const corner = Math.atan2(h, w);
	for (let i = 0; i <= n; i++) {
		// 角を通るように、角までと角からを半分ずつに分ける
		const a = i <= n / 2 ? corner * i / (n / 2) : corner + (Math.PI / 2 - corner) * (i - n / 2) / (n / 2);
		const c = i === n ? 0 : Math.cos(a); const d = i === 0 ? 0 : Math.sin(a);
		inner.push([r * c, r * d]);
		outer.push(i === n / 2 ? [w, h] : i < n / 2 ? [w, w * d / c] : [h * c / d, h]);
	}
	const at = (p: [number, number], z: number): P3 => [p[0], p[1], z];
	for (let i = 0; i < n; i++) {
		const [a, b, c, d] = [inner[i], outer[i], outer[i + 1], inner[i + 1]];
		s.quad(at(a, t), at(b, t), at(c, t), at(d, t));
		s.quad(at(a, 0), at(d, 0), at(c, 0), at(b, 0));
		s.quad(at(b, 0), at(c, 0), at(c, t), at(b, t));
		s.quad(at(a, 0), at(a, t), at(d, t), at(d, 0));
	}
	s.quad(at(inner[0], 0), at(outer[0], 0), at(outer[0], t), at(inner[0], t));
	s.quad(at(inner[n], 0), at(inner[n], t), at(outer[n], t), at(outer[n], 0));
	return s;
}

/** バイナリの STL にする */
export function toBinaryStl(tris: ArrayLike<number>): ArrayBuffer {
	const n = tris.length / 9;
	const buf = new ArrayBuffer(84 + 50 * n);
	const v = new DataView(buf);
	v.setUint32(80, n, true);
	for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) v.setFloat32(84 + 50 * t + 12 + 4 * k, tris[9 * t + k], true);
	return buf;
}

/** 重心が条件に合う三角形の番号 */
export function trianglesWhere(tris: ArrayLike<number>, f: (center: P3) => boolean): number[] {
	const out: number[] = [];
	for (let t = 0; t < tris.length / 9; t++) {
		const c = [0, 1, 2].map(d => (tris[9 * t + d] + tris[9 * t + 3 + d] + tris[9 * t + 6 + d]) / 3) as P3;
		if (f(c)) out.push(t);
	}
	return out;
}

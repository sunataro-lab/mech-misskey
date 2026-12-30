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

/** 円い穴の開いた板の一部: 真ん中が (cx, 0)、半径 r の穴と、x0〜x1 × −h〜h の外周。open の x の側面は作らない（隣とつなぐ） */
function holedPart(s: Soup, cx: number, r: number, x0: number, x1: number, h: number, t: number, angles: number[], open: number | null): void {
	const onEdge = (a: number): [number, number] => {
		const c = Math.cos(a); const d = Math.sin(a);
		const kx = Math.abs(c) < 1e-12 ? Infinity : ((c > 0 ? x1 : x0) - cx) / c;
		const ky = Math.abs(d) < 1e-12 ? Infinity : h / Math.abs(d);
		return kx < ky ? [c > 0 ? x1 : x0, kx * d] : [cx + ky * c, d > 0 ? h : -h];
	};
	const corners = [[x0, -h], [x1, -h], [x1, h], [x0, h]] as [number, number][];
	const at = (p: [number, number], z: number): P3 => [p[0], p[1], z];
	const n = angles.length;
	for (let i = 0; i < n; i++) {
		const a0 = angles[i]; const a1 = i + 1 < n ? angles[i + 1] : angles[0] + 2 * Math.PI;
		const [a, d] = [a0, i + 1 < n ? angles[i + 1] : angles[0]].map(q => [cx + r * Math.cos(q), r * Math.sin(q)] as [number, number]);
		// 2 つの向きの間にある角も通る
		const between = corners.map(c => ({ c, q: (Math.atan2(c[1], c[0] - cx) - a0 + 4 * Math.PI) % (2 * Math.PI) })).filter(({ q }) => q > 1e-9 && q < a1 - a0 - 1e-9).sort((p, q) => p.q - q.q).map(({ c }) => c);
		const chain = [onEdge(a0), ...between, onEdge(a1)];
		s.quad(at(a, 0), at(a, t), at(d, t), at(d, 0));
		for (let k = 0; k + 1 < chain.length; k++) {
			const [b, c] = [chain[k], chain[k + 1]];
			if (b[0] !== open || c[0] !== open) s.quad(at(b, 0), at(c, 0), at(c, t), at(b, t));
			s.tri(at(a, t), at(b, t), at(c, t));
			s.tri(at(a, 0), at(c, 0), at(b, 0));
		}
		const last = chain[chain.length - 1];
		s.tri(at(a, t), at(last, t), at(d, t));
		s.tri(at(a, 0), at(d, 0), at(last, 0));
	}
}

/** 不ぞろいな分け方の幅。いちばん広い所は、狭い所の 3 倍 */
const UNEVEN = [1, 3, 1.4, 2.2, 1, 2.7, 1.8, 3, 1.2, 2.5];

/** 円を n 個に分けた角度（0〜2π）。uneven なら、間隔を 1〜3 倍に散らす */
export function circleAngles(n: number, uneven = false): number[] {
	const w = Array.from({ length: n }, (_, i) => (uneven ? UNEVEN[i % UNEVEN.length] : 1));
	const total = w.reduce((a, b) => a + b);
	let sum = uneven ? 0.13 : 0;
	return w.map(v => 2 * Math.PI * (sum += v) / total % (2 * Math.PI)).sort((a, b) => a - b);
}

/** 0〜1 の、毎回同じ並びの乱数 */
export function seeded(seed: number): () => number {
	return () => (seed = seed * 48271 % 2147483647) / 2147483647;
}

export type Patch = {
	soup: Soup;
	/** 面の上の点と、式で出した法線と、点の受け持つ面積 */
	samples: { x: P3; n: P3; w: number }[];
};

/** 曲面 f(u, v) を、us × vs の格子で三角形に分ける（対角線の向きはばらばら）。us が 1 周なら、終わりを始まりの点につなぐ */
export function gridPatch(f: (u: number, v: number) => { x: P3; n: P3 }, us: number[], vs: number[], random: () => number): Patch {
	const out: Patch = { soup: new Soup(), samples: [] };
	const closed = Math.abs(us[us.length - 1] - us[0] - 2 * Math.PI) < 1e-9;
	for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < vs.length; j++) {
		const [a, b, c, d] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([k, l]) => f(closed && k === us.length - 1 ? us[0] : us[k], vs[l]).x);
		const { n } = f((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2);
		let area = 0;
		for (const [p, q, r] of random() < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
			const e = q.map((v, k) => v - p[k]); const g = r.map((v, k) => v - p[k]);
			const m = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
			const size = Math.hypot(...m) / 2;
			if (size < 1e-9) continue;
			area += size;
			if (m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > 0) out.soup.tri(p, q, r); else out.soup.tri(p, r, q);
		}
		for (const s of [0.21, 0.5, 0.79]) for (const t of [0.21, 0.5, 0.79]) out.samples.push({ ...f(us[i] + s * (us[i + 1] - us[i]), vs[j] + t * (vs[j + 1] - vs[j])), w: area / 9 });
	}
	return out;
}

/** 穴が 1 つのてこ: 半径 5 の穴の中心が原点。x は −10〜110、y は ±10、厚さ 5 */
export function lever(angles: number[]): Soup {
	const s = new Soup();
	holedPart(s, 0, 5, -10, 110, 10, 5, angles, null);
	return s;
}

/** 穴が 2 つのはり: 半径 3 の穴の中心が x = 0 と 100。x は −8〜108、y は ±8、厚さ 5 */
export function twoPinBeam(angles: number[]): Soup {
	const s = new Soup();
	holedPart(s, 0, 3, -8, 50, 8, 5, angles, 50);
	// 真ん中の継ぎ目の点がそろうように、左右を裏返した角度にする
	holedPart(s, 100, 3, 50, 108, 8, 5, angles.map(a => (3 * Math.PI - a) % (2 * Math.PI)).sort((a, b) => a - b), 50);
	return s;
}

/** 回転体。profile は [半径, z] の列（下から上へ。両端の半径が 0 でなければ、平らなふたをする） */
export function turned(profile: [number, number][], angles: number[]): Soup {
	const s = new Soup();
	const [first, last] = [profile[0], profile[profile.length - 1]];
	const line: [number, number][] = [...(first[0] > 0 ? [[0, first[1]] as [number, number]] : []), ...profile, ...(last[0] > 0 ? [[0, last[1]] as [number, number]] : [])];
	const p = ([r, z]: [number, number], a: number): P3 => (r === 0 ? [0, 0, z] : [r * Math.cos(a), r * Math.sin(a), z]);
	for (let i = 0; i < angles.length; i++) {
		const a = angles[i]; const b = angles[(i + 1) % angles.length];
		for (let k = 0; k + 1 < line.length; k++) {
			if (line[k][0] > 0) s.tri(p(line[k], a), p(line[k], b), p(line[k + 1], line[k + 1][0] > 0 ? b : a));
			if (line[k + 1][0] > 0) s.tri(p(line[k], a), p(line[k + 1], b), p(line[k + 1], a));
		}
	}
	return s;
}

/** 断面が多角形（反時計回り。原点から見て凸）の柱。高さ t */
export function prism(outline: [number, number][], t: number): Soup {
	const s = new Soup();
	outline.forEach((a, i) => {
		const b = outline[(i + 1) % outline.length];
		s.quad([...a, 0], [...b, 0], [...b, t], [...a, t]);
		s.tri([0, 0, 0], [...b, 0], [...a, 0]);
		s.tri([0, 0, t], [...a, t], [...b, t]);
	});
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

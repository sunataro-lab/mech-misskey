/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の三角形の列から、閉じた形を作る（Mech-Misskey で追加）。
// 頂点をまとめ、辺が閉じているか・向きがそろっているか・自分と交わらないかを確かめる。直すことはしない。
// 三角形の番号は、もとのファイルの順（つぶれた三角形を除く前）で外に見せる

import { CAE3_LIMITS } from '@/utility/cae3/limits.js';

/** STL の単位と、1 単位が何 mm か（STL には単位が無いので、必ず選んでもらう） */
export const CAE3_UNITS = { mm: 1, cm: 10, m: 1000, inch: 25.4 } as const;

export type Cae3Unit = keyof typeof CAE3_UNITS;

export type Vec3 = [number, number, number];

export type Cae3Shape = {
	/** まとめた頂点 [mm] */
	vertices: Float64Array;
	/** 三角形の頂点の番号。頂点が 2 つ以上重なる三角形は入っていない */
	tri: Int32Array;
	/** 三角形 → もとのファイルの番号 */
	origin: Int32Array;
	/** もとのファイルの番号 → 三角形（除いたものは −1） */
	fromOrigin: Int32Array;
	/** 外向きの単位法線（面積 0 なら 0） */
	normal: Float64Array;
	/** 面積 [mm²] */
	area: Float64Array;
	lo: Vec3;
	hi: Vec3;
	/** 符号付きの体積 [mm³]（面が外を向いていれば正） */
	volume: number;
};

/** 形の困った所。at は場所 [mm]、triangles はもとのファイルの番号（どちらも多くて 50 個） */
export type Cae3ShapeProblem = {
	/**
	 * empty = 体積の無い形、size = 大きさが範囲の外、open = 閉じていない辺がある、flipped = 向きがそろっていない・全部が裏返し、
	 * intersect = 自分と交わる・重なる、bodies = 部品が 2 つ以上ある
	 */
	code: 'empty' | 'size' | 'open' | 'flipped' | 'intersect' | 'bodies';
	/** 見つかった数（open・flipped は辺、intersect は三角形の組、bodies は部品） */
	count: number;
	at: Vec3[];
	triangles: number[];
};

const MAX_PLACES = 50;

/** 座標の列をまとめるときの、値の組の表（開番地法） */
class PointTable {
	private readonly slots: Int32Array;
	private readonly mask: number;
	private readonly bits = new Float64Array(3);
	private readonly words = new Int32Array(this.bits.buffer);

	constructor(private readonly points: Float64Array, capacity: number) {
		let size = 16;
		while (size < capacity * 2) size *= 2;
		this.slots = new Int32Array(size).fill(-1);
		this.mask = size - 1;
	}

	/** 同じ座標の点の番号。無ければ next を登録して返す */
	public find(x: number, y: number, z: number, next: number): number {
		// −0 と 0 をそろえる
		this.bits[0] = x + 0; this.bits[1] = y + 0; this.bits[2] = z + 0;
		let h = 0;
		for (let i = 0; i < 6; i++) h = Math.imul(h ^ this.words[i], 0x9e3779b1) ^ (h >>> 15);
		for (let s = (h ^ (h >>> 13)) & this.mask; ; s = (s + 1) & this.mask) {
			const v = this.slots[s];
			if (v < 0) {
				this.slots[s] = next;
				return next;
			}
			if (this.points[3 * v] === x && this.points[3 * v + 1] === y && this.points[3 * v + 2] === z) return v;
		}
	}
}

/** 同じ座標の頂点をまとめる */
function weldExact(p: ArrayLike<number>, scale: number): { vertices: Float64Array; index: Int32Array } {
	const n = p.length / 3;
	const vertices = new Float64Array(3 * n);
	const index = new Int32Array(n);
	const table = new PointTable(vertices, n);
	let count = 0;
	for (let i = 0; i < n; i++) {
		const x = p[3 * i] * scale + 0; const y = p[3 * i + 1] * scale + 0; const z = p[3 * i + 2] * scale + 0;
		const v = table.find(x, y, z, count);
		if (v === count) {
			vertices[3 * v] = x; vertices[3 * v + 1] = y; vertices[3 * v + 2] = z;
			count++;
		}
		index[i] = v;
	}
	return { vertices: vertices.slice(0, 3 * count), index };
}

/** 近い頂点（距離 tol 以内）をまとめる。単精度に丸めたときの、最後の桁のずれのため */
function weldNear(vertices: Float64Array, index: Int32Array, tol: number): { vertices: Float64Array; index: Int32Array } {
	const n = vertices.length / 3;
	const cells = new Map<string, number[]>();
	const map = new Int32Array(n);
	const out: number[] = [];
	for (let i = 0; i < n; i++) {
		const x = vertices[3 * i]; const y = vertices[3 * i + 1]; const z = vertices[3 * i + 2];
		const cx = Math.floor(x / tol); const cy = Math.floor(y / tol); const cz = Math.floor(z / tol);
		let found = -1;
		for (let a = -1; a <= 1 && found < 0; a++) for (let b = -1; b <= 1 && found < 0; b++) for (let c = -1; c <= 1 && found < 0; c++) {
			for (const v of cells.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
				if (Math.hypot(out[3 * v] - x, out[3 * v + 1] - y, out[3 * v + 2] - z) <= tol) {
					found = v;
					break;
				}
			}
		}
		if (found < 0) {
			found = out.length / 3;
			out.push(x, y, z);
			const key = `${cx},${cy},${cz}`;
			const list = cells.get(key);
			if (list == null) cells.set(key, [found]); else list.push(found);
		}
		map[i] = found;
	}
	return { vertices: Float64Array.from(out), index: index.map(v => map[v]) };
}

function assemble(vertices: Float64Array, index: Int32Array): Cae3Shape {
	const total = index.length / 3;
	const fromOrigin = new Int32Array(total).fill(-1);
	const origin = new Int32Array(total);
	const tri = new Int32Array(index.length);
	let nt = 0;
	for (let t = 0; t < total; t++) {
		const a = index[3 * t]; const b = index[3 * t + 1]; const c = index[3 * t + 2];
		if (a === b || b === c || c === a) continue;
		tri[3 * nt] = a; tri[3 * nt + 1] = b; tri[3 * nt + 2] = c;
		origin[nt] = t;
		fromOrigin[t] = nt++;
	}
	const normal = new Float64Array(3 * nt);
	const area = new Float64Array(nt);
	const lo: Vec3 = [Infinity, Infinity, Infinity];
	const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < vertices.length; i++) {
		lo[i % 3] = Math.min(lo[i % 3], vertices[i]);
		hi[i % 3] = Math.max(hi[i % 3], vertices[i]);
	}
	let volume = 0;
	for (let t = 0; t < nt; t++) {
		const a = 3 * tri[3 * t]; const b = 3 * tri[3 * t + 1]; const c = 3 * tri[3 * t + 2];
		const ux = vertices[b] - vertices[a]; const uy = vertices[b + 1] - vertices[a + 1]; const uz = vertices[b + 2] - vertices[a + 2];
		const wx = vertices[c] - vertices[a]; const wy = vertices[c + 1] - vertices[a + 1]; const wz = vertices[c + 2] - vertices[a + 2];
		const nx = uy * wz - uz * wy; const ny = uz * wx - ux * wz; const nz = ux * wy - uy * wx;
		const len = Math.hypot(nx, ny, nz);
		volume += (nx * (vertices[a] - lo[0]) + ny * (vertices[a + 1] - lo[1]) + nz * (vertices[a + 2] - lo[2])) / 6;
		// 辺の長さに比べて高さが無いに等しい三角形は、面積 0 とみなす（法線が決まらない）
		const edge2 = Math.max(ux * ux + uy * uy + uz * uz, wx * wx + wy * wy + wz * wz);
		if (!(len > 1e-9 * edge2)) continue;
		area[t] = len / 2;
		normal[3 * t] = nx / len; normal[3 * t + 1] = ny / len; normal[3 * t + 2] = nz / len;
	}
	return { vertices, tri: tri.slice(0, 3 * nt), origin: origin.slice(0, nt), fromOrigin, normal, area, lo, hi, volume };
}

/** 辺ごとに、向きの順・逆の三角形を数えて、合わない辺を集める */
function edgeProblem(s: Cae3Shape): Cae3ShapeProblem | null {
	const nv = s.vertices.length / 3;
	const nt = s.tri.length / 3;
	// 辺を（小さい番号, 大きい番号）で並べ、同じ辺をまとめて見る
	const key = new Float64Array(3 * nt);
	for (let e = 0; e < 3 * nt; e++) {
		const t = (e / 3) | 0;
		const a = s.tri[e]; const b = s.tri[3 * t + (e + 1) % 3];
		key[e] = Math.min(a, b) * nv + Math.max(a, b);
	}
	const order = new Uint32Array(3 * nt).map((_, i) => i).sort((p, q) => key[p] - key[q]);
	const open: number[] = [];
	const flipped: number[] = [];
	for (let i = 0; i < order.length;) {
		let j = i;
		let balance = 0;
		for (; j < order.length && key[order[j]] === key[order[i]]; j++) {
			const e = order[j]; const t = (e / 3) | 0;
			balance += s.tri[e] < s.tri[3 * t + (e + 1) % 3] ? 1 : -1;
		}
		if (balance !== 0) ((j - i) % 2 === 1 ? open : flipped).push(order[i]);
		i = j;
	}
	const list = open.length > 0 ? open : flipped;
	if (list.length === 0) return null;
	const places = list.slice(0, MAX_PLACES);
	return {
		code: open.length > 0 ? 'open' : 'flipped',
		count: list.length,
		at: places.map(e => {
			const t = (e / 3) | 0;
			const a = 3 * s.tri[e]; const b = 3 * s.tri[3 * t + (e + 1) % 3];
			return [0, 1, 2].map(d => (s.vertices[a + d] + s.vertices[b + d]) / 2) as Vec3;
		}),
		triangles: [...new Set(places.map(e => s.origin[(e / 3) | 0]))],
	};
}

/** 頂点でつながる三角形のまとまりごとの、符号付きの体積 */
function shells(s: Cae3Shape): { volume: number; tri: number }[] {
	const parent = new Int32Array(s.vertices.length / 3).map((_, i) => i);
	const root = (i: number) => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const nt = s.tri.length / 3;
	for (let t = 0; t < nt; t++) {
		const a = root(s.tri[3 * t]);
		parent[root(s.tri[3 * t + 1])] = a;
		parent[root(s.tri[3 * t + 2])] = root(a);
	}
	const out = new Map<number, { volume: number; tri: number }>();
	const v = s.vertices;
	for (let t = 0; t < nt; t++) {
		const r = root(s.tri[3 * t]);
		let o = out.get(r);
		if (o == null) out.set(r, o = { volume: 0, tri: t });
		const a = 3 * s.tri[3 * t];
		o.volume += s.area[t] / 3 * (s.normal[3 * t] * (v[a] - s.lo[0]) + s.normal[3 * t + 1] * (v[a + 1] - s.lo[1]) + s.normal[3 * t + 2] * (v[a + 2] - s.lo[2]));
	}
	return [...out.values()];
}

/** 線分 p–q が三角形 t の内側を貫くか（端や縁に触れるだけなら false） */
function pierces(s: Cae3Shape, p: number, q: number, t: number): boolean {
	const v = s.vertices;
	const a = 3 * s.tri[3 * t]; const b = 3 * s.tri[3 * t + 1]; const c = 3 * s.tri[3 * t + 2];
	const nx = s.normal[3 * t]; const ny = s.normal[3 * t + 1]; const nz = s.normal[3 * t + 2];
	const dp = nx * (v[p] - v[a]) + ny * (v[p + 1] - v[a + 1]) + nz * (v[p + 2] - v[a + 2]);
	const dq = nx * (v[q] - v[a]) + ny * (v[q + 1] - v[a + 1]) + nz * (v[q + 2] - v[a + 2]);
	const eps = 1e-6 * Math.sqrt(s.area[t]);
	if (!((dp > eps && dq < -eps) || (dp < -eps && dq > eps))) return false;
	const k = dp / (dp - dq);
	const x = v[p] + k * (v[q] - v[p]); const y = v[p + 1] + k * (v[q + 1] - v[p + 1]); const z = v[p + 2] + k * (v[q + 2] - v[p + 2]);
	const lim = 2e-6 * s.area[t];
	for (const [i, j] of [[a, b], [b, c], [c, a]]) {
		const ex = v[j] - v[i]; const ey = v[j + 1] - v[i + 1]; const ez = v[j + 2] - v[i + 2];
		const wx = x - v[i]; const wy = y - v[i + 1]; const wz = z - v[i + 2];
		if (nx * (ey * wz - ez * wy) + ny * (ez * wx - ex * wz) + nz * (ex * wy - ey * wx) <= lim) return false;
	}
	return true;
}

/** 2 つの三角形が、共有する頂点・辺のほかで交わるか */
function trianglesCross(s: Cae3Shape, t: number, u: number): boolean {
	let shared = 0;
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (s.tri[3 * t + i] === s.tri[3 * u + j]) shared++;
	if (shared >= 2) return false;
	for (const [a, b] of [[t, u], [u, t]]) {
		for (let e = 0; e < 3; e++) {
			const p = s.tri[3 * a + e]; const q = s.tri[3 * a + (e + 1) % 3];
			if (shared === 1 && (s.tri.subarray(3 * b, 3 * b + 3).includes(p) || s.tri.subarray(3 * b, 3 * b + 3).includes(q))) continue;
			if (pierces(s, 3 * p, 3 * q, b)) return true;
		}
	}
	return false;
}

/** 自分と交わる三角形の組を探す（粗い格子に入れて、同じ升のものだけを比べる） */
function crossing(s: Cae3Shape): Cae3ShapeProblem | null {
	const nt = s.tri.length / 3;
	const size = [0, 1, 2].map(d => s.hi[d] - s.lo[d]);
	// 升は、三角形 1 つあたりおよそ 1 個
	const total = Math.max(8, Math.min(2e5, nt));
	const h = Math.cbrt(size[0] * size[1] * size[2] / total) || Math.max(...size) / 32;
	const n = size.map(v => Math.max(1, Math.min(128, Math.ceil(v / h))));
	const range = new Int32Array(6 * nt);
	const start = new Int32Array(n[0] * n[1] * n[2] + 1);
	const eachCell = (t: number, f: (cell: number) => void) => {
		const r = 6 * t;
		for (let k = range[r + 4]; k <= range[r + 5]; k++) for (let j = range[r + 2]; j <= range[r + 3]; j++) for (let i = range[r]; i <= range[r + 1]; i++) f(i + n[0] * (j + n[1] * k));
	};
	for (let t = 0; t < nt; t++) {
		for (let d = 0; d < 3; d++) {
			const p = [0, 1, 2].map(i => s.vertices[3 * s.tri[3 * t + i] + d]);
			const w = size[d] / n[d] || 1;
			range[6 * t + 2 * d] = Math.max(0, Math.min(n[d] - 1, Math.floor((Math.min(...p) - s.lo[d]) / w)));
			range[6 * t + 2 * d + 1] = Math.max(0, Math.min(n[d] - 1, Math.floor((Math.max(...p) - s.lo[d]) / w)));
		}
		if (s.area[t] > 0) eachCell(t, c => { start[c + 1]++; });
	}
	for (let c = 0; c < start.length - 1; c++) start[c + 1] += start[c];
	const fill = start.slice();
	const list = new Int32Array(start[start.length - 1]);
	for (let t = 0; t < nt; t++) if (s.area[t] > 0) eachCell(t, c => { list[fill[c]++] = t; });
	const box = new Float64Array(6 * nt);
	for (let t = 0; t < nt; t++) for (let d = 0; d < 3; d++) {
		const p = [0, 1, 2].map(i => s.vertices[3 * s.tri[3 * t + i] + d]);
		box[6 * t + 2 * d] = Math.min(...p); box[6 * t + 2 * d + 1] = Math.max(...p);
	}
	const pairs: [number, number][] = [];
	const seen = new Set<number>();
	for (let c = 0; c < start.length - 1 && pairs.length < MAX_PLACES; c++) {
		for (let i = start[c]; i < start[c + 1]; i++) {
			const t = list[i];
			for (let j = i + 1; j < start[c + 1]; j++) {
				const u = list[j];
				const a = 6 * t; const b = 6 * u;
				if (box[a] > box[b + 1] || box[b] > box[a + 1] || box[a + 2] > box[b + 3] || box[b + 2] > box[a + 3] || box[a + 4] > box[b + 5] || box[b + 4] > box[a + 5]) continue;
				if (!trianglesCross(s, t, u)) continue;
				const id = t * nt + u;
				if (!seen.has(id)) {
					seen.add(id);
					pairs.push([t, u]);
				}
			}
		}
	}
	if (pairs.length === 0) return null;
	return {
		code: 'intersect',
		count: pairs.length,
		at: pairs.slice(0, MAX_PLACES).map(([t]) => triangleCenter(s, t)),
		triangles: [...new Set(pairs.slice(0, MAX_PLACES).flatMap(([t, u]) => [s.origin[t], s.origin[u]]))],
	};
}

export function triangleCenter(s: Cae3Shape, t: number): Vec3 {
	return [0, 1, 2].map(d => (s.vertices[3 * s.tri[3 * t] + d] + s.vertices[3 * s.tri[3 * t + 1] + d] + s.vertices[3 * s.tri[3 * t + 2] + d]) / 3) as Vec3;
}

/** 三角形の列（readStlTriangles の形）から形を作る。確かめは shapeProblem で別にする */
export function buildShape(triangles: ArrayLike<number>, unit: Cae3Unit): Cae3Shape {
	const exact = weldExact(triangles, CAE3_UNITS[unit]);
	const shape = assemble(exact.vertices, exact.index);
	if (shape.tri.length === 0 || edgeProblem(shape)?.code !== 'open') return shape;
	// 単精度の最後の桁だけがずれて開いているのかもしれないので、その幅でまとめ直す
	let far = 0;
	for (const v of exact.vertices) far = Math.max(far, Math.abs(v));
	const near = weldNear(exact.vertices, exact.index, Math.max(4e-7 * far, 1e-6 * Math.max(...shape.hi.map((v, d) => v - shape.lo[d]))));
	return assemble(near.vertices, near.index);
}

/**
 * 解析できる形か（閉じている・外を向いている・自分と交わらない・部品が 1 つ）。だめなら最初に見つけた理由。
 * quick なら、時間のかかる「自分と交わらないか」を見ない（画面の側で、開いたときに見るため。解く前には必ず全部見る）
 */
export function shapeProblem(s: Cae3Shape, quick = false): Cae3ShapeProblem | null {
	const plain = (code: Cae3ShapeProblem['code'], count = 1): Cae3ShapeProblem => ({ code, count, at: [], triangles: [] });
	if (s.tri.length === 0) return plain('empty');
	const size = Math.max(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]);
	if (!(size >= CAE3_LIMITS.sizeMin && size <= CAE3_LIMITS.sizeMax)) return plain('size');
	const edge = edgeProblem(s);
	if (edge != null) return edge;
	if (Math.abs(s.volume) <= 1e-12 * size ** 3) return plain('empty');
	if (s.volume < 0) return plain('flipped');
	const outer = shells(s).filter(o => o.volume > 0);
	if (outer.length > 1) {
		return { code: 'bodies', count: outer.length, at: outer.slice(0, MAX_PLACES).map(o => triangleCenter(s, o.tri)), triangles: outer.slice(0, MAX_PLACES).map(o => s.origin[o.tri]) };
	}
	return quick ? null : crossing(s);
}

/** 隣の三角形の表。三角形ごとに、3 つの辺の向こうの三角形（辺を 4 つ以上が共有する所は −1） */
export function buildNeighbors(s: Cae3Shape): Int32Array {
	const nv = s.vertices.length / 3;
	const out = new Int32Array(s.tri.length).fill(-1);
	const half = new Map<number, number>();
	for (let e = 0; e < s.tri.length; e++) {
		const t = (e / 3) | 0;
		const key = s.tri[e] * nv + s.tri[3 * t + (e + 1) % 3];
		half.set(key, half.has(key) ? -1 : e);
	}
	for (let e = 0; e < s.tri.length; e++) {
		const t = (e / 3) | 0;
		const a = s.tri[e]; const b = s.tri[3 * t + (e + 1) % 3];
		const o = half.get(b * nv + a) ?? -1;
		if (o >= 0 && half.get(a * nv + b) !== -1) out[e] = (o / 3) | 0;
	}
	return out;
}

/** 面の指し方。もとのファイルの三角形の番号と、広げる角度 [°] */
export type Cae3Face = { tri: number; angle: number };

/**
 * 押した三角形から、隣との法線の角度が angle 以下の所まで広げて、1 つの面にする。返すのは shape の三角形の番号。
 * 面積 0 の三角形は法線が無いので、通り抜けて向こう側と比べる。番号が無い・つぶれた三角形なら空
 */
export function selectFace(s: Cae3Shape, neighbors: Int32Array, face: Cae3Face): Int32Array {
	const first = face.tri >= 0 && face.tri < s.fromOrigin.length ? s.fromOrigin[face.tri] : -1;
	if (first < 0 || s.area[first] === 0) return new Int32Array(0);
	const limit = Math.cos(face.angle * Math.PI / 180) - 1e-12;
	const seen = new Uint8Array(s.area.length);
	const out = [first];
	// 三角形と、比べるもとの三角形（自分に法線があれば自分）
	const queue: [number, number][] = [[first, first]];
	seen[first] = 1;
	for (let q = 0; q < queue.length; q++) {
		const [t, from] = queue[q];
		for (let e = 0; e < 3; e++) {
			const u = neighbors[3 * t + e];
			if (u < 0 || seen[u] === 1) continue;
			if (s.area[u] > 0) {
				const c = s.normal[3 * from] * s.normal[3 * u] + s.normal[3 * from + 1] * s.normal[3 * u + 1] + s.normal[3 * from + 2] * s.normal[3 * u + 2];
				if (c < limit) continue;
				queue.push([u, u]);
			} else {
				queue.push([u, from]);
			}
			seen[u] = 1;
			out.push(u);
		}
	}
	return Int32Array.from(out).sort();
}

/** 三角形の集まりの面積と、面積で平均した法線の合計（向きの付いた面積） */
export function faceArea(s: Cae3Shape, tris: ArrayLike<number>): { area: number; vector: Vec3 } {
	let area = 0;
	const vector: Vec3 = [0, 0, 0];
	for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		area += s.area[t];
		for (let d = 0; d < 3; d++) vector[d] += s.area[t] * s.normal[3 * t + d];
	}
	return { area, vector };
}

/** 谷になっている鋭い稜線（折れ角が minTurn [°] を超えるもの）の両端 [mm]。6 つずつ */
export function concaveEdges(s: Cae3Shape, neighbors: Int32Array, minTurn: number): Float64Array {
	const out: number[] = [];
	const limit = Math.cos(minTurn * Math.PI / 180);
	for (let e = 0; e < s.tri.length; e++) {
		const t = (e / 3) | 0;
		const u = neighbors[e];
		if (u <= t || s.area[t] === 0 || s.area[u] === 0) continue;
		const c = s.normal[3 * t] * s.normal[3 * u] + s.normal[3 * t + 1] * s.normal[3 * u + 1] + s.normal[3 * t + 2] * s.normal[3 * u + 2];
		if (c >= limit) continue;
		const a = 3 * s.tri[e]; const b = 3 * s.tri[3 * t + (e + 1) % 3];
		// 隣の三角形の残りの頂点が、自分の面より外側にあれば谷
		const other = [0, 1, 2].map(i => 3 * s.tri[3 * u + i]).find(v => v !== a && v !== b);
		if (other == null) continue;
		let side = 0;
		for (let d = 0; d < 3; d++) side += s.normal[3 * t + d] * (s.vertices[other + d] - s.vertices[a + d]);
		if (side > 0) out.push(...s.vertices.subarray(a, a + 3), ...s.vertices.subarray(b, b + 3));
	}
	return Float64Array.from(out);
}

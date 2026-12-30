/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の三角形の列から、閉じた形を作る（Mech-Misskey で追加）。
// 頂点をまとめ、辺が閉じているか・向きがそろっているか・自分と交わらないかを確かめる。直すことはしない。
// 三角形の番号は、もとのファイルの順（つぶれた三角形を除く前）で外に見せる

import { crossingPairs } from '@/utility/cae3/crossing.js';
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
	/** ファイルの座標の 1 が何 mm か */
	scale: number;
};

/** 形の困った所。at は場所 [mm]、triangles はもとのファイルの番号（どちらも多くて 50 個） */
export type Cae3ShapeProblem = {
	/**
	 * empty = 体積の無い形、size = 大きさが範囲の外、open = 閉じていない辺がある、
	 * flipped = 向きがそろっていない・全部が裏返し・裏返った部品が形の外か空洞の中にある、
	 * intersect = 自分と交わる・重なる、bodies = 部品が 2 つ以上ある
	 */
	code: 'empty' | 'size' | 'open' | 'flipped' | 'intersect' | 'bodies';
	/** 見つかった数（open は辺、flipped は辺か裏返った部品、intersect は三角形の組、bodies は部品） */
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

function assemble(vertices: Float64Array, index: Int32Array, scale: number): Cae3Shape {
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
	return { vertices, tri: tri.slice(0, 3 * nt), origin: origin.slice(0, nt), fromOrigin, normal, area, lo, hi, volume, scale };
}

/** 辺（三角形の番号 × 3 + 何番目の辺か）を、同じ頂点 2 つのものが隣り合うように並べる */
type Edges = { key: Float64Array; order: Uint32Array };

function sortEdges(s: Cae3Shape): Edges {
	const nv = s.vertices.length / 3;
	const nt = s.tri.length / 3;
	// （小さい番号, 大きい番号）の順
	const key = new Float64Array(3 * nt);
	for (let e = 0; e < 3 * nt; e++) {
		const t = (e / 3) | 0;
		const a = s.tri[e]; const b = s.tri[3 * t + (e + 1) % 3];
		key[e] = Math.min(a, b) * nv + Math.max(a, b);
	}
	return { key, order: new Uint32Array(3 * nt).map((_, i) => i).sort((p, q) => key[p] - key[q]) };
}

/** 辺ごとに、向きの順・逆の三角形を数えて、合わない辺を集める */
function edgeProblem(s: Cae3Shape, { key, order }: Edges = sortEdges(s)): Cae3ShapeProblem | null {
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

/** 三角形のまとまり 1 つ。符号付きの体積・面積・最初の三角形・いちばん広い三角形 */
type Shell = { volume: number; area: number; tri: number; wide: number };

/** 同じ辺のまわりで、これより向きが近い [rad] 三角形は、重なっているとみなす */
const SAME_PLANE = 1e-5;

/**
 * 辺でつながる三角形のまとまりに分ける。3 枚以上が集まる辺では、間に中身がある 2 枚どうしをつなぐので、
 * 頂点だけ・辺 1 本だけで触れる形どうしは、別のまとまりになる。
 * 辺のまわりで中身が重なっていれば、その三角形の組（doubled）も返す
 */
function shells(s: Cae3Shape, { key, order }: Edges): { list: Shell[]; of: Int32Array; doubled: [number, number][] } {
	const nt = s.tri.length / 3;
	const parent = new Int32Array(nt).map((_, i) => i);
	const root = (i: number) => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const doubled: [number, number][] = [];
	const v = s.vertices;
	/** 辺 e のまわりの向きと、向きの増える側に中身があるか */
	const around = (e: number, u: number[]) => {
		const t = (e / 3) | 0;
		const a = s.tri[e]; const b = s.tri[3 * t + (e + 1) % 3]; const c = 3 * s.tri[3 * t + (e + 2) % 3];
		const lo = 3 * Math.min(a, b); const hi = 3 * Math.max(a, b);
		const d = [v[hi] - v[lo], v[hi + 1] - v[lo + 1], v[hi + 2] - v[lo + 2]];
		const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
		const w = [v[c] - v[lo], v[c + 1] - v[lo + 1], v[c + 2] - v[lo + 2]];
		const k = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / l2;
		for (let q = 0; q < 3; q++) w[q] -= k * d[q];
		if (u.length === 0) u.push(...w);
		const side = d[0] * (u[1] * w[2] - u[2] * w[1]) + d[1] * (u[2] * w[0] - u[0] * w[2]) + d[2] * (u[0] * w[1] - u[1] * w[0]);
		return { t, turn: Math.atan2(side / Math.sqrt(l2), u[0] * w[0] + u[1] * w[1] + u[2] * w[2]), opens: a > b };
	};
	for (let i = 0; i < order.length;) {
		let j = i + 1;
		while (j < order.length && key[order[j]] === key[order[i]]) j++;
		if (j - i === 2) {
			parent[root((order[i + 1] / 3) | 0)] = root((order[i] / 3) | 0);
		} else if (Array.from(order.subarray(i, j)).every(e => s.area[(e / 3) | 0] > 0)) {
			const u: number[] = [];
			const fan = Array.from(order.subarray(i, j), e => around(e, u)).sort((p, q) => p.turn - q.turn);
			// 切れ目（−180° と 180°）が、同じ向きの三角形の間に来ないようにする
			for (const p of fan) if (p.turn > Math.PI - SAME_PLANE) p.turn -= 2 * Math.PI;
			fan.sort((p, q) => p.turn - q.turn);
			const n = fan.length;
			const tied = (k: number) => fan[(k + 1) % n].turn - fan[k % n].turn < SAME_PLANE && (k + 1) % n !== 0;
			// 重なる相手のない三角形から始める。向きが同じ所では、手前が中身なら閉じるほうを、そうでなければ開くほうを先にする。
			// 全部に重なる相手がいる（2 つの面が続いて重なる）なら、同じ面の続きどうしがつながるように、いつも閉じるほうを先にする
			let lone = 0;
			while (lone < n && (tied(lone) || tied(lone + n - 1))) lone++;
			let inside = true;
			for (let k = lone === n ? 0 : lone, m = 0; m < n; k++, m++) {
				if (tied(k) && fan[k % n].opens !== fan[(k + 1) % n].opens && fan[k % n].opens === (lone === n || inside)) [fan[k % n], fan[(k + 1) % n]] = [fan[(k + 1) % n], fan[k % n]];
				inside = fan[k % n].opens;
			}
			const first = fan.findIndex(p => p.opens);
			for (let k = 0; k < n; k += 2) {
				const [p, q] = [fan[(first + k + n) % n], fan[(first + k + 1 + n) % n]];
				if (p.opens && !q.opens) parent[root(p.t)] = root(q.t); else doubled.push([p.t, q.t]);
			}
		}
		i = j;
	}
	const at = new Map<number, number>();
	const list: Shell[] = [];
	const of = new Int32Array(nt);
	for (let t = 0; t < nt; t++) {
		const r = root(t);
		let k = at.get(r);
		if (k == null) {
			at.set(r, k = list.length);
			list.push({ volume: 0, area: 0, tri: t, wide: t });
		}
		of[t] = k;
		const o = list[k];
		const a = 3 * s.tri[3 * t];
		o.volume += s.area[t] / 3 * (s.normal[3 * t] * (v[a] - s.lo[0]) + s.normal[3 * t + 1] * (v[a + 1] - s.lo[1]) + s.normal[3 * t + 2] * (v[a + 2] - s.lo[2]));
		o.area += s.area[t];
		if (s.area[t] > s.area[o.wide]) o.wide = t;
	}
	return { list, of, doubled };
}

/**
 * 空洞（体積が負のまとまり）のうち、中身の中に無いもの。形の外にある裏返った形と、空洞の中の空洞が当たる。
 * 空洞の面の上の点から +z へ直線を引き、通り抜ける面の向きを数える。空洞がとても多ければ見ない（格子に埋め込むときに、中と外の答えが割れて分かる）
 */
function strayCavities(s: Cae3Shape, list: Shell[], of: Int32Array): Shell[] {
	const v = s.vertices;
	const size = Math.max(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]);
	if (list.length * of.length > 5e7) return [];
	return list.filter((o, k) => {
		if (!(o.volume < 0)) return false;
		const [x, y, z] = triangleCenter(s, o.wide);
		let depth = 0;
		for (let t = 0; t < of.length; t++) {
			if (of[t] === k || s.normal[3 * t + 2] === 0) continue;
			let inside = false;
			for (let e = 0; e < 3; e++) {
				// 隣の三角形と答えがそろうよう、いつも番号の小さい頂点から数える
				const p = s.tri[3 * t + e]; const q = s.tri[3 * t + (e + 1) % 3];
				const a = 3 * Math.min(p, q); const b = 3 * Math.max(p, q);
				if ((v[a + 1] > y) !== (v[b + 1] > y) && x < v[a] + (v[b] - v[a]) * ((y - v[a + 1]) / (v[b + 1] - v[a + 1]))) inside = !inside;
			}
			if (!inside) continue;
			const a = 3 * s.tri[3 * t];
			const h = v[a + 2] - (s.normal[3 * t] * (x - v[a]) + s.normal[3 * t + 1] * (y - v[a + 1])) / s.normal[3 * t + 2];
			// 点の上にちょうど乗る面があれば、外側の面に触れる空洞。通り抜けるかどうかは決めない
			if (Math.abs(h - z) <= 1e-6 * size) return false;
			if (h > z) depth += Math.sign(s.normal[3 * t + 2]);
		}
		return depth !== 1;
	});
}

/** 自分と交わる三角形の組を探す */
function crossing(s: Cae3Shape): Cae3ShapeProblem | null {
	const pairs = crossingPairs(s, MAX_PLACES);
	if (pairs.length === 0) return null;
	return {
		code: 'intersect',
		count: pairs.length,
		at: pairs.map(([t]) => triangleCenter(s, t)),
		triangles: [...new Set(pairs.flatMap(([t, u]) => [s.origin[t], s.origin[u]]))],
	};
}

export function triangleCenter(s: Cae3Shape, t: number): Vec3 {
	return [0, 1, 2].map(d => (s.vertices[3 * s.tri[3 * t] + d] + s.vertices[3 * s.tri[3 * t + 1] + d] + s.vertices[3 * s.tri[3 * t + 2] + d]) / 3) as Vec3;
}

/** 三角形の列（readStlTriangles の形）から形を作る。確かめは shapeProblem で別にする */
export function buildShape(triangles: ArrayLike<number>, unit: Cae3Unit): Cae3Shape {
	const scale = CAE3_UNITS[unit];
	const exact = weldExact(triangles, scale);
	const shape = assemble(exact.vertices, exact.index, scale);
	if (shape.tri.length === 0 || edgeProblem(shape)?.code !== 'open') return shape;
	// 単精度の最後の桁だけがずれて開いているのかもしれないので、その幅でまとめ直す
	let far = 0;
	for (const v of exact.vertices) far = Math.max(far, Math.abs(v));
	const near = weldNear(exact.vertices, exact.index, Math.max(4e-7 * far, 1e-6 * Math.max(...shape.hi.map((v, d) => v - shape.lo[d]))));
	return assemble(near.vertices, near.index, scale);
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
	const edges = sortEdges(s);
	const edge = edgeProblem(s, edges);
	if (edge != null) return edge;
	if (Math.abs(s.volume) <= 1e-12 * size ** 3) return plain('empty');
	if (s.volume < 0) return plain('flipped');
	const { list, of, doubled } = shells(s, edges);
	if (doubled.length > 0) {
		const places = doubled.slice(0, MAX_PLACES);
		return { code: 'intersect', count: doubled.length, at: places.map(([t]) => triangleCenter(s, t)), triangles: [...new Set(places.flatMap(([t, u]) => [s.origin[t], s.origin[u]]))] };
	}
	const found = (code: Cae3ShapeProblem['code'], o: Shell[]): Cae3ShapeProblem => ({ code, count: o.length, at: o.slice(0, MAX_PLACES).map(q => triangleCenter(s, q.tri)), triangles: o.slice(0, MAX_PLACES).map(q => s.origin[q.tri]) });
	// 厚みの無い、重なった 2 枚の面だけのまとまりは、数に入れない
	const solid = list.filter(o => o.volume > 1e-6 * o.area * size);
	if (solid.length > 1) return found('bodies', solid);
	const stray = list.length > 1 ? strayCavities(s, list.map(o => (Math.abs(o.volume) > 1e-6 * o.area * size ? o : { ...o, volume: 0 })), of) : [];
	if (stray.length > 0) return found('flipped', stray);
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

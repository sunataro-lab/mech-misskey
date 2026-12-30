/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の画面で使う、面の一覧・稜線・荷重の矢印・色を付ける値（Mech-Misskey で追加。three.js は使わない）

import type { Cae3Load, Cae3Quantity, Cae3Support } from '@/utility/cae3/model.js';
import { faceArea, selectFace, triangleCenter } from '@/utility/cae3/shape.js';
import type { Cae3Face, Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import { roundNormal, splitSupport } from '@/utility/cae3/support-shape.js';
import type { RoundShape } from '@/utility/cae3/support-shape.js';
import type { Cae3Section, Cae3Surface } from '@/utility/cae3/view.js';

/** 画面の一覧に並ぶ、固定か荷重の 1 つ。id は画面の中だけの番号 */
export type Cae3Condition = { id: number } & ({ kind: 'support'; support: Cae3Support } | { kind: 'load'; load: Cae3Load });

export type Cae3FaceInfo = {
	/** shape の三角形の番号。空なら、この形に無い面 */
	tris: Int32Array;
	/** 面積 [mm²] */
	area: number;
	/** 面積で平均した位置 [mm] */
	center: Vec3;
	/** 平らな面の外向きの法線。曲面なら null */
	normal: Vec3 | null;
};

export function faceInfo(s: Cae3Shape, tris: Int32Array): Cae3FaceInfo {
	const { area, vector } = faceArea(s, tris);
	const center: Vec3 = [0, 0, 0];
	for (const t of tris) {
		const c = triangleCenter(s, t);
		for (let d = 0; d < 3; d++) center[d] += c[d] * s.area[t] / area;
	}
	// 足し算の丸めの誤差を、0 の所に見せない
	const small = 1e-9 * Math.max(...s.hi.map((v, d) => v - s.lo[d]));
	for (let d = 0; d < 3; d++) if (Math.abs(center[d]) < small) center[d] = 0;
	const len = Math.hypot(...vector);
	return { tris, area, center, normal: area > 0 && len > 0.9999 * area ? vector.map(x => x / len) as Vec3 : null };
}

/** 一覧に出す面の数 */
export const CAE3_FACE_LIST = 100;

/**
 * 形の面を、大きい順に並べる（図を押さずに面を選ぶため）。1 つの面は、角度 angle で広げた範囲。
 * total は面の数、faces はそのうちの大きいもの
 */
export function listFaces(s: Cae3Shape, neighbors: Int32Array, angle: number, max = CAE3_FACE_LIST): { total: number; faces: { tri: number; info: Cae3FaceInfo }[] } {
	const nt = s.area.length;
	const parent = new Int32Array(nt).map((_, i) => i);
	const root = (i: number) => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const limit = Math.cos(angle * Math.PI / 180) - 1e-12;
	for (let e = 0; e < neighbors.length; e++) {
		const t = (e / 3) | 0;
		const u = neighbors[e];
		if (u <= t || s.area[t] === 0 || s.area[u] === 0) continue;
		if (s.normal[3 * t] * s.normal[3 * u] + s.normal[3 * t + 1] * s.normal[3 * u + 1] + s.normal[3 * t + 2] * s.normal[3 * u + 2] >= limit) parent[root(u)] = root(t);
	}
	// まとまりごとに、面積の合計といちばん大きい三角形
	const groups = new Map<number, { area: number; best: number }>();
	for (let t = 0; t < nt; t++) {
		if (s.area[t] === 0) continue;
		const r = root(t);
		const g = groups.get(r);
		if (g == null) {
			groups.set(r, { area: s.area[t], best: t });
		} else {
			g.area += s.area[t];
			if (s.area[t] > s.area[g.best]) g.best = t;
		}
	}
	const seen = new Uint8Array(nt);
	const faces: { tri: number; info: Cae3FaceInfo }[] = [];
	let joined = 0;
	for (const { best } of [...groups.values()].sort((a, b) => b.area - a.area)) {
		if (faces.length >= max) break;
		// つぶれた三角形をはさんで、もう出した面とつながっているもの
		if (seen[best] === 1) {
			joined++;
			continue;
		}
		const tri = s.origin[best];
		const tris = selectFace(s, neighbors, { tri, angle });
		for (const t of tris) seen[t] = 1;
		faces.push({ tri, info: faceInfo(s, tris) });
	}
	faces.sort((a, b) => b.info.area - a.info.area);
	return { total: groups.size - joined, faces };
}

/** 丸い面を分けた平らな面どうしの折れ角 [°] と、勧める角度の上限。円を 12 個に分けたもの（30°）までは丸い面とみなす */
const ROUND_ANGLE = 31;
/** 丸い面とみなす、平らな面の数の下限 */
const ROUND_FACETS = 5;
/** 調べる三角形の数の上限（細かい曲面の形で、選ぶたびに待たせないため） */
const ROUND_TRIS = 5000;
/** 形を当てはめてみる平らな面の数の上限と、当てはめの回数の上限 */
const ROUND_PATCH = 40;
const ROUND_TRIES = 40;
/** 平らな面の真ん中が、丸い面からどれだけ離れてよいか（始めの数枚に対する割合）。3.2 倍の幅までにあたる。これより広ければ、削った平面とみなす */
const ROUND_DEPTH = 10;

/** 隣り合う三角形の法線の内積 */
function turnCos(s: Cae3Shape, t: number, u: number): number {
	return s.normal[3 * t] * s.normal[3 * u] + s.normal[3 * t + 1] * s.normal[3 * u + 1] + s.normal[3 * t + 2] * s.normal[3 * u + 2];
}

/** 折れ角が 0.5° 以下でつながる三角形。1 枚の平らな面とみなす */
type Facet = number[];

/** 三角形を含む平らな面と、その隣（折れ角が ROUND_ANGLE まで）を、要るだけ作る。大きすぎる面は無いものとする */
function facetsOf(s: Cae3Shape, neighbors: Int32Array): { at: (t: number) => Facet | null; beside: (f: Facet) => Facet[] } {
	const flat = Math.cos(0.5 * Math.PI / 180);
	const smooth = Math.cos(ROUND_ANGLE * Math.PI / 180);
	const known = new Map<number, Facet | null>();
	const at = (first: number) => {
		const old = known.get(first);
		if (old !== undefined) return old;
		const f: Facet = [first];
		known.set(first, f);
		let large = false;
		for (let q = 0; q < f.length && !large; q++) for (let e = 3 * f[q]; e < 3 * f[q] + 3; e++) {
			const u = neighbors[e];
			if (u < 0 || s.area[u] === 0 || turnCos(s, f[q], u) < flat || known.get(u) === f) continue;
			// 前に大きすぎるとして打ち切った面の続き
			large ||= known.has(u) || f.length >= ROUND_TRIS;
			known.set(u, f);
			f.push(u);
		}
		if (!large) return f;
		for (const t of f) known.set(t, null);
		return null;
	};
	const beside = (f: Facet) => {
		const out = new Set<Facet>();
		for (const t of f) for (let e = 3 * t; e < 3 * t + 3; e++) {
			const u = neighbors[e];
			if (u < 0 || s.area[u] === 0 || turnCos(s, t, u) < smooth) continue;
			const g = at(u);
			if (g != null && g !== f) out.add(g);
		}
		return [...out];
	};
	return { at, beside };
}

/** 平らな面の集まりが、全部 1 つの円筒・円すい・球に乗るなら、その形 */
function roundShapeOf(s: Cae3Shape, facets: Facet[]): RoundShape | null {
	const tris = Int32Array.from(facets.flat());
	const parts = splitSupport(s, tris);
	return parts.length === 1 && parts[0].kind === 'round' && parts[0].tris.length === tris.length ? parts[0].shape : null;
}

/** 三角形 first を含む丸い面（円筒・円すい・球）の全部の三角形。丸い面でなければ null */
function roundFace(s: Cae3Shape, neighbors: Int32Array, first: number): Set<number> | null {
	const { at, beside } = facetsOf(s, neighbors);
	const seed = at(first);
	if (seed == null) return null;

	/** 形に乗る面を、始めの数枚から辺をたどって広げる */
	const grow = (from: Facet[], shape: RoundShape): Set<number> | null => {
		const p: Vec3 = [0, 0, 0];
		// 丸い面の上では同じ値になる量。円筒なら軸からの距離
		const height = () => {
			const d = p.map((x, k) => x - shape.c[k]);
			const h = shape.kind === 'axis' ? d[0] * shape.a[0] + d[1] * shape.a[1] + d[2] * shape.a[2] : 0;
			return shape.cos * Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - h * h)) - shape.sin * h;
		};
		const measure = (f: Facet) => {
			let [lo, hi, area] = [Infinity, -Infinity, 0];
			const middle: Vec3 = [0, 0, 0];
			for (const t of f) {
				area += s.area[t];
				for (let k = 0; k < 3; k++) {
					for (let d = 0; d < 3; d++) {
						p[d] = s.vertices[3 * s.tri[3 * t + k] + d];
						middle[d] += s.area[t] * p[d] / 3;
					}
					const h = height();
					lo = Math.min(lo, h);
					hi = Math.max(hi, h);
				}
			}
			for (let d = 0; d < 3; d++) p[d] = middle[d] / area;
			const n: Vec3 = [0, 0, 0];
			const facing = roundNormal(shape, p, n) ? Math.abs(n[0] * s.normal[3 * f[0]] + n[1] * s.normal[3 * f[0] + 1] + n[2] * s.normal[3 * f[0] + 2]) : 0;
			return { lo, hi, depth: Math.abs((lo + hi) / 2 - height()), facing };
		};
		const start = from.map(measure);
		const level = start.reduce((sum, m) => sum + (m.lo + m.hi) / 2, 0) / start.length;
		const depth = Math.max(...start.map(m => m.depth));
		let [size, far] = [0, 0];
		for (const t of from.flat()) for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) {
			const x = s.vertices[3 * s.tri[3 * t + k] + d];
			size = Math.max(size, Math.abs(x - s.vertices[3 * s.tri[3 * first] + d]));
			far = Math.max(far, Math.abs(x));
		}
		const tol = 1e-4 * size + 1e-5 * far;
		const seen = new Set(from);
		const list = [...from];
		let count = 0;
		for (let q = 0; q < list.length; q++) {
			count += list[q].length;
			if (count > ROUND_TRIS) return null;
			for (const g of beside(list[q])) {
				if (seen.has(g)) continue;
				seen.add(g);
				const m = measure(g);
				if (Math.abs(m.lo - level) <= tol && Math.abs(m.hi - level) <= tol && m.depth <= ROUND_DEPTH * depth + tol && m.facing > 0.9) list.push(g);
			}
		}
		return list.length >= ROUND_FACETS ? new Set(list.flat()) : null;
	};
	const attempt = (facets: Facet[]) => {
		const shape = roundShapeOf(s, facets);
		return shape == null ? null : grow(facets, shape);
	};

	// 2 つ隣までの面が、全部 1 つの形に乗るか
	const around = beside(seed);
	const patch = [...new Set([seed, ...around, ...around.flatMap(beside)])];
	if (patch.length >= 3 && patch.length <= ROUND_PATCH) {
		const all = attempt(patch);
		if (all != null) return all;
	}
	// 隣に丸みやテーパーが付いていれば、同じ面の 3 枚を探す。seed が真ん中のものと、端のもの
	let tries = 0;
	const corners = (f: Facet) => new Set(f.flatMap(t => [s.tri[3 * t], s.tri[3 * t + 1], s.tri[3 * t + 2]]));
	for (const [i, f] of around.entries()) for (const g of [...around.slice(i + 1), ...beside(f)]) {
		if (g === seed || g === f || corners([...seed, ...f, ...g]).size < 7) continue;
		if (++tries > ROUND_TRIES) return null;
		const all = attempt([seed, f, g]);
		if (all != null) return all;
	}
	return null;
}

/** 帯 tris の隣に、同じくらいの面積の帯が 2 つ以上続くか（丸みなどの曲面を分けた 1 段） */
function isOneRing(s: Cae3Shape, neighbors: Int32Array, tris: Int32Array, angle: number): boolean {
	const own = faceArea(s, tris).area;
	const limit = Math.cos(ROUND_ANGLE * Math.PI / 180);
	const seen = new Set(tris);
	const rings = [tris];
	let tries = 0;
	for (let k = 0; k < rings.length; k++) for (const t of rings[k]) for (let e = 3 * t; e < 3 * t + 3; e++) {
		const u = neighbors[e];
		if (u < 0 || seen.has(u) || s.area[t] === 0 || s.area[u] === 0 || turnCos(s, t, u) < limit) continue;
		if (++tries > 8) return false;
		const next = selectFace(s, neighbors, { tri: s.origin[u], angle });
		for (const v of next) seen.add(v);
		const ratio = faceArea(s, next).area / own;
		if (ratio > 2 || ratio < 0.5) continue;
		rings.push(next);
		if (rings.length > 2) return true;
	}
	return false;
}

/** 形ごとの、最後に調べた三角形の答え。角度のスライダーを動かす間、同じものを調べ直さないため */
const lastRound = new WeakMap<Cae3Shape, { first: number; own: Set<number> | null }>();

/**
 * 選んだ範囲 tris が、丸い面（円筒・円すい・球）の一部だけらしいか。その面だけの全部を選べる角度 [°] があれば、それを返す。
 * 角度をいくつにしても隣の丸みやテーパーまで入るときは 'part'、一部とは言えないときは null
 */
export function roundFaceAngle(s: Cae3Shape, neighbors: Int32Array, face: Cae3Face, tris: Int32Array): number | 'part' | null {
	if (tris.length === 0 || tris.length > ROUND_TRIS) return null;
	const first = s.fromOrigin[face.tri];
	let last = lastRound.get(s);
	if (last?.first !== first) {
		last = { first, own: roundFace(s, neighbors, first) };
		lastRound.set(s, last);
	}
	const own = last.own;
	if (own == null) return null;
	const solid = (list: Int32Array) => list.filter(t => s.area[t] > 0);
	const covers = (list: Int32Array) => solid(list).every(t => own.has(t));
	const inside = new Set(tris);
	if ([...own].every(t => inside.has(t))) return null;
	// 広げたものは、いつも前のものを含む。丸い面の外が入ったら、それより大きい角度でも入る
	for (let angle = Math.floor(face.angle) + 1; angle <= ROUND_ANGLE; angle++) {
		const wide = selectFace(s, neighbors, { tri: face.tri, angle });
		if (wide.length > ROUND_TRIS || !covers(wide)) break;
		if (solid(wide).length === own.size) return isOneRing(s, neighbors, wide, angle) ? 'part' : angle;
	}
	return 'part';
}

/** 折れ角が minTurn [°] を超える稜線の両端（6 つずつ） */
export function featureEdges(s: Cae3Shape, neighbors: Int32Array, minTurn = 25): Float32Array {
	const limit = Math.cos(minTurn * Math.PI / 180);
	const out: number[] = [];
	for (let e = 0; e < neighbors.length; e++) {
		const t = (e / 3) | 0;
		const u = neighbors[e];
		if (u >= 0) {
			if (u < t || s.area[t] === 0 || s.area[u] === 0) continue;
			if (s.normal[3 * t] * s.normal[3 * u] + s.normal[3 * t + 1] * s.normal[3 * u + 1] + s.normal[3 * t + 2] * s.normal[3 * u + 2] >= limit) continue;
		}
		const a = 3 * s.tri[e];
		const b = 3 * s.tri[3 * t + (e + 1) % 3];
		out.push(s.vertices[a], s.vertices[a + 1], s.vertices[a + 2], s.vertices[b], s.vertices[b + 1], s.vertices[b + 2]);
	}
	return Float32Array.from(out);
}

/** 荷重の矢印。push なら at が矢印の先、そうでなければ根もと。dir は単位ベクトル */
export type Cae3Arrow = { at: Vec3; dir: Vec3; push: boolean };

/** 圧力の矢印の数 */
const PRESSURE_ARROWS = 9;

export function loadArrows(s: Cae3Shape, info: Cae3FaceInfo, load: Cae3Load): Cae3Arrow[] {
	if (info.tris.length === 0) return [];
	if (load.kind === 'force') {
		const len = Math.hypot(...load.f);
		if (len === 0) return [];
		const dir = load.f.map(x => x / len) as Vec3;
		const n = info.normal;
		return [{ at: info.center, dir, push: n != null && dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2] < 0 }];
	}
	if (load.p === 0) return [];
	const step = Math.max(1, Math.floor(info.tris.length / PRESSURE_ARROWS));
	const out: Cae3Arrow[] = [];
	for (let i = 0; i < info.tris.length && out.length < PRESSURE_ARROWS; i += step) {
		const t = info.tris[i];
		if (s.area[t] === 0) continue;
		const sign = load.p > 0 ? -1 : 1;
		out.push({ at: triangleCenter(s, t), dir: [0, 1, 2].map(d => sign * s.normal[3 * t + d]) as Vec3, push: load.p > 0 });
	}
	return out;
}

/** 頂点ごとの、色を付ける値 */
export function surfaceValues(surface: Cae3Surface, quantity: Cae3Quantity): Float32Array {
	if (quantity !== 'disp') return surface[quantity];
	const u = surface.disp;
	return new Float32Array(u.length / 3).map((_, i) => Math.hypot(u[3 * i], u[3 * i + 1], u[3 * i + 2]));
}

/** 色の範囲。最大主応力は最小から、ほかは 0 から。最大主応力に幅が無ければ、真ん中の 1 色にするため両側に広げる */
export function valueRange(values: Float32Array, quantity: Cae3Quantity): [number, number] {
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of values) {
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
	}
	if (!(hi >= lo)) return [0, 1];
	if (quantity !== 'principal') return [0, hi > 0 ? hi : 1];
	if (hi - lo > 1e-9 * Math.max(Math.abs(lo), Math.abs(hi))) return [lo, hi];
	const pad = Math.abs(hi) || 1;
	return [lo - pad, hi + pad];
}

/** 断面の値の最大。形の外は NaN なので飛ばす */
export function sectionMax(section: Cae3Section, quantity: Cae3Quantity): number | null {
	let hi: number | null = null;
	for (const v of section[quantity]) if (!Number.isNaN(v) && (hi == null || v > hi)) hi = v;
	return hi;
}

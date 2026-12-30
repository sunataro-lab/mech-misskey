/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元の CAE の結果を見せるためのデータ（Mech-Misskey で追加）: 面の三角形ごとの値と、平面で切った断面の値

import type { Grid } from '@/utility/cae3/grid.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import { fieldAt, maxPrincipal, mises } from '@/utility/cae3/stress.js';
import type { FieldGrid, StressField } from '@/utility/cae3/stress.js';
import { countPieces, splitByGrid } from '@/utility/cae3/surface.js';

/** 形の表面。もとの三角形を、升の半分の間隔で切り分けたもの */
export type Cae3Surface = {
	/** 頂点の位置 [mm]（変形の前）と変位 [mm]。3 つずつ */
	position: Float32Array;
	disp: Float32Array;
	/** 頂点ごとのミーゼス応力・最大主応力 [MPa] */
	mises: Float32Array;
	principal: Float32Array;
	/** 三角形の頂点の番号（外から見て反時計回り）と、三角形ごとの、もとのファイルの三角形の番号 */
	index: Uint32Array;
	origin: Uint32Array;
};

/** 丸めた座標（整数 3 つ）の組 → 頂点の番号の表（開番地法） */
class VertexTable {
	private slots: Int32Array;
	private keys: Int32Array;

	constructor(capacity: number) {
		let size = 1024;
		while (size < 1.5 * capacity) size *= 2;
		this.slots = new Int32Array(size).fill(-1);
		this.keys = new Int32Array(3 * capacity);
	}

	/** 同じ組の頂点の番号。無ければ next（0 からの続きの番号）を登録して返す */
	public find(x: number, y: number, z: number, next: number): number {
		let s = this.slot(x, y, z);
		if (this.slots[s] >= 0) return this.slots[s];
		if (3 * (next + 1) > this.keys.length) this.keys = grown(this.keys, 3 * (next + 1));
		this.keys[3 * next] = x; this.keys[3 * next + 1] = y; this.keys[3 * next + 2] = z;
		if (4 * next > 3 * this.slots.length) {
			this.slots = new Int32Array(2 * this.slots.length).fill(-1);
			for (let v = 0; v < next; v++) this.slots[this.slot(this.keys[3 * v], this.keys[3 * v + 1], this.keys[3 * v + 2])] = v;
			s = this.slot(x, y, z);
		}
		this.slots[s] = next;
		return next;
	}

	/** 組のある所か、入れる所 */
	private slot(x: number, y: number, z: number): number {
		const mask = this.slots.length - 1;
		let h = Math.imul(x, 0x9e3779b1);
		h = Math.imul(h ^ (h >>> 15) ^ y, 0x85ebca6b);
		h = Math.imul(h ^ (h >>> 13) ^ z, 0xc2b2ae35);
		for (let s = (h ^ (h >>> 16)) & mask; ; s = (s + 1) & mask) {
			const v = this.slots[s];
			if (v < 0 || (this.keys[3 * v] === x && this.keys[3 * v + 1] === y && this.keys[3 * v + 2] === z)) return s;
		}
	}
}

/** 長さ need 以上に広げた配列 */
function grown<A extends Float32Array | Int32Array | Uint32Array>(old: A, need: number): A {
	const a = new (old.constructor as new (n: number) => A)(Math.max(need, Math.ceil(1.5 * old.length)));
	a.set(old);
	return a;
}

/** 表面を切り分ける間隔 [mm]。升の半分 */
export function surfaceStep(h: Vec3): Vec3 {
	return h.map(x => x / 2) as Vec3;
}

export function buildSurface(s: Cae3Shape, g: Grid, u: Float64Array, field: StressField): Cae3Surface {
	const step = surfaceStep(g.h);
	const guess = Math.ceil(countPieces(s, step)) + 64;
	let position = new Float32Array(3 * guess);
	let disp = new Float32Array(3 * guess);
	let vm = new Float32Array(guess);
	let s1 = new Float32Array(guess);
	let index = new Uint32Array(6 * guess);
	let origin = new Uint32Array(2 * guess);
	let vertices = 0;
	let triangles = 0;
	const known = new VertexTable(guess);
	const round = 1e-5 * Math.min(...g.h);
	const out = new Float64Array(9);
	const inward: Vec3 = [0, 0, 0];
	const p: Vec3 = [0, 0, 0];
	const ids: number[] = [];
	for (let t = 0; t < s.area.length; t++) {
		if (s.area[t] === 0) continue;
		for (let d = 0; d < 3; d++) inward[d] = -s.normal[3 * t + d];
		splitByGrid(s, t, g.lo, step, polygon => {
			ids.length = 0;
			for (let i = 0; i < polygon.length; i += 3) {
				p[0] = polygon[i]; p[1] = polygon[i + 1]; p[2] = polygon[i + 2];
				const v = known.find(Math.round((p[0] - g.lo[0]) / round), Math.round((p[1] - g.lo[1]) / round), Math.round((p[2] - g.lo[2]) / round), vertices);
				if (v === vertices) {
					if (!fieldAt(g, u, field, p, out, inward)) out.fill(0);
					if (++vertices > vm.length) {
						position = grown(position, 3 * vertices);
						disp = grown(disp, 3 * vertices);
						vm = grown(vm, vertices);
						s1 = grown(s1, vertices);
					}
					for (let d = 0; d < 3; d++) {
						position[3 * v + d] = p[d];
						disp[3 * v + d] = out[6 + d];
					}
					vm[v] = mises(out);
					s1[v] = maxPrincipal(out);
				}
				if (!ids.includes(v)) ids.push(v);
			}
			for (let i = 1; i + 1 < ids.length; i++) {
				if (triangles === origin.length) {
					index = grown(index, 3 * (triangles + 1));
					origin = grown(origin, triangles + 1);
				}
				index[3 * triangles] = ids[0]; index[3 * triangles + 1] = ids[i]; index[3 * triangles + 2] = ids[i + 1];
				origin[triangles++] = s.origin[t];
			}
		});
	}
	return {
		position: position.slice(0, 3 * vertices), disp: disp.slice(0, 3 * vertices), mises: vm.slice(0, vertices), principal: s1.slice(0, vertices),
		index: index.slice(0, 3 * triangles), origin: origin.slice(0, triangles),
	};
}

/** 断面。平面の上の長方形を nu × nv の点に分けた値。形の外の点は NaN */
export type Cae3Section = {
	/** 点 (i, j) の位置は origin + i * du + j * dv [mm]。値は i + nu * j の順 */
	origin: Vec3;
	du: Vec3;
	dv: Vec3;
	nu: number;
	nv: number;
	mises: Float32Array;
	principal: Float32Array;
	disp: Float32Array;
};

/**
 * 点 point を通り normal に垂直な平面で切った断面の値。resolution は長いほうの辺の点の数。
 * 形の中かどうかは、平面と三角形の交わる線分を数えて決める。平面が形に当たらなければ null
 */
export function sliceField(s: Cae3Shape, g: FieldGrid, u: ArrayLike<number>, field: StressField, plane: { point: Vec3; normal: Vec3 }, resolution = 200): Cae3Section | null {
	const len = Math.hypot(...plane.normal);
	if (!(len > 0) || !(resolution >= 2 && resolution <= 2000)) return null;
	const n = plane.normal.map(x => x / len) as Vec3;
	// 平面の中の 2 つの向き。法線からいちばん遠い軸を使う
	const far = [0, 1, 2].reduce((a, b) => (Math.abs(n[b]) < Math.abs(n[a]) ? b : a), 0);
	const e: Vec3 = [0, 0, 0];
	e[far] = 1;
	const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const c = cross(n, e);
	const a = c.map(x => x / Math.hypot(...c)) as Vec3;
	const b = cross(n, a);
	const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
	const height = dot(plane.point, n);
	// 交わる線分（平面の中の座標で 4 つずつ）。平面に乗った頂点は、上側とみなす
	const lines: number[] = [];
	const v = s.vertices;
	const vertex = (i: number): Vec3 => [v[3 * i], v[3 * i + 1], v[3 * i + 2]];
	for (let t = 0; t < s.area.length; t++) {
		const ids = [s.tri[3 * t], s.tri[3 * t + 1], s.tri[3 * t + 2]];
		const h = ids.map(i => dot(vertex(i), n) - height);
		if ((h[0] >= 0) === (h[1] >= 0) && (h[1] >= 0) === (h[2] >= 0)) continue;
		for (let i = 0; i < 3; i++) {
			const j = (i + 1) % 3;
			if ((h[i] >= 0) === (h[j] >= 0)) continue;
			// 隣の三角形と同じ点になるよう、番号の小さい頂点から数える
			const [p, q] = ids[i] < ids[j] ? [i, j] : [j, i];
			const k = h[p] / (h[p] - h[q]);
			const x = vertex(ids[p]); const y = vertex(ids[q]);
			const at = x.map((w, d) => w + k * (y[d] - w)) as Vec3;
			lines.push(dot(at, a), dot(at, b));
		}
	}
	if (lines.length === 0) return null;
	let a0 = Infinity; let a1 = -Infinity; let b0 = Infinity; let b1 = -Infinity;
	for (let i = 0; i < lines.length; i += 2) {
		a0 = Math.min(a0, lines[i]); a1 = Math.max(a1, lines[i]);
		b0 = Math.min(b0, lines[i + 1]); b1 = Math.max(b1, lines[i + 1]);
	}
	const pitch = Math.max(a1 - a0, b1 - b0) / (resolution - 1);
	if (!(pitch > 0)) return null;
	const nu = Math.max(2, Math.round((a1 - a0) / pitch) + 1);
	const nv = Math.max(2, Math.round((b1 - b0) / pitch) + 1);
	const pu = (a1 - a0) / (nu - 1); const pv = (b1 - b0) / (nv - 1);
	const out: Cae3Section = {
		origin: n.map((x, d) => x * height + a[d] * a0 + b[d] * b0) as Vec3,
		du: a.map(x => x * pu) as Vec3, dv: b.map(x => x * pv) as Vec3, nu, nv,
		mises: new Float32Array(nu * nv).fill(NaN), principal: new Float32Array(nu * nv).fill(NaN), disp: new Float32Array(nu * nv).fill(NaN),
	};
	const value = new Float64Array(9);
	for (let j = 0; j < nv; j++) {
		// いちばん外の行は、線分の端にちょうど重なるので、ほんの少し内側を見る
		const y = b0 + Math.min(nv - 1 - 1e-6, Math.max(1e-6, j)) * pv;
		const hits: number[] = [];
		for (let i = 0; i < lines.length; i += 4) {
			if ((lines[i + 1] > y) === (lines[i + 3] > y)) continue;
			hits.push(lines[i] + (y - lines[i + 1]) / (lines[i + 3] - lines[i + 1]) * (lines[i + 2] - lines[i]));
		}
		hits.sort((p, q) => p - q);
		for (let k = 0; k + 1 < hits.length; k += 2) {
			const i0 = Math.max(0, Math.ceil((hits[k] - a0) / pu - 1e-6));
			const i1 = Math.min(nu - 1, Math.floor((hits[k + 1] - a0) / pu + 1e-6));
			for (let i = i0; i <= i1; i++) {
				const p = out.origin.map((x, d) => x + i * out.du[d] + j * out.dv[d]);
				if (!fieldAt(g, u, field, p, value)) continue;
				out.mises[i + nu * j] = mises(value);
				out.principal[i + nu * j] = maxPrincipal(value);
				out.disp[i + nu * j] = Math.hypot(value[6], value[7], value[8]);
			}
		}
	}
	return out;
}

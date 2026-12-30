/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元の CAE の結果を見せるためのデータ（Mech-Misskey で追加）: 面の三角形ごとの値と、平面で切った断面の値

import type { Grid } from '@/utility/cae3/grid.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import { fieldAt, maxPrincipal, mises } from '@/utility/cae3/stress.js';
import type { FieldGrid, StressField } from '@/utility/cae3/stress.js';
import { splitByGrid } from '@/utility/cae3/surface.js';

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

export function buildSurface(s: Cae3Shape, g: Grid, u: Float64Array, field: StressField): Cae3Surface {
	const position: number[] = [];
	const disp: number[] = [];
	const vm: number[] = [];
	const s1: number[] = [];
	const index: number[] = [];
	const origin: number[] = [];
	const known = new Map<string, number>();
	const step = g.h.map(x => x / 2) as Vec3;
	const round = 1e-5 * Math.min(...g.h);
	const out = new Float64Array(9);
	const inward: Vec3 = [0, 0, 0];
	for (let t = 0; t < s.area.length; t++) {
		if (s.area[t] === 0) continue;
		for (let d = 0; d < 3; d++) inward[d] = -s.normal[3 * t + d];
		splitByGrid(s, t, g.lo, step, polygon => {
			const ids: number[] = [];
			for (let i = 0; i < polygon.length; i += 3) {
				const p = [polygon[i], polygon[i + 1], polygon[i + 2]];
				const key = p.map((x, d) => Math.round((x - g.lo[d]) / round)).join();
				let v = known.get(key);
				if (v == null) {
					if (!fieldAt(g, u, field, p, out, inward)) out.fill(0);
					v = vm.length;
					known.set(key, v);
					position.push(p[0], p[1], p[2]);
					disp.push(out[6], out[7], out[8]);
					vm.push(mises(out));
					s1.push(maxPrincipal(out));
				}
				if (!ids.includes(v)) ids.push(v);
			}
			for (let i = 1; i + 1 < ids.length; i++) {
				index.push(ids[0], ids[i], ids[i + 1]);
				origin.push(s.origin[t]);
			}
		});
	}
	return {
		position: Float32Array.from(position), disp: Float32Array.from(disp), mises: Float32Array.from(vm), principal: Float32Array.from(s1),
		index: Uint32Array.from(index), origin: Uint32Array.from(origin),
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

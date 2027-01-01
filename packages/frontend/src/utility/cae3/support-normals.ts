/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 「面に垂直な向きだけ固定」に使う、支えの面の法線と、その面が止めない剛体の動き（Mech-Misskey で追加）。
// STL の曲面は平らな三角形の集まりなので、三角形の法線のままでは、円い穴や軸の面が多角形として回転まで止めてしまう。
// 選んだ面を support-shape.ts でもとの形に分け、円筒・円すい・球なら、その形の法線を式で出す。
// 平らな面では三角形の法線、そのほかの曲面では、選んだ面の中だけで作った頂点の法線の間を補う

import { ROUND, SMOOTH_TURN, jacobiEigen, roundNormal, roundingOf, splitSupport, writtenSlip } from '@/utility/cae3/support-shape.js';
import type { RoundShape } from '@/utility/cae3/support-shape.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';

/**
 * 形の分からない曲面で、頂点の法線の誤差を、まわりの三角形の法線のばらつきの何倍とみるか。12〜180 分割の、頂点の並びが不ぞろいな円筒・円すい・球では 0.51 倍まで。
 * 角の丸い四角・だ円が回転を止める効きは、細かい分割なら 0.61 倍から上なので、その間に置く。
 * 分割が粗くて円と見分けにくい形は「回る」とみなす側になる（たわみと応力を小さく見せないため）
 */
export const NORMAL_ERROR = 0.55;

/** 形の分からない曲面の、法線の誤差の下限 [rad]。隣どうしが同じ向きに傾く三角形では、ばらつきに誤差が表れないため */
export const CURVE_TILT = 0.005;

/** 円筒・円すい・球の、法線の誤差の下限 [rad]。別々に作られた 2 つの軸の、わずかなずれを同じ軸とみなす */
export const ROUND_TILT = 1e-4;

/** 形の分からない曲面 1 つ分の、頂点の法線 */
type Curve = {
	/** 曲面の三角形の角ごとの、頂点の法線の番号。負なら、三角形の法線を使う（番号は ~id） */
	corner: Int32Array;
	/** 頂点の法線と、まわりの三角形の法線のばらつき（xx, yy, zz, xy, yz, zx） */
	normal: Float64Array;
	spread: Float64Array;
	/** この面が止めない剛体の動き（平行移動 3 つと角速度 3 つの組）。回転の中心は center */
	motions: Float64Array;
	center: Vec3;
};

export type SupportNormals = {
	/** 選んだ三角形（tris の順）→ parts の番号。平らな面なら −1 */
	part: Int32Array;
	/** 曲面の中の、三角形の番号 */
	slot: Int32Array;
	/**
	 * 2 枚以上の三角形でできた平らな面の、面としての法線。無いものは三角形の法線を使う。
	 * 桁を丸めた STL では細い三角形の法線が傾き、面に沿った動きまで止めてしまうため。tilt は、頂点の丸めで傾きうる量の上限 [rad]
	 */
	flat: Map<number, { normal: Vec3; tilt: number }>;
	parts: (RoundShape | Curve)[];
};

/** 三角形 t の角 k の大きさ [rad] */
function angleAt(s: Cae3Shape, t: number, k: number): number {
	const v = s.vertices;
	const a = 3 * s.tri[3 * t + k]; const b = 3 * s.tri[3 * t + (k + 1) % 3]; const c = 3 * s.tri[3 * t + (k + 2) % 3];
	const ux = v[b] - v[a]; const uy = v[b + 1] - v[a + 1]; const uz = v[b + 2] - v[a + 2];
	const wx = v[c] - v[a]; const wy = v[c + 1] - v[a + 1]; const wz = v[c + 2] - v[a + 2];
	return Math.atan2(2 * s.area[t], ux * wx + uy * wy + uz * wz);
}

/** 法線がこれ [rad] より近い隣どうしは、同じ平面の三角形とみなす */
const SAME_PLANE = 1e-3;

/** 選んだ三角形（tris の順）ごとの、つながった同じ平面の三角形を合わせた面積。四角形をどちらの対角線で分けたかに、左右されないようにする */
function facetAreas(s: Cae3Shape, tris: Int32Array): Float64Array {
	const nv = s.vertices.length / 3;
	const parent = new Int32Array(tris.length).map((_, i) => i);
	const root = (i: number) => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const limit = Math.cos(SAME_PLANE);
	const seen = new Map<number, number>();
	for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		const a = s.tri[3 * t + k]; const b = s.tri[3 * t + (k + 1) % 3];
		const key = Math.min(a, b) * nv + Math.max(a, b);
		const j = seen.get(key);
		if (j == null) {
			seen.set(key, i);
		} else if (s.normal[3 * t] * s.normal[3 * tris[j]] + s.normal[3 * t + 1] * s.normal[3 * tris[j] + 1] + s.normal[3 * t + 2] * s.normal[3 * tris[j] + 2] >= limit) {
			parent[root(i)] = root(j);
		}
	}
	const area = new Float64Array(tris.length);
	for (let i = 0; i < tris.length; i++) area[root(i)] += s.area[tris[i]];
	return Float64Array.from(area, (_, i) => area[root(i)]);
}

function vertexNormals(s: Cae3Shape, tris: Int32Array): Omit<Curve, 'motions' | 'center'> {
	const limit = Math.cos(SMOOTH_TURN * Math.PI / 180);
	const half = Math.cos(SMOOTH_TURN * Math.PI / 360) - 1e-9;
	const corner = new Int32Array(3 * tris.length);
	// 頂点ごとに、法線の近い三角形をまとめる。next は同じ頂点の次のまとまり
	const first = new Map<number, number>();
	const next: number[] = [];
	const lead: number[] = [];
	for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		for (let k = 0; k < 3; k++) {
			const v = s.tri[3 * t + k];
			let id = first.get(v) ?? -1;
			let last = -1;
			while (id >= 0) {
				const u = lead[id];
				if (s.normal[3 * t] * s.normal[3 * u] + s.normal[3 * t + 1] * s.normal[3 * u + 1] + s.normal[3 * t + 2] * s.normal[3 * u + 2] >= limit) break;
				last = id;
				id = next[id];
			}
			if (id < 0) {
				id = lead.length;
				lead.push(t);
				next.push(-1);
				if (last < 0) first.set(v, id); else next[last] = id;
			}
			corner[3 * i + k] = id;
		}
	}
	const n = lead.length;
	const facet = facetAreas(s, tris);
	const normal = new Float64Array(3 * n);
	/** 角の大きさだけで平均した向き */
	const middle = new Float64Array(3 * n);
	const spread = new Float64Array(6 * n);
	const weight = new Float64Array(n);
	for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		for (let k = 0; k < 3; k++) {
			// 角の大きさに、同じ平面の面積も掛ける。平らな面と丸みのつなぎ目で、大きな平らな面の向きを保つ
			const w = angleAt(s, t, k);
			for (let d = 0; d < 3; d++) {
				normal[3 * corner[3 * i + k] + d] += w * facet[i] * s.normal[3 * t + d];
				middle[3 * corner[3 * i + k] + d] += w * s.normal[3 * t + d];
			}
		}
	}
	for (const m of [normal, middle]) for (let i = 0; i < n; i++) {
		const len = Math.hypot(m[3 * i], m[3 * i + 1], m[3 * i + 2]);
		for (let d = 0; d < 3; d++) m[3 * i + d] /= len;
	}
	const wide = new Uint8Array(n);
	for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		for (let k = 0; k < 3; k++) {
			const id = corner[3 * i + k];
			const w = angleAt(s, t, k);
			const x = s.normal[3 * t] - normal[3 * id]; const y = s.normal[3 * t + 1] - normal[3 * id + 1]; const z = s.normal[3 * t + 2] - normal[3 * id + 2];
			if (middle[3 * id] * s.normal[3 * t] + middle[3 * id + 1] * s.normal[3 * t + 1] + middle[3 * id + 2] * s.normal[3 * t + 2] < half) wide[id] = 1;
			weight[id] += w;
			spread[6 * id] += w * x * x; spread[6 * id + 1] += w * y * y; spread[6 * id + 2] += w * z * z;
			spread[6 * id + 3] += w * x * y; spread[6 * id + 4] += w * y * z; spread[6 * id + 5] += w * z * x;
		}
	}
	for (let i = 0; i < n; i++) for (let c = 0; c < 6; c++) spread[6 * i + c] /= weight[i];
	// 円すいの頂点のように、平均が離れすぎる所では、三角形の法線を使う
	for (let i = 0; i < corner.length; i++) if (wide[corner[i]] === 1) corner[i] = ~corner[i];
	return { corner, normal, spread };
}

const BARY = [0, 0, 0];

/** 点 p の重心座標を BARY に入れる */
function barycentric(s: Cae3Shape, t: number, p: ArrayLike<number>): void {
	const v = s.vertices;
	for (let k = 0; k < 3; k++) {
		const a = 3 * s.tri[3 * t + (k + 1) % 3]; const b = 3 * s.tri[3 * t + (k + 2) % 3];
		const ux = v[a] - p[0]; const uy = v[a + 1] - p[1]; const uz = v[a + 2] - p[2];
		const wx = v[b] - p[0]; const wy = v[b + 1] - p[1]; const wz = v[b + 2] - p[2];
		BARY[k] = (s.normal[3 * t] * (uy * wz - uz * wy) + s.normal[3 * t + 1] * (uz * wx - ux * wz) + s.normal[3 * t + 2] * (ux * wy - uy * wx)) / (2 * s.area[t]);
	}
}

/** 選んだ三角形の i 番目（形の三角形では t）の上の点 p での、支えの向き（単位ベクトル） */
export function supportNormal(s: Cae3Shape, sn: SupportNormals, i: number, t: number, p: ArrayLike<number>, out: Vec3): void {
	out[0] = s.normal[3 * t]; out[1] = s.normal[3 * t + 1]; out[2] = s.normal[3 * t + 2];
	const part = sn.part[i] < 0 ? null : sn.parts[sn.part[i]];
	if (part == null) {
		const flat = sn.flat.get(i);
		if (flat != null) [out[0], out[1], out[2]] = flat.normal;
		return;
	}
	if ('kind' in part) {
		if (!roundNormal(part, p, out)) {
			out[0] = s.normal[3 * t]; out[1] = s.normal[3 * t + 1]; out[2] = s.normal[3 * t + 2];
		}
		return;
	}
	barycentric(s, t, p);
	let x = 0; let y = 0; let z = 0;
	for (let k = 0; k < 3; k++) {
		const id = part.corner[3 * sn.slot[i] + k];
		const from = id < 0 ? s.normal : part.normal; const at = 3 * (id < 0 ? t : id);
		x += BARY[k] * from[at]; y += BARY[k] * from[at + 1]; z += BARY[k] * from[at + 2];
	}
	if (part.motions.length > 0) {
		// 止めない動きの向きの成分を、ほかよりずっと小さくする: (I + 1e8 Σ v vᵀ / |v|²) y = n
		let xx = 0; let yy = 0; let zz = 0; let xy = 0; let yz = 0; let zx = 0;
		const rx = p[0] - part.center[0]; const ry = p[1] - part.center[1]; const rz = p[2] - part.center[2];
		for (let m = 0; m < part.motions.length; m += 6) {
			const w = part.motions;
			const vx = w[m] + w[m + 4] * rz - w[m + 5] * ry; const vy = w[m + 1] + w[m + 5] * rx - w[m + 3] * rz; const vz = w[m + 2] + w[m + 3] * ry - w[m + 4] * rx;
			xx += vx * vx; yy += vy * vy; zz += vz * vz; xy += vx * vy; yz += vy * vz; zx += vz * vx;
		}
		const k = 1e8;
		xx = 1 + k * xx; yy = 1 + k * yy; zz = 1 + k * zz; xy *= k; yz *= k; zx *= k;
		const a = yy * zz - yz * yz; const b = zx * yz - xy * zz; const c = xy * yz - zx * yy;
		const d = xx * zz - zx * zx; const e = xy * zx - xx * yz; const f = xx * yy - xy * xy;
		[x, y, z] = [a * x + b * y + c * z, b * x + d * y + e * z, c * x + e * y + f * z];
	}
	const len = Math.hypot(x, y, z);
	if (!(len > 0)) return;
	out[0] = x / len; out[1] = y / len; out[2] = z / len;
}

/** 円筒・円すい・球の当てはめのずれで、点 p の法線 n がどれだけ動きうるか。2 乗の和を c（xx, yy, zz, xy, yz, zx）に足す */
function addSlack(r: RoundShape, p: Vec3, n: Vec3, c: Float64Array): void {
	const dx = p[0] - r.c[0]; const dy = p[1] - r.c[1]; const dz = p[2] - r.c[2];
	const h = r.kind === 'ball' ? 0 : dx * r.a[0] + dy * r.a[1] + dz * r.a[2];
	let ex = dx - h * r.a[0]; let ey = dy - h * r.a[1]; let ez = dz - h * r.a[2];
	const l = Math.sqrt(ex * ex + ey * ey + ez * ez);
	if (!(l > 0)) return;
	ex /= l; ey /= l; ez /= l;
	const w = r.slack;
	for (let q = 0; q < w.length; q += 7) {
		// 形が傾きとずれの分だけ動くと、点 p から見た軸（中心）がこれだけずれる
		const mx = w[q + 3] + w[q + 1] * dz - w[q + 2] * dy; const my = w[q + 4] + w[q + 2] * dx - w[q] * dz; const mz = w[q + 5] + w[q] * dy - w[q + 1] * dx;
		const a = mx * r.a[0] + my * r.a[1] + mz * r.a[2]; const e = mx * ex + my * ey + mz * ez;
		const k = -r.cos / l; const j = r.cos > 0 ? w[q + 6] * r.sin / r.cos : 0;
		const x = w[q + 1] * n[2] - w[q + 2] * n[1] + k * (mx - a * r.a[0] - e * ex) - j * ex - w[q + 6] * r.a[0];
		const y = w[q + 2] * n[0] - w[q] * n[2] + k * (my - a * r.a[1] - e * ey) - j * ey - w[q + 6] * r.a[1];
		const z = w[q] * n[1] - w[q + 1] * n[0] + k * (mz - a * r.a[2] - e * ez) - j * ez - w[q + 6] * r.a[2];
		c[0] += x * x; c[1] += y * y; c[2] += z * z; c[3] += x * y; c[4] += y * z; c[5] += z * x;
	}
}

const zeros = () => Array.from({ length: 6 }, () => new Array<number>(6).fill(0));

/** 剛体の動き t + ω × x（ω は 1 / L の単位）の、向き dir の成分 */
function motionRow(x: Vec3, dir: Vec3, L: number, row: number[]): void {
	row[0] = dir[0]; row[1] = dir[1]; row[2] = dir[2];
	row[3] = (x[1] * dir[2] - x[2] * dir[1]) / L; row[4] = (x[2] * dir[0] - x[0] * dir[2]) / L; row[5] = (x[0] * dir[1] - x[1] * dir[0]) / L;
}

/**
 * 「面に垂直な向きだけ固定」の支えの集まりが止めない剛体の動き。長さ 6（平行移動と、L を掛けた角速度）の、互いに垂直な単位ベクトルの列。
 * 動きで面に垂直にずれる大きさの 2 乗（held）を、法線の誤差から見積もった大きさの 2 乗（doubt）と比べ、誤差のほうが大きければ止まらないとみなす。
 * 誤差は、平らな面では座標の丸め、円筒・円すい・球では当てはめのずれ、そのほかの曲面では三角形の法線のばらつきから見積もる。
 * 面の広さや、支えの間の距離と形の大きさの比には、しきい値を置かない
 */
export function unheldMotions(s: Cae3Shape, faces: { tris: Int32Array; normals: SupportNormals }[], center: Vec3, L: number): number[][] {
	const held = zeros();
	const doubt = zeros();
	const row = new Array<number>(6).fill(0);
	const n: Vec3 = [0, 0, 0];
	const p: Vec3 = [0, 0, 0];
	const x: Vec3 = [0, 0, 0];
	const c = new Float64Array(6);
	const written = roundingOf(s);
	/** x・y・z の向きの成分の行 */
	const rows = [0, 1, 2].map(() => new Array<number>(6).fill(0));
	const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	for (const { tris, normals } of faces) for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		const w = s.area[t] / 3;
		const part = normals.part[i] < 0 ? null : normals.parts[normals.part[i]];
		// 頂点の丸めで、三角形の法線がどれだけ傾きうるか: 法線の向きのずれ / 三角形のいちばん短い高さ。つぶれかけた三角形は、どちらを向いているか分からないだけとみる
		let edge = 0; let slip = 0;
		for (let d = 0; d < 3; d++) {
			const [a, b, c] = [0, 1, 2].map(k => s.vertices[3 * s.tri[3 * t + k] + d]);
			edge = Math.max(edge, Math.abs(a - b), Math.abs(b - c), Math.abs(c - a));
			slip += Math.abs(s.normal[3 * t + d]) * ROUND * Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
		}
		const m = s.normal.subarray(3 * t, 3 * t + 3);
		slip += Math.max(...[0, 1, 2].map(k => writtenSlip(written, s.tri[3 * t + k], m)));
		const tiltBy = Math.min(1, normals.flat.get(i)?.tilt ?? slip * edge / s.area[t]);
		// 辺の中点の 3 点で、2 次まで正確
		for (let e = 0; e < 3; e++) {
			for (let d = 0; d < 3; d++) {
				p[d] = (s.vertices[3 * s.tri[3 * t + e] + d] + s.vertices[3 * s.tri[3 * t + (e + 1) % 3] + d]) / 2;
				x[d] = p[d] - center[d];
			}
			supportNormal(s, normals, i, t, p, n);
			motionRow(x, n, L, row);
			for (let a = 0; a < 6; a++) for (let b = 0; b <= a; b++) held[a][b] += w * row[a] * row[b];
			c.fill(0);
			let tilt = tiltBy;
			if (part != null && 'kind' in part) {
				addSlack(part, p, n, c);
				tilt = ROUND_TILT;
			} else if (part != null) {
				for (const k of [e, (e + 1) % 3]) {
					const id = part.corner[3 * normals.slot[i] + k];
					for (let q = 0; q < 6; q++) c[q] += NORMAL_ERROR ** 2 / 2 * part.spread[6 * (id < 0 ? ~id : id) + q];
				}
				tilt = Math.max(tilt, CURVE_TILT);
			}
			for (let q = 0; q < 3; q++) {
				c[q] += tilt * tilt;
				motionRow(x, axes[q], L, rows[q]);
			}
			const [rx, ry, rz] = rows;
			for (let a = 0; a < 6; a++) {
				const gx = w * (c[0] * rx[a] + c[3] * ry[a] + c[5] * rz[a]); const gy = w * (c[3] * rx[a] + c[1] * ry[a] + c[4] * rz[a]); const gz = w * (c[5] * rx[a] + c[4] * ry[a] + c[2] * rz[a]);
				for (let b = 0; b <= a; b++) doubt[a][b] += gx * rx[b] + gy * ry[b] + gz * rz[b];
			}
		}
	}
	for (const m of [held, doubt]) for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) m[b][a] = m[a][b];
	let size = 0;
	for (let a = 0; a < 6; a++) size += held[a][a];
	if (!(size > 0)) return zeros().map((r, a) => r.map((_, b) => (a === b ? 1 : 0)));
	// 倍精度の計算の丸め
	for (let a = 0; a < 6; a++) doubt[a][a] += 1e-13 * size;
	// held w ≤ doubt w となる動き。両方の和が単位行列になる座標で見る
	const sum = jacobiEigen(held.map((r, a) => r.map((v, b) => v + doubt[a][b])));
	const root = sum.values.map((v, k) => sum.vectors.map(r => r[k] / Math.sqrt(v)));
	const share = jacobiEigen(root.map(a => root.map(b => a.reduce((q, v, i) => q + v * b.reduce((r, w, j) => r + w * doubt[i][j], 0), 0))));
	const out: number[][] = [];
	for (const k of share.values.map((_, i) => i).filter(i => share.values[i] >= 0.5).sort((a, b) => share.values[b] - share.values[a])) {
		const w = [0, 1, 2, 3, 4, 5].map(i => root.reduce((q, r, j) => q + r[i] * share.vectors[j][k], 0));
		// 互いに垂直な単位ベクトルにそろえる（丸めのため 2 回）
		for (let pass = 0; pass < 2; pass++) {
			const len = Math.hypot(...w);
			for (let i = 0; i < 6; i++) w[i] /= len;
			for (const o of out) {
				const c = w.reduce((q, v, i) => q + v * o[i], 0);
				for (let i = 0; i < 6; i++) w[i] -= c * o[i];
			}
		}
		const len = Math.hypot(...w);
		out.push(w.map(v => v / len));
	}
	if (out.length === 1) {
		// 円すいなどの回転 1 つだけなら、三角形の分け方で混じる軸方向の移動（ねじの動き）を除く
		const w = [...out[0]];
		const turn = w[3] ** 2 + w[4] ** 2 + w[5] ** 2;
		const slide = turn > 1e-6 ? (w[0] * w[3] + w[1] * w[4] + w[2] * w[5]) / turn : 0;
		for (let d = 0; d < 3; d++) w[d] -= slide * w[3 + d];
		const size2 = (m: number[][]) => w.reduce((q, v, a) => q + v * w.reduce((r, u, b) => r + u * m[a][b], 0), 0);
		if (size2(held) <= size2(doubt)) {
			const len = Math.hypot(...w);
			out[0] = w.map(v => v / len);
		}
	}
	return out;
}

/** 作った支えの向きの控え。同じ面を、固定・反力・動いてしまう向きで何度も使うため */
const made = new WeakMap<Int32Array, { shape: Cae3Shape; normals: SupportNormals }>();

/** 選んだ面の、支えの向きを作る */
export function supportNormals(s: Cae3Shape, tris: Int32Array): SupportNormals {
	const known = made.get(tris);
	if (known?.shape === s) return known.normals;
	const normals = makeNormals(s, tris);
	made.set(tris, { shape: s, normals });
	return normals;
}

function makeNormals(s: Cae3Shape, tris: Int32Array): SupportNormals {
	const out: SupportNormals = { part: new Int32Array(tris.length).fill(-1), slot: new Int32Array(tris.length), flat: new Map(), parts: [] };
	for (const part of splitSupport(s, tris)) {
		if (part.kind === 'flat') {
			const flat = { normal: part.normal, tilt: flatTilt(s, part.tris.map(i => tris[i]), part.normal) };
			for (const i of part.tris) out.flat.set(i, flat);
			continue;
		}
		part.tris.forEach((i, k) => {
			out.part[i] = out.parts.length;
			out.slot[i] = k;
		});
		out.parts.push(part.kind === 'round' ? part.shape : makeCurve(s, Int32Array.from(part.tris, i => tris[i]), part.motion));
	}
	return out;
}

/**
 * 平らな面 tris の法線 n が、頂点の丸めで傾きうる量の上限 [rad]。
 * 三角形の面積ベクトルの和は面の周だけで決まるので、周の長さ × 頂点の n の向きのずれ / 面積を超えない
 */
function flatTilt(s: Cae3Shape, tris: number[], n: Vec3): number {
	const nv = s.vertices.length / 3;
	const written = roundingOf(s);
	const rim = new Map<number, number>();
	let area = 0; let slip = 0;
	for (const t of tris) {
		area += s.area[t];
		for (let k = 0; k < 3; k++) {
			const a = s.tri[3 * t + k]; const b = s.tri[3 * t + (k + 1) % 3];
			const key = Math.min(a, b) * nv + Math.max(a, b);
			if (!rim.delete(key)) rim.set(key, Math.hypot(...[0, 1, 2].map(d => s.vertices[3 * a + d] - s.vertices[3 * b + d])));
			slip = Math.max(slip, writtenSlip(written, a, n) + ROUND * (Math.abs(n[0] * s.vertices[3 * a]) + Math.abs(n[1] * s.vertices[3 * a + 1]) + Math.abs(n[2] * s.vertices[3 * a + 2])));
		}
	}
	return slip * [...rim.values()].reduce((sum, l) => sum + l, 0) / area;
}

/** motion は、面の形から分かっている、面が変わらない動き（原点まわり） */
function makeCurve(s: Cae3Shape, tris: Int32Array, motion: number[] | null): Curve {
	const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
	for (const t of tris) for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) {
		const v = s.vertices[3 * s.tri[3 * t + k] + d];
		lo[d] = Math.min(lo[d], v);
		hi[d] = Math.max(hi[d], v);
	}
	const center = lo.map((v, d) => (v + hi[d]) / 2) as Vec3;
	const L = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
	const curve: Curve = { ...vertexNormals(s, tris), center, motions: new Float64Array(0) };
	if (motion != null) {
		const [x, y, z, a, b, c] = motion;
		curve.motions = Float64Array.of(x + b * center[2] - c * center[1], y + c * center[0] - a * center[2], z + a * center[1] - b * center[0], a, b, c);
	}
	const normals: SupportNormals = { part: new Int32Array(tris.length), slot: Int32Array.from(tris, (_, i) => i), flat: new Map(), parts: [curve] };
	const motions = unheldMotions(s, [{ tris, normals }], center, L);
	return motions.length === 0 ? curve : { ...curve, motions: Float64Array.from(motions.flatMap(w => [w[0], w[1], w[2], w[3] / L, w[4] / L, w[5] / L])) };
}

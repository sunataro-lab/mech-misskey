/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 自分と交わる三角形の組を探す（Mech-Misskey で追加）。
// 三角形を、向きを合わせた箱の木にまとめ、重なる箱の中だけを比べる。箱が三角形の向きに沿うので、斜めの細長い三角形でも組が増えない
//   S. Gottschalk, M. C. Lin, D. Manocha, "OBBTree: a hierarchical structure for rapid interference detection,"
//   Proc. SIGGRAPH '96, pp. 171–180, 1996. doi:10.1145/237170.237244
// たくさんの三角形が集まる頂点（円の真ん中など）のまわりは、どの組も頂点で触れて箱では分けられないので、頂点から見た向きで別に比べる

import type { Cae3Shape } from '@/utility/cae3/shape.js';

/** 木の端の箱に入れる数 */
const LEAF = 4;

/** 頂点から見た向きで別に比べる、集まる三角形の数 */
const HUB = 64;

/** 箱 1 つの数: 中心 3・軸 9・半分の大きさ 3 */
const BOX = 15;

type Tree = {
	/** 並べ替えた番号と、節ごとの範囲・左の子（右は + 1。端なら −1） */
	order: Int32Array;
	from: Int32Array;
	to: Int32Array;
	child: Int32Array;
	box: Float64Array;
};

const COV = new Float64Array(6);
const AXES = new Float64Array(9);

/** 対称な 3 × 3 の行列 COV（xx, yy, zz, xy, yz, zx）の固有ベクトルを、AXES に 3 つ並べる。返すのは、いちばん大きい固有値の軸 */
function principalAxes(): number {
	const a = [COV[0], COV[3], COV[5], COV[3], COV[1], COV[4], COV[5], COV[4], COV[2]];
	AXES.fill(0);
	AXES[0] = AXES[4] = AXES[8] = 1;
	for (let sweep = 0; sweep < 12; sweep++) {
		const off = a[1] * a[1] + a[2] * a[2] + a[5] * a[5];
		if (off === 0 || off <= 1e-32 * (a[0] * a[0] + a[4] * a[4] + a[8] * a[8])) break;
		for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
			const v = a[3 * p + q];
			if (v === 0) continue;
			const th = (a[4 * q] - a[4 * p]) / (2 * v);
			const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
			const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
			for (let k = 0; k < 3; k++) {
				const x = a[3 * k + p]; const y = a[3 * k + q];
				a[3 * k + p] = c * x - s * y; a[3 * k + q] = s * x + c * y;
			}
			for (let k = 0; k < 3; k++) {
				const x = a[3 * p + k]; const y = a[3 * q + k];
				a[3 * p + k] = c * x - s * y; a[3 * q + k] = s * x + c * y;
				const m = AXES[3 * p + k]; const n = AXES[3 * q + k];
				AXES[3 * p + k] = c * m - s * n; AXES[3 * q + k] = s * m + c * n;
			}
		}
	}
	return a[0] >= a[4] && a[0] >= a[8] ? 0 : a[4] >= a[8] ? 1 : 2;
}

/** 点 3 つずつの組（points は 9 つずつ）を、箱の木にまとめる。pad は組ごとの、箱を広げる長さ */
function buildTree(points: Float64Array, n: number, pad: Float64Array | null): Tree {
	const order = new Int32Array(n).map((_, i) => i);
	let cap = Math.max(16, n);
	let from = new Int32Array(cap); let to = new Int32Array(cap); let child = new Int32Array(cap);
	let box = new Float64Array(BOX * cap);
	const key = new Float64Array(n);
	const center = new Float64Array(3 * n);
	for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) center[3 * i + d] = (points[9 * i + d] + points[9 * i + 3 + d] + points[9 * i + 6 + d]) / 3;
	let count = 1;
	to[0] = n;
	for (let node = 0; node < count; node++) {
		const a = from[node]; const b = to[node];
		let mx = 0; let my = 0; let mz = 0;
		for (let i = a; i < b; i++) {
			const c = 3 * order[i];
			mx += center[c]; my += center[c + 1]; mz += center[c + 2];
		}
		mx /= b - a; my /= b - a; mz /= b - a;
		COV.fill(0);
		for (let i = a; i < b; i++) for (let k = 9 * order[i], e = k + 9; k < e; k += 3) {
			const x = points[k] - mx; const y = points[k + 1] - my; const z = points[k + 2] - mz;
			COV[0] += x * x; COV[1] += y * y; COV[2] += z * z; COV[3] += x * y; COV[4] += y * z; COV[5] += z * x;
		}
		principalAxes();
		let grow = 0;
		if (pad != null) for (let i = a; i < b; i++) grow = Math.max(grow, pad[order[i]]);
		const at = BOX * node;
		box[at] = mx; box[at + 1] = my; box[at + 2] = mz;
		for (let k = 0; k < 3; k++) {
			const ux = AXES[3 * k]; const uy = AXES[3 * k + 1]; const uz = AXES[3 * k + 2];
			let lo = Infinity; let hi = -Infinity;
			for (let i = a; i < b; i++) for (let j = 9 * order[i], e = j + 9; j < e; j += 3) {
				const v = ux * (points[j] - mx) + uy * (points[j + 1] - my) + uz * (points[j + 2] - mz);
				if (v < lo) lo = v;
				if (v > hi) hi = v;
			}
			const mid = (lo + hi) / 2;
			box[at] += mid * ux; box[at + 1] += mid * uy; box[at + 2] += mid * uz;
			box[at + 3 + 3 * k] = ux; box[at + 4 + 3 * k] = uy; box[at + 5 + 3 * k] = uz;
			box[at + 12 + k] = (hi - lo) / 2 + grow;
		}
		if (b - a <= LEAF) {
			child[node] = -1;
			continue;
		}
		// 三角形の真ん中がいちばん散らばっている向きに、平均で 2 つに分ける（長さでは分けない。細長い三角形が並ぶとき、並ぶ向きに分けるため）
		COV.fill(0);
		for (let i = a; i < b; i++) {
			const c = 3 * order[i];
			const x = center[c] - mx; const y = center[c + 1] - my; const z = center[c + 2] - mz;
			COV[0] += x * x; COV[1] += y * y; COV[2] += z * z; COV[3] += x * y; COV[4] += y * z; COV[5] += z * x;
		}
		const top = 3 * principalAxes();
		for (let i = a; i < b; i++) {
			const c = 3 * order[i];
			key[order[i]] = AXES[top] * (center[c] - mx) + AXES[top + 1] * (center[c + 1] - my) + AXES[top + 2] * (center[c + 2] - mz);
		}
		let i = a; let j = b - 1;
		while (i <= j) {
			while (i <= j && key[order[i]] < 0) i++;
			while (i <= j && key[order[j]] >= 0) j--;
			if (i < j) {
				const w = order[i];
				order[i++] = order[j];
				order[j--] = w;
			}
		}
		// 片寄りすぎたら、半分ずつに分ける（木が深くなりすぎないように）
		if (Math.min(i - a, b - i) < (b - a) / 50) {
			order.subarray(a, b).sort((p, q) => key[p] - key[q]);
			i = (a + b) >> 1;
		}
		if (count + 2 > cap) {
			cap *= 2;
			const grown = (old: Int32Array) => {
				const v = new Int32Array(cap);
				v.set(old);
				return v;
			};
			from = grown(from); to = grown(to); child = grown(child);
			const box2 = new Float64Array(BOX * cap);
			box2.set(box);
			box = box2;
		}
		child[node] = count;
		from[count] = a; to[count++] = i;
		from[count] = i; to[count++] = b;
	}
	return { order, from, to, child, box };
}

const R = new Float64Array(9);
const Q = new Float64Array(9);
const T = new Float64Array(3);

/** 2 つの箱が離れているか、触れるだけか（分離軸 15 本） */
function apart(b: Float64Array, p: number, q: number): boolean {
	const x = b[q] - b[p]; const y = b[q + 1] - b[p + 1]; const z = b[q + 2] - b[p + 2];
	const ea = p + 12; const eb = q + 12;
	for (let i = 0; i < 3; i++) {
		const u = p + 3 + 3 * i;
		T[i] = x * b[u] + y * b[u + 1] + z * b[u + 2];
		let r = b[ea + i];
		for (let j = 0; j < 3; j++) {
			const v = q + 3 + 3 * j;
			const c = b[u] * b[v] + b[u + 1] * b[v + 1] + b[u + 2] * b[v + 2];
			R[3 * i + j] = c;
			Q[3 * i + j] = Math.abs(c);
			r += b[eb + j] * Q[3 * i + j];
		}
		if (Math.abs(T[i]) >= r) return true;
	}
	for (let j = 0; j < 3; j++) {
		if (Math.abs(T[0] * R[j] + T[1] * R[3 + j] + T[2] * R[6 + j]) >= b[eb + j] + b[ea] * Q[j] + b[ea + 1] * Q[3 + j] + b[ea + 2] * Q[6 + j]) return true;
	}
	for (let i = 0; i < 3; i++) {
		const i1 = (i + 1) % 3; const i2 = (i + 2) % 3;
		for (let j = 0; j < 3; j++) {
			// ほとんど平行な軸の外積は、向きが決まらないので使わない
			if (Q[3 * i + j] > 1 - 1e-8) continue;
			const j1 = (j + 1) % 3; const j2 = (j + 2) % 3;
			const r = b[ea + i1] * Q[3 * i2 + j] + b[ea + i2] * Q[3 * i1 + j] + b[eb + j1] * Q[3 * i + j2] + b[eb + j2] * Q[3 * i + j1];
			if (Math.abs(T[i2] * R[3 * i1 + j] - T[i1] * R[3 * i2 + j]) >= r) return true;
		}
	}
	return false;
}

/** 箱の重なる組ごとに 1 回だけ f を呼ぶ。f が false を返したら終わる。skip は、2 つの節の組を丸ごと飛ばすか */
function eachPair(tree: Tree, f: (i: number, j: number) => boolean, skip: ((a: number, b: number) => boolean) | null): boolean {
	const { order, from, to, child, box } = tree;
	const stack = [0, 0];
	while (stack.length > 0) {
		const b = stack.pop()!; const a = stack.pop()!;
		if (skip?.(a, b)) continue;
		if (a === b) {
			if (child[a] >= 0) {
				stack.push(child[a], child[a], child[a] + 1, child[a] + 1, child[a], child[a] + 1);
				continue;
			}
			for (let i = from[a]; i < to[a]; i++) for (let j = i + 1; j < to[a]; j++) if (!f(order[i], order[j])) return false;
			continue;
		}
		if (apart(box, BOX * a, BOX * b)) continue;
		if (child[a] < 0 && child[b] < 0) {
			for (let i = from[a]; i < to[a]; i++) for (let j = from[b]; j < to[b]; j++) if (!f(order[i], order[j])) return false;
		} else if (child[b] < 0 || (child[a] >= 0 && to[a] - from[a] >= to[b] - from[b])) {
			stack.push(child[a], b, child[a] + 1, b);
		} else {
			stack.push(a, child[b], a, child[b] + 1);
		}
	}
	return true;
}

const D = new Float64Array(3);

/** 三角形 a の辺が、三角形 b の内側を貫くか（端や縁に触れるだけなら false）。share は、2 つが共有する頂点（無ければ −1） */
function edgesPierce(s: Cae3Shape, a: number, b: number, share: number): boolean {
	const v = s.vertices;
	const nx = s.normal[3 * b]; const ny = s.normal[3 * b + 1]; const nz = s.normal[3 * b + 2];
	const o = 3 * s.tri[3 * b];
	const eps = 1e-6 * Math.sqrt(s.area[b]);
	let above = false; let below = false;
	for (let k = 0; k < 3; k++) {
		const p = 3 * s.tri[3 * a + k];
		D[k] = nx * (v[p] - v[o]) + ny * (v[p + 1] - v[o + 1]) + nz * (v[p + 2] - v[o + 2]);
		if (D[k] > eps) above = true; else if (D[k] < -eps) below = true;
	}
	if (!above || !below) return false;
	const lim = 2e-6 * s.area[b];
	for (let e = 0; e < 3; e++) {
		const g = (e + 1) % 3;
		if (!((D[e] > eps && D[g] < -eps) || (D[e] < -eps && D[g] > eps))) continue;
		const pi = s.tri[3 * a + e]; const qi = s.tri[3 * a + g];
		if (pi === share || qi === share) continue;
		const p = 3 * pi; const q = 3 * qi;
		const k = D[e] / (D[e] - D[g]);
		const x = v[p] + k * (v[q] - v[p]); const y = v[p + 1] + k * (v[q + 1] - v[p + 1]); const z = v[p + 2] + k * (v[q + 2] - v[p + 2]);
		let inside = true;
		for (let c = 0; c < 3 && inside; c++) {
			const i = 3 * s.tri[3 * b + c]; const j = 3 * s.tri[3 * b + (c + 1) % 3];
			const ex = v[j] - v[i]; const ey = v[j + 1] - v[i + 1]; const ez = v[j + 2] - v[i + 2];
			const wx = x - v[i]; const wy = y - v[i + 1]; const wz = z - v[i + 2];
			if (nx * (ey * wz - ez * wy) + ny * (ez * wx - ex * wz) + nz * (ex * wy - ey * wx) <= lim) inside = false;
		}
		if (inside) return true;
	}
	return false;
}

/** 2 つの三角形が、共有する頂点・辺のほかで交わるか */
export function trianglesCross(s: Cae3Shape, t: number, u: number): boolean {
	let shared = 0;
	let vertex = -1;
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (s.tri[3 * t + i] === s.tri[3 * u + j]) {
		shared++;
		vertex = s.tri[3 * t + i];
	}
	return shared < 2 && (edgesPierce(s, t, u, vertex) || edgesPierce(s, u, t, vertex));
}

/** 自分と交わる三角形の組。max 組を見つけたら、そこで終わる */
export function crossingPairs(s: Cae3Shape, max: number): [number, number][] {
	const pairs: [number, number][] = [];
	const items: number[] = [];
	for (let t = 0; t < s.area.length; t++) if (s.area[t] > 0) items.push(t);
	const n = items.length;
	if (n < 2) return pairs;
	const check = (t: number, u: number) => {
		if (trianglesCross(s, t, u) && !pairs.some(p => (p[0] === t && p[1] === u) || (p[0] === u && p[1] === t))) pairs.push([t, u]);
		return pairs.length < max;
	};

	const degree = new Int32Array(s.vertices.length / 3);
	for (const t of items) for (let k = 0; k < 3; k++) degree[s.tri[3 * t + k]]++;
	const hubs = new Map<number, number[]>();
	const points = new Float64Array(9 * n);
	for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
		const v = s.tri[3 * items[i] + k];
		for (let d = 0; d < 3; d++) points[9 * i + 3 * k + d] = s.vertices[3 * v + d];
		if (degree[v] >= HUB) {
			const list = hubs.get(v);
			if (list == null) hubs.set(v, [items[i]]); else list.push(items[i]);
		}
	}
	const tree = buildTree(points, n, null);
	let skip: ((a: number, b: number) => boolean) | null = null;
	if (hubs.size > 0) {
		// 節の中の全部の三角形が共有する、三角形の集まる頂点（3 つまで）
		const common = new Int32Array(3 * tree.from.length).fill(-1);
		for (let node = 0; node < tree.from.length && tree.to[node] > 0; node++) {
			const first = 3 * items[tree.order[tree.from[node]]];
			for (let k = 0; k < 3; k++) {
				const v = s.tri[first + k];
				if (degree[v] < HUB) continue;
				let all = true;
				for (let i = tree.from[node] + 1; i < tree.to[node] && all; i++) {
					const t = 3 * items[tree.order[i]];
					all = s.tri[t] === v || s.tri[t + 1] === v || s.tri[t + 2] === v;
				}
				if (all) common[3 * node + k] = v;
			}
		}
		skip = (a, b) => {
			for (let i = 3 * a; i < 3 * a + 3; i++) if (common[i] >= 0) for (let j = 3 * b; j < 3 * b + 3; j++) if (common[i] === common[j]) return true;
			return false;
		};
	}
	if (!eachPair(tree, (i, j) => check(items[i], items[j]), skip)) return pairs;

	// 頂点を共有する三角形は、頂点から見た向きの弧どうしが交わるときだけ交わる
	for (const [v, list] of hubs) {
		const dirs = new Float64Array(9 * list.length);
		const pad = new Float64Array(list.length);
		for (let i = 0; i < list.length; i++) {
			let w = 0;
			for (let k = 0; k < 3; k++) {
				const o = s.tri[3 * list[i] + k];
				if (o === v) continue;
				const x = s.vertices[3 * o] - s.vertices[3 * v]; const y = s.vertices[3 * o + 1] - s.vertices[3 * v + 1]; const z = s.vertices[3 * o + 2] - s.vertices[3 * v + 2];
				const len = Math.hypot(x, y, z);
				dirs[9 * i + w] = x / len; dirs[9 * i + w + 1] = y / len; dirs[9 * i + w + 2] = z / len;
				w += 3;
			}
			// 弧の真ん中の点も入れ、残りのふくらみの分だけ箱を広げる
			const o = 9 * i;
			const mx = dirs[o] + dirs[o + 3]; const my = dirs[o + 1] + dirs[o + 4]; const mz = dirs[o + 2] + dirs[o + 5];
			const len = Math.hypot(mx, my, mz);
			if (len > 1e-3) {
				dirs[o + 6] = mx / len; dirs[o + 7] = my / len; dirs[o + 8] = mz / len;
				const half = Math.atan2(Math.hypot(dirs[o] - dirs[o + 3], dirs[o + 1] - dirs[o + 4], dirs[o + 2] - dirs[o + 5]), len);
				pad[i] = 2 * Math.sin(half / 4) ** 2 + 1e-14;
			} else {
				pad[i] = 2;
			}
		}
		if (!eachPair(buildTree(dirs, list.length, pad), (i, j) => check(list[i], list[j]), null)) break;
	}
	return pairs;
}

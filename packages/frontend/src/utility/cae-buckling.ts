/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の線形座屈（Mech-Misskey で追加。2026.12.0-mech.8）。
// 静解析の応力から幾何剛性 Kσ を作り、(K + λ·Kσ)φ = 0 の正の λ（荷重の倍率）を小さい順に求める。
// 式は code_aster R7.05.01（線形座屈）と同じ形。出るのは板の面内に曲がる座屈だけで、面の外にふくらむ座屈は扱わない。
//
// 引張の多い形では負の λ ばかりが 0 の近くに集まり、固有値の繰り返しだけでは正の λ を見落とす。そこで、
// K + s·Kσ を LDLᵀ に分解したときの負のピボットの数が、0 と s の間にある正の λ の数に等しい（シルベスターの慣性則）ことを使い、
// 見つけた λ の手前に別の λ が無いことと、2 つ目・3 つ目に抜けが無いことを、数で確かめる

import { GAUSS6, MODE_TOL, applyBoundary, assemble, bMatrix, elementDT, expand, materialParams, solveStatic } from '@/utility/cae-fem.js';
import type { CaeField } from '@/utility/cae-fem.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { hasPressure, isAxisym } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { SparseSym, reverseCuthillMcKee, symmetricEigen } from '@/utility/mech-linear.js';

export type CaeBucklingMode = {
	/** 荷重の倍率（全部の荷重・自重・温度差に同じ数を掛ける） */
	factor: number;
	/** 座屈の形（節点の変位。最大の変位が 1） */
	shape: Float64Array;
	/** 倍率の誤差の見積もり（残差から出した上限）が MODE_TOL より小さく、これより小さい倍率の抜けも無いと確かめたか */
	converged: boolean;
};

export type CaeBuckling = {
	/** 倍率 1 の静解析 */
	field: CaeField;
	/** 正の倍率の小さい順 */
	modes: CaeBucklingMode[];
	/** 求めた数だけそろったか、searchLimit まで調べ切ったか（false なら、分解の回数の上限で止めた） */
	complete: boolean;
	/** 荷重を逆の向きにしたときの、いちばん小さい倍率（大きさ）。searchLimit までに無ければ null */
	negative: number | null;
	/** negative（null なら「無い」こと）を、modes の converged と同じように確かめたか */
	negativeConverged: boolean;
	/** ここまでは座屈しないと確かめた倍率（K + s·Kσ が正定値だった s） */
	safeUpTo: number;
	/** 調べる倍率の上限（ひずみの 2 乗平均が 1 になる倍率）。これより大きい倍率は返さない */
	searchLimit: number;
	/** 面内の応力が丸めの誤差しか無い（自由に伸びるだけなど）。倍率は求めない */
	stressFree: boolean;
	/** 倍率 1 での、要素の中の平均の応力から出したミーゼス応力 [MPa]（降伏と比べるときに使う。支えの角の特異な値を避けるため） */
	elementMises: Float64Array;
	/** elementMises の最大 */
	maxElementMises: number;
};

/** 最小の倍率のこの割合だけ手前で、正定値かどうかを確かめる */
const GUARD = 1e-3;
/** 分解の回数の上限（正の側、負の側のそれぞれ） */
const MAX_FACTOR = 14;

/** 積分の点 1 つ。w は厚さ × 面積の重み、dx・dy は 6 つの形状関数の微分、s は応力 [σx, σy, τxy]、e2 と total2 はひずみの成分の 2 乗の和（熱を引いたものと、引く前） */
type StressPoint = { nodes: Int32Array; w: number; dx: number[]; dy: number[]; s: [number, number, number]; e2: number; total2: number };

/**
 * 積分の点ごとの応力（節点で平均しない、熱のひずみを引いた値）を順に渡す。板の厚さの重みと材料の行列はここだけで使う。
 * 応力は要素の中でほぼ 1 次、形状関数の微分の積は 2 次なので、4 次まで正確な 6 点で積分する
 */
function eachStressPoint(model: CaeModel, mesh: CaeMesh, u: Float64Array, temp: Float64Array | null, f: (p: StressPoint, e: number) => void): void {
	const { d, eps1 } = materialParams(model);
	const ne = mesh.tri.length / 6;
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		const dTn = elementDT(temp, nodes);
		for (const [xi, eta, gw] of GAUSS6) {
			const { b, det, n } = bMatrix(mesh.xy, nodes, xi, eta);
			let ex = 0; let ey = 0; let g = 0;
			let dT = temp != null ? 0 : model.dT;
			const dx: number[] = [];
			const dy: number[] = [];
			for (let k = 0; k < 6; k++) {
				const bx = b[k * 2];
				const by = b[24 + k * 2];
				const ux = u[nodes[k] * 2];
				const uy = u[nodes[k] * 2 + 1];
				dx.push(bx); dy.push(by);
				ex += bx * ux; ey += by * uy; g += by * ux + bx * uy;
				if (dTn != null) dT += n[k] * dTn[k];
			}
			const total2 = ex * ex + ey * ey + g * g / 2;
			ex -= eps1[0] * dT; ey -= eps1[1] * dT; g -= eps1[2] * dT;
			f({
				nodes, w: gw * det * model.thickness, dx, dy,
				s: [d[0] * ex + d[1] * ey + d[2] * g, d[3] * ex + d[4] * ey + d[5] * g, d[6] * ex + d[7] * ey + d[8] * g],
				e2: ex * ex + ey * ey + g * g / 2, total2,
			}, e);
		}
	}
}

/** 幾何剛性 Kσ = ∫ Σ_ij σ_ij ∂iN_a ∂jN_b（x と y の変位に同じもの）と、ひずみの 2 乗平均、応力が丸めの誤差だけか、要素の平均の応力 */
function geometricStiffness(model: CaeModel, mesh: CaeMesh, u: Float64Array, temp: Float64Array | null, map: Int32Array, nFree: number): { kg: SparseSym; rms: number; stressFree: boolean; elementMises: Float64Array } {
	const kg = new SparseSym(nFree);
	const ne = mesh.tri.length / 6;
	const mean = new Float64Array(ne * 3);
	const vol = new Float64Array(ne);
	let sum = 0; let sumTotal = 0; let volume = 0;
	eachStressPoint(model, mesh, u, temp, ({ nodes, w, dx, dy, s: [sx, sy, txy], e2, total2 }, e) => {
		for (let a = 0; a < 6; a++) {
			const px = w * (sx * dx[a] + txy * dy[a]);
			const py = w * (txy * dx[a] + sy * dy[a]);
			for (let b = 0; b < 6; b++) {
				const v = px * dx[b] + py * dy[b];
				for (let c = 0; c < 2; c++) {
					const i = map[nodes[a] * 2 + c];
					const j = map[nodes[b] * 2 + c];
					if (i >= 0 && j >= 0) kg.add(i, j, v);
				}
			}
		}
		mean[e * 3] += w * sx; mean[e * 3 + 1] += w * sy; mean[e * 3 + 2] += w * txy;
		vol[e] += w;
		volume += w; sum += w * e2; sumTotal += w * total2;
	});
	const elementMises = new Float64Array(ne);
	const { E, nu, alpha } = model.material;
	for (let e = 0; e < ne; e++) {
		const sx = mean[e * 3] / vol[e]; const sy = mean[e * 3 + 1] / vol[e]; const txy = mean[e * 3 + 2] / vol[e];
		let sz = 0;
		if (model.plane === 'strain') {
			let dT = model.dT;
			if (temp != null) {
				// 2 次の要素の平均は、中点の 3 つの節点の値の平均
				dT = 0;
				for (let k = 3; k < 6; k++) dT += temp[mesh.tri[e * 6 + k]] / 3;
			}
			sz = nu * (sx + sy) - E * alpha * dT;
		}
		elementMises[e] = Math.sqrt(((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2) / 2 + 3 * txy ** 2);
	}
	return { kg, rms: Math.sqrt(sum / volume), stressFree: !(sum > 1e-16 * sumTotal), elementMises };
}

/**
 * K と G = −Kσ の組。帯が狭くなるように並べ替え、下の三角だけを行ごとに持つ。
 * (K − s·G)φ = 0 の s が荷重の倍率になる
 */
class Pencil {
	n: number;
	/** もとの番号 = perm[並べ替えた番号] */
	perm: number[];
	private start: Int32Array;
	private col: Int32Array;
	private kv: Float64Array;
	private gv: Float64Array;
	/** 分解した行の、最初の 0 でない列と、行の置き場所（列 j の成分は base[i] + j） */
	private first: Int32Array;
	private base: Int32Array;
	private size: number;

	constructor(k: SparseSym, kg: SparseSym) {
		const n = this.n = k.n;
		const cols = k.rows.map((row, i) => new Set([...row.keys(), ...kg.rows[i].keys()]));
		this.perm = reverseCuthillMcKee(cols.map((c, i) => [...c].filter(j => j !== i)));
		const inv = new Int32Array(n);
		this.perm.forEach((old, nu) => { inv[old] = nu; });
		this.start = new Int32Array(n + 1);
		this.first = new Int32Array(n);
		this.base = new Int32Array(n);
		const col: number[] = []; const kv: number[] = []; const gv: number[] = [];
		let size = 0;
		for (let i = 0; i < n; i++) {
			const old = this.perm[i];
			let first = i;
			for (const jo of cols[old]) {
				const j = inv[jo];
				if (j > i) continue;
				first = Math.min(first, j);
				col.push(j); kv.push(k.get(old, jo)); gv.push(-kg.get(old, jo));
			}
			this.start[i + 1] = col.length;
			this.first[i] = first;
			this.base[i] = size - first;
			size += i - first + 1;
		}
		this.size = size;
		this.col = Int32Array.from(col);
		this.kv = Float64Array.from(kv);
		this.gv = Float64Array.from(gv);
	}

	/** (a·K + b·G)·x */
	mul(a: number, b: number, x: Float64Array): Float64Array {
		const { n, start, col, kv, gv } = this;
		const y = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			let s = 0;
			for (let p = start[i]; p < start[i + 1]; p++) {
				const j = col[p];
				const v = a * kv[p] + b * gv[p];
				s += v * x[j];
				if (j !== i) y[j] += v * x[i];
			}
			y[i] += s;
		}
		return y;
	}

	/**
	 * K − s·G の LDLᵀ 分解（ピボットの入れ替えなし。行ごとに 0 でない所から）。
	 * negative は負のピボットの数。0 なら正定値で、普通のコレスキー分解ができたのと同じ。
	 * ピボットがもとの対角に比べて小さすぎると数が信用できないので、negative を −1 にする
	 */
	factor(s: number): Factor {
		const { n, start, col, kv, gv, first, base } = this;
		const l = new Float64Array(this.size);
		const d = new Float64Array(n);
		let negative = 0;
		for (let i = 0; i < n; i++) {
			const bi = base[i];
			let diagK = 0;
			for (let p = start[i]; p < start[i + 1]; p++) {
				l[bi + col[p]] = kv[p] - s * gv[p];
				if (col[p] === i) diagK = kv[p];
			}
			const fi = first[i];
			let dii = l[bi + i];
			// 途中では L·D を行に持ち、終わった列から D で割る
			for (let j = fi; j < i; j++) {
				const bj = base[j];
				let v = l[bi + j];
				let k = Math.max(fi, first[j]);
				let s0 = 0; let s1 = 0;
				for (; k + 3 < j; k += 4) {
					s0 += l[bi + k] * l[bj + k] + l[bi + k + 1] * l[bj + k + 1];
					s1 += l[bi + k + 2] * l[bj + k + 2] + l[bi + k + 3] * l[bj + k + 3];
				}
				for (; k < j; k++) s0 += l[bi + k] * l[bj + k];
				v -= s0 + s1;
				l[bi + j] = v;
			}
			for (let j = fi; j < i; j++) {
				const v = l[bi + j];
				const q = v / d[j];
				dii -= v * q;
				l[bi + j] = q;
			}
			if (!(Math.abs(dii) > 1e-13 * diagK)) return { negative: -1, solve: () => { throw new Error('factor'); } };
			if (dii < 0) negative++;
			d[i] = dii;
		}
		return {
			negative,
			solve: b => {
				const x = Float64Array.from(b);
				for (let i = 0; i < n; i++) {
					const bi = base[i];
					let v = x[i];
					for (let j = first[i]; j < i; j++) v -= l[bi + j] * x[j];
					x[i] = v;
				}
				for (let i = 0; i < n; i++) x[i] /= d[i];
				for (let i = n - 1; i >= 0; i--) {
					const bi = base[i];
					const v = x[i];
					for (let j = first[i]; j < i; j++) x[j] -= l[bi + j] * v;
				}
				return x;
			},
		};
	}
}

type Factor = { negative: number; solve: (b: Float64Array) => Float64Array };

/** 近似の固有値。lambda は向きをそろえた倍率（正）、x は並べ替えた番号の形、err は lambda の相対の誤差の上限 */
type Ritz = { lambda: number; x: Float64Array; err: number };

/** 除いて解く、もう分かった形。xᵀKx = 1 にそろえたものと、K·x */
type Known = { x: Float64Array; kx: Float64Array };

function dot(a: Float64Array, b: Float64Array): number {
	let s = 0;
	for (let i = 0; i < a.length; i++) s += a[i] * b[i];
	return s;
}

/** y += c·x */
function axpy(y: Float64Array, c: number, x: Float64Array): void {
	for (let i = 0; i < y.length; i++) y[i] += c * x[i];
}

/**
 * ブロックのランチョス法（直交化は全部のベクトルに 2 回）で、(K − λ·dir·G)φ = 0 の s に近い正の λ を求める。
 * dir = 1 が荷重の向きのまま、−1 が逆。f は A = K − s·dir·G の分解。known は、もう分かった形（K の内積で直交する範囲で解く）。
 * s より小さい λ の形が全部 known に入っていれば、残りの範囲で A は正定値になり、A の内積が使える（呼ぶ側が負のピボットの数で確かめる）。
 * A⁻¹·dir·G は A の内積で対称で、固有値は θ = 1/(λ − s)。負の λ は −1/s < θ < 0 に収まるので、s が求める λ に近いほど、
 * 引張の多い形でも正の側の端がはっきり分かれる。得られる正の θ は本当の値以下（λ は本当の値以上）になる。
 * s = 0 のときは、反対の向きのいちばん小さい倍率も同じ計算から出る（other）
 */
function lanczos(p: Pencil, f: Factor, s: number, dir: 1 | -1, known: Known[], want: number, limit: number): { modes: Ritz[]; other: Ritz | null } {
	const n = p.n;
	const block = 4;
	const maxDim = Math.min(n - known.length, 72);
	const sg = s * dir;
	let seed = 12345 + known.length;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed / 2147483648 - 0.5;
	};
	const project = (v: Float64Array) => { for (const { x, kx } of known) axpy(v, -dot(kx, v), x); return v; };
	const apply = (gx: Float64Array) => project(f.solve(gx));
	const q: Float64Array[] = []; // A の内積で正規直交
	const aq: Float64Array[] = []; // A·q
	const w: Float64Array[] = []; // A⁻¹·dir·G·q
	const t: number[][] = []; // qᵀ·dir·G·q
	/** 直交化して加える。残りが元の大きさに比べてごく小さければ（ほかの基底で表せる）加えない */
	const push = (v: Float64Array): boolean => {
		const norm0 = Math.sqrt(Math.max(0, dot(v, p.mul(1, -sg, v))));
		if (!(norm0 > 0)) return false;
		for (let i = 0; i < n; i++) v[i] /= norm0;
		for (let pass = 0; pass < 2; pass++) {
			project(v);
			for (let j = 0; j < q.length; j++) axpy(v, -dot(v, aq[j]), q[j]);
		}
		let av = p.mul(1, -sg, v);
		const norm = Math.sqrt(Math.max(0, dot(v, av)));
		if (!(norm > 1e-10)) return false;
		for (let i = 0; i < n; i++) v[i] /= norm;
		if (norm < 1e-3) for (let j = 0; j < q.length; j++) axpy(v, -dot(v, aq[j]), q[j]);
		av = p.mul(1, -sg, v);
		q.push(v); aq.push(av);
		return true;
	};
	let modes: Ritz[] = [];
	let other: Ritz | null = null;
	let from = 0; // 作用させていない最初のベクトル
	let lastCheck = 0;
	for (let retry = false; ;) {
		let stuck = false;
		if (from === q.length) {
			// 初めと、広がらなくなったとき（不変な部分空間に入った）は、ばらばらのベクトルから
			const before = q.length;
			for (let b = 0; b < block && q.length < maxDim; b++) {
				const v = new Float64Array(n);
				for (let i = 0; i < n; i++) v[i] = rand();
				push(apply(p.mul(0, dir, v)));
			}
			// 2 回続けて何も足せなければ、応力のある所の自由度を使い切っている
			stuck = q.length === before && retry;
			retry = q.length === before;
			if (retry && !stuck) continue;
			if (q.length === 0) break;
		}
		const to = q.length;
		const next: Float64Array[] = [];
		for (let j = from; j < to; j++) {
			const gq = p.mul(0, dir, q[j]);
			const row = q.map(v => dot(v, gq));
			t[j] = row;
			w[j] = apply(gq);
			next.push(Float64Array.from(w[j]));
		}
		from = to;
		const full = stuck || q.length >= maxDim;
		if (full || q.length - lastCheck >= 12) {
			lastCheck = q.length;
			const m = from;
			const a = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (__, j) => (j <= i ? t[i][j] : t[j][i])));
			const eig = symmetricEigen(a);
			const ritz = (k: number): Ritz => {
				const theta = eig.values[k];
				const z = eig.vectors[k];
				const x = new Float64Array(n);
				const r = new Float64Array(n);
				for (let j = 0; j < m; j++) { axpy(x, z[j], q[j]); axpy(r, z[j], w[j]); }
				axpy(r, -theta, x);
				const res = Math.sqrt(Math.max(0, dot(r, p.mul(1, -sg, r))));
				const lambda = s + 1 / theta;
				// |θ の誤差| ≤ 残差の大きさ（A の内積）。λ = s + 1/θ に直す
				return { lambda: Math.abs(lambda), x, err: res / (theta * theta) / Math.abs(lambda) };
			};
			modes = [];
			for (let k = m - 1; k >= 0 && modes.length < want; k--) {
				if (!(eig.values[k] > 0) || s + 1 / eig.values[k] > limit) break;
				modes.push(ritz(k));
			}
			other = s === 0 && eig.values[0] < 0 && -1 / eig.values[0] <= limit ? ritz(0) : null;
			const done = modes.length >= want && modes.every(r => r.err <= MODE_TOL) && (s !== 0 || (other != null && other.err <= MODE_TOL));
			if (done || full) break;
		}
		for (const v of next) if (q.length < maxDim) push(v);
	}
	return { modes, other };
}

/**
 * 向き dir の正の倍率を、小さい順に want 個。ritz は s = 0（K だけ）で求めた近似。
 * K − s·dir·G の負のピボットの数と、分かった倍率のうち s より小さいものの数が同じなら、s までに抜けは無い。
 * 1. 近似の最小の倍率のすぐ手前で数え、抜けが無ければその倍率を確かめたものとする
 * 2. 抜けがあるか、近似がまだ粗ければ、抜けの無い s を探して、そこをシフトにして残りを解き直す
 * 3. 2 つ目からは、残りが全部そろっていれば、最後の倍率のすぐ手前で 1 回だけ数えて、まとめて確かめる
 * found が確かめたもの、rest は分解の回数を使い切って確かめられなかった近似。safe は、最小の倍率を確かめた s（正定値だった s）。
 * complete は、want 個そろったか、limit まで調べ切ったか
 */
function search(p: Pencil, f0: Factor, dir: 1 | -1, ritz: Ritz[], want: number, limit: number, onFactor: () => void): { found: Ritz[]; rest: Ritz[]; safe: number; complete: boolean } {
	let budget = MAX_FACTOR;
	/** s で分解する。ちょうど倍率の上に当たるとピボットが 0 になるので、そのときは少し手前にずらす（使った s も返す） */
	const factorAt = (s: number): Factor & { s: number } => {
		for (let tries = 0; ; tries++) {
			const g = p.factor(dir * s);
			budget--;
			onFactor();
			if (g.negative >= 0 || tries === 1) return { ...g, s };
			s *= 1 - 1e-5;
		}
	};
	const found: Ritz[] = [];
	const known: Known[] = [];
	const accept = (r: Ritz) => {
		found.push(r);
		const kx = p.mul(1, 0, r.x);
		const c = 1 / Math.sqrt(dot(r.x, kx));
		known.push({ x: r.x.map(v => v * c), kx: kx.map(v => v * c) });
	};
	const below = (list: Ritz[], s: number) => list.reduce((c, r) => c + (r.lambda < s ? 1 : 0), 0);
	// lo までは found のほかに倍率が無く、残りのいちばん小さい倍率は hi 以下
	let lo = 0;
	let f = f0;
	let hi = Infinity;
	let safe = 0;
	let solvedAt = '0,0'; // 最後に解き直したときの lo と found の数
	while (found.length < want && budget > 0) {
		const r = ritz.length > 0 ? ritz[0] : null;
		if (r != null && r.err <= MODE_TOL && r.lambda <= hi) {
			const rest = ritz.slice(0, want - found.length);
			if (found.length > 0 && rest.length > 1 && found.length + rest.length === want && rest.every(v => v.err <= MODE_TOL)) {
				const all = [...found, ...rest].sort((a, b) => a.lambda - b.lambda);
				// くっついた倍率の間では数えない（その組の手前で数える）
				let j = all.length - 1;
				while (j > 0 && all[j - 1].lambda > all[j].lambda * (1 - GUARD / 4)) j--;
				const gap = j > 0 ? 1 - all[j - 1].lambda / all[j].lambda : 1;
				const s = all[j].lambda * (1 - Math.min(GUARD, gap / 2));
				if (s <= lo || factorAt(s).negative === j) {
					for (const v of rest) accept(v);
					break;
				}
			}
			const s = r.lambda * (1 - GUARD);
			const g = s > lo ? factorAt(s) : null;
			if (g == null || g.negative === below(found, g.s)) {
				if (g != null) { lo = g.s; f = g; }
				if (found.length === 0) safe = lo;
				accept(r);
				ritz = ritz.slice(1);
				hi = Infinity;
				continue;
			}
			hi = s;
		} else if (r != null) {
			hi = Math.min(hi, r.lambda); // 近似は本当の値以上
		} else if (hi === Infinity) {
			if (factorAt(limit).negative === found.length) {
				if (found.length === 0) safe = limit;
				return { found, rest: [], safe, complete: true };
			}
			hi = limit;
		}
		// 今の lo で、分かった形を除いて解き直していなければ、まずそれだけをする（重なった倍率の抜けは、ここで見つかる）。
		// それでも足りなければ、抜けの無い s を探す。lo = 0 からは桁で、あとは lo と hi の間で
		let moved = lo > 0 && solvedAt !== `${lo},${found.length}`;
		while (!moved && budget > 0) {
			const s = lo > 0 ? Math.sqrt(lo * hi) : hi / 8;
			if (s <= lo * (1 + GUARD / 10) || s <= 1e-12 * limit) break;
			const g = factorAt(s);
			if (g.negative === below(found, g.s)) { lo = g.s; f = g; moved = true; } else { hi = s; }
		}
		if (!moved) break;
		if (found.length === 0) safe = lo;
		solvedAt = `${lo},${found.length}`;
		ritz = lanczos(p, f, lo, dir, known, want - found.length, limit).modes;
	}
	return { found, rest: ritz.slice(0, want - found.length), safe, complete: found.length === want };
}

/**
 * 線形座屈。支えが足りない・荷重が無いなどは、静解析と同じ CaeSolveError になる。
 * 圧力と遠心力は変形に付いて向きが変わり、入れないと倍率が高めに（危険側に）出るので断る。
 * temp（節点ごとの温度の変化 [K]）は solveStatic と同じで、あれば一様な model.dT の代わりに使う
 */
export function solveBuckling(model: CaeModel, mesh: CaeMesh, opts: { count?: number; temp?: Float64Array | null; onProgress?: (p: number) => void } = {}): CaeBuckling {
	if (hasPressure(model) || (model.body != null && model.body.omega !== 0)) throw new Error('follower load');
	// 幾何剛性は平面のものだけ（周方向の応力の項が無い）
	if (isAxisym(model)) throw new Error('axisym');
	const count = Math.min(6, Math.max(1, opts.count ?? 3));
	const temp = opts.temp ?? null;
	// 分解の回数は解いてみるまで分からないので、済んだ回数だけで決まる（戻らない）進み具合にする
	let steps = 0;
	const tick = () => { steps++; opts.onProgress?.(steps / (steps + 3)); };
	const bc = applyBoundary(model, mesh);
	const field = solveStatic(model, mesh, bc, temp);
	tick();
	const asm = assemble(model, mesh, bc);
	const { kg, rms, stressFree, elementMises } = geometricStiffness(model, mesh, field.u, temp, asm.map, asm.nFree);
	let maxElementMises = 0;
	for (const v of elementMises) maxElementMises = Math.max(maxElementMises, v);
	// どこまで調べるか: 線形座屈は、座屈するまでのひずみが小さいことを前提にしている。ひずみの 2 乗平均が 1（100 %）になる倍率を超えると、
	// 応力がヤング率と同じくらいになり、材料の接線の剛性としての意味も無くなるので、そこで打ち切る
	const searchLimit = 1 / Math.max(rms, 1e-12);
	// 自由に伸びるだけの形では、応力は丸めの誤差しか無い（誤差の目安と同じ基準）。その倍率に意味は無いので、座屈なしとする
	if (stressFree) {
		opts.onProgress?.(1);
		return { field, modes: [], complete: true, negative: null, negativeConverged: true, safeUpTo: searchLimit, searchLimit, stressFree, elementMises, maxElementMises };
	}
	const pencil = new Pencil(asm.k, kg);
	const f0 = pencil.factor(0);
	tick();
	if (f0.negative !== 0) throw new Error('not positive definite'); // solveStatic で解けているので、ここには来ない
	const first = lanczos(pencil, f0, 0, 1, [], count, searchLimit);
	const pos = search(pencil, f0, 1, first.modes, count, searchLimit, tick);
	const neg = search(pencil, f0, -1, first.other != null ? [first.other] : [], 1, searchLimit, tick);
	const shapeOf = (x: Float64Array): Float64Array => {
		const free = new Float64Array(x.length);
		for (let i = 0; i < x.length; i++) free[pencil.perm[i]] = x[i];
		const u = expand(free, asm.map);
		let max = 0; let at = 0;
		for (let i = 0; i < u.length; i += 2) {
			const v = Math.hypot(u[i], u[i + 1]);
			if (v > max) { max = v; at = i; }
		}
		// 向きは決まらないので、最大の節点の大きいほうの成分を正にそろえる
		const scale = max === 0 ? 0 : Math.sign(Math.abs(u[at]) >= Math.abs(u[at + 1]) ? u[at] : u[at + 1]) / max;
		return u.map(v => v * scale);
	};
	const modes = [...pos.found, ...pos.rest].sort((a, b) => a.lambda - b.lambda).map(r => ({ factor: r.lambda, shape: shapeOf(r.x), converged: pos.found.includes(r) }));
	const negative = [...neg.found, ...neg.rest];
	opts.onProgress?.(1);
	return {
		field,
		modes,
		complete: pos.complete,
		negative: negative.length > 0 ? negative[0].lambda : null,
		negativeConverged: neg.complete,
		safeUpTo: pos.safe,
		searchLimit,
		stressFree,
		elementMises,
		maxElementMises,
	};
}

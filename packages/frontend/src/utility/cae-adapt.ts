/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の誤差の目安と、自動の細分化（Mech-Misskey で追加。2026.12.0-mech.8）。
// 誤差の目安は、要素の応力と、節点で平均してなめらかにした応力の差をエネルギーで測る
// （O. C. Zienkiewicz and J. Z. Zhu, "A Simple Error Estimator and Adaptive Procedure for Practical Engineering Analysis," 1987）。
// 細分化は、要素ごとの誤差が等しくなる大きさを決めて、メッシュを作り直して解く

import { BORE_LEVELS_REFINED, MeshError, autoMeshSize, baseSize, boreLength, boreSize, boreTooCoarse, buildMesh } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, GAUSS6, elementDT, materialParams, sectionOf, solveStatic, strainMatrix } from '@/utility/cae-fem.js';
import type { CaeField } from '@/utility/cae-fem.js';
import { solveDense } from '@/utility/mech-linear.js';
import { isAxisym, onAxis, signedArea } from '@/utility/cae-model.js';
import type { CaeModel, CaePlane, CaeTarget, Vec2 } from '@/utility/cae-model.js';

export type CaeErrorEstimate = {
	/** 全体の誤差の割合（0〜1）。誤差のエネルギーと、応力のエネルギーとの比の平方根 */
	eta: number;
	/** 要素ごとの誤差の割合。二乗平均が eta になるようにそろえてある（どの要素も同じなら、全部 eta） */
	element: Float64Array;
};

/**
 * 差のエネルギーから誤差の割合にするときの倍率。6 節点の三角形で節点の応力を平均するだけだと、
 * 誤差は本当の値の約 0.7 倍に出る。穴あき板・入り隅・回転円板・直交異方性で、細かいメッシュのひずみエネルギーとの差と比べて決めた
 * （これらの形で本当の誤差の約 0.8〜1.1 倍になる。固定した辺のある形では、辺の端の特異な応力のために 0.5〜0.9 倍と小さめに出る。
 * 軸対称の厚肉円筒では、ラメの式から出した本当の差の 0.7〜1.3 倍）
 */
const ERROR_FACTOR = 1.4;

/**
 * 応力の成分の並びと材料の扱い。成分の数や重みに関わることは、全部ここに集める
 * （平面なら σx・σy・τxy の 3 つで、重みは板の厚さ。軸対称なら σr・σz・τrz・σθ の 4 つで、重みは 2πr）
 */
type StressSpace = {
	/** 弾性の行列（σ = D ε、行の順）と、その逆 */
	d: number[];
	c: number[];
	/** 温度 1 K あたりの熱ひずみ */
	eps1: readonly number[];
	/** 節点で平均した応力（成分ごと） */
	nodal: Float64Array[];
	/** 積分の重み（面積にかけるもの） */
	weight: (x: number) => number;
	/** ひずみの行列と要素の節点の変位から、積分の点のひずみ */
	strain: (b: Float64Array, ue: Float64Array) => number[];
};

function stressSpace(model: CaeModel, field: Pick<CaeField, 'sx' | 'sy' | 'txy' | 'st'>): StressSpace {
	const { d, eps1 } = materialParams(model);
	const sec = sectionOf(model);
	const nodal = [field.sx, field.sy, field.txy, ...(field.st != null ? [field.st] : [])];
	return {
		d,
		c: inverse(d, nodal.length),
		eps1,
		nodal,
		weight: x => sec.t * sec.ring(x),
		strain: (b, ue) => {
			const out = nodal.map(() => 0);
			for (let r = 0; r < out.length; r++) for (let i = 0; i < 12; i++) out[r] += b[r * 12 + i] * ue[i];
			return out;
		},
	};
}

/** n × n の行列（行の順）の逆 */
function inverse(a: number[], n: number): number[] {
	const rows = Array.from({ length: n }, (_, i) => a.slice(i * n, i * n + n));
	const out = new Array<number>(n * n);
	for (let j = 0; j < n; j++) {
		solveDense(rows, rows.map((_, i) => (i === j ? 1 : 0))).forEach((v, i) => { out[i * n + j] = v; });
	}
	return out;
}

/** 行列（n × n、行の順）× ベクトル */
function mul(a: number[], v: number[]): number[] {
	return v.map((_, i) => v.reduce((s, x, j) => s + a[i * v.length + j] * x, 0));
}

/**
 * 誤差の目安。本当の誤差ではなく、隣の要素との応力の食い違いから見積もった値。
 * temp は、静解析に渡した節点ごとの温度の変化 [K]（無ければ一様な model.dT）
 */
export function estimateError(model: CaeModel, mesh: CaeMesh, field: CaeField, temp: Float64Array | null = null): CaeErrorEstimate {
	const sp = stressSpace(model, field);
	const sec = sectionOf(model);
	const ne = mesh.tri.length / 6;
	const err2 = new Float64Array(ne);
	const ue = new Float64Array(12);
	/** 応力のエネルギー σᵀ D⁻¹ σ */
	const energyOf = (s: number[]) => mul(sp.c, s).reduce((sum, v, i) => sum + v * s[i], 0);
	let energy = 0;
	let error = 0;
	let scale = 0;
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		for (let i = 0; i < 12; i++) ue[i] = field.u[nodes[i >> 1] * 2 + (i & 1)];
		const dTn = elementDT(temp, nodes);
		// なめらかにした応力は 2 次式なので、差の 2 乗は 4 次式。6 点で積分する
		for (const [xi, eta, w] of GAUSS6) {
			const { b, det, n, x } = strainMatrix(sec, mesh.xy, nodes, xi, eta);
			const at = (v: ArrayLike<number>) => n.reduce((s, nk, k) => s + nk * v[nodes[k]], 0);
			const dT = temp != null && dTn != null ? at(temp) : model.dT;
			const eps = sp.strain(b, ue);
			const eps0 = eps.map((_, i) => sp.eps1[i] * dT);
			const sig = mul(sp.d, eps.map((v, i) => v - eps0[i]));
			const f = w * det * sp.weight(x);
			scale += f * (energyOf(mul(sp.d, eps)) + energyOf(mul(sp.d, eps0)));
			energy += f * energyOf(sig);
			err2[e] += ERROR_FACTOR ** 2 * f * energyOf(sig.map((s, i) => at(sp.nodal[i]) - s));
		}
		error += err2[e];
	}
	const total = energy + error;
	// 自由に伸びるだけの熱ひずみなど、応力が丸めの誤差しか無いときは、割合を出しても意味が無いので 0 にする
	if (!(total > 1e-16 * scale)) return { eta: 0, element: new Float64Array(ne) };
	return { eta: Math.sqrt(error / total), element: err2.map(v => Math.sqrt(v * ne / total)) };
}

/**
 * 鋭い入り隅とみなす、折れ角（内側の角 − 180°）の下限 [°]。
 * 線形の弾性では、入り隅の応力は r^(λ−1) で無限大に近づく。折れ角 90° で λ = 0.545、30° で 0.752（Williams の固有値の式）。
 * 30° は、90° のすみ肉を 3 本の折れ線で近くときの角。これ以下は曲線を折れ線にしたものとみなす
 */
export const SHARP_TURN = 30;

/**
 * 頂点 i での外形の折れ角 [°]。入り隅が正、出隅が負（時計回りの外形でも同じ）。
 * 軸対称の、軸の上の頂点では、軸で折り返した形の角にする（円すい形のくぼみの底も、鋭ければ応力が無限大に近づく）
 */
function turnAt(m: Outline, i: number): number {
	const turn = rawTurn(m.outline, i);
	const n = m.outline.length;
	// 内側の角は 180° + turn。隣の辺の片方が軸の上なら、折り返すとその 2 倍になる
	const mirrored = isAxisym(m) && onAxis(m, { kind: 'edge', i }) !== onAxis(m, { kind: 'edge', i: (i + n - 1) % n });
	return mirrored ? 180 + 2 * turn : turn;
}

/** 軸で折り返す前の、頂点 i での折れ角 [°] */
function rawTurn(poly: Vec2[], i: number): number {
	const n = poly.length;
	const a = poly[(i + n - 1) % n];
	const b = poly[i];
	const c = poly[(i + 1) % n];
	const ux = b[0] - a[0]; const uy = b[1] - a[1];
	const wx = c[0] - b[0]; const wy = c[1] - b[1];
	return -(signedArea(poly) >= 0 ? 1 : -1) * Math.atan2(ux * wy - uy * wx, ux * wx + uy * wy) * 180 / Math.PI;
}

type Outline = Pick<CaeModel, 'outline'> & { plane?: CaePlane };

/**
 * 鋭い入り隅の頂点の番号（小さい順）。ここでは、メッシュを細かくするほど最大の応力が上がり続ける。
 * 円弧を折れ線にした切欠きの頂点（折れ角 SHARP_TURN 以下）は含めない
 */
export function sharpCorners(model: Outline): number[] {
	return model.outline.map((_, i) => i).filter(i => turnAt(model, i) > SHARP_TURN + 1e-6);
}

/**
 * 最大の応力の節点が、応力が理論上いくらでも大きくなりうる所の近くにあるか。sharp = 鋭い入り隅、
 * edge = 支え・荷重の付いた辺の端と、支え・荷重の付いた頂点、null = どちらでもない（穴の縁や切欠きの底など）。
 * 対称面のように、辺に垂直な向きだけを止めた辺は、鏡に映した形が端でなめらかなら含めない。圧力は、途中で切れても応力が有限なので含めない
 * 最大が端の隣の節点に出ることもあるので、その節点に付く要素の大きさの 3 倍までを近くとみなす
 */
export function singularAt(model: CaeModel, mesh: CaeMesh, node: number): 'sharp' | 'edge' | null {
	const x = mesh.xy[node * 2]; const y = mesh.xy[node * 2 + 1];
	let size = 0;
	for (let e = 0; e < mesh.tri.length; e += 6) {
		const t = mesh.tri.subarray(e, e + 6);
		if (!t.includes(node)) continue;
		for (let k = 0; k < 3; k++) size = Math.max(size, Math.hypot(mesh.xy[t[k] * 2] - mesh.xy[t[(k + 1) % 3] * 2], mesh.xy[t[k] * 2 + 1] - mesh.xy[t[(k + 1) % 3] * 2 + 1]));
	}
	const near = (i: number) => Math.hypot(model.outline[i][0] - x, model.outline[i][1] - y) <= 3 * size;
	if (sharpCorners(model).some(near)) return 'sharp';
	const n = model.outline.length;
	const ends = (t: CaeTarget) => (t.kind === 'vertex' ? [t.i] : t.kind === 'edge' ? [t.i, (t.i + 1) % n] : []);
	const mirror = ({ target: t, fix }: CaeModel['supports'][number]) => {
		if (t.kind !== 'edge' || fix === 'xy') return false;
		const [a, b] = [model.outline[t.i], model.outline[(t.i + 1) % n]];
		const [along, across] = fix === 'x' ? [b[1] - a[1], b[0] - a[0]] : [b[0] - a[0], b[1] - a[1]];
		return Math.abs(across) <= 1e-6 * Math.abs(along);
	};
	const mirrors = model.supports.filter(mirror);
	const held = (i: number, fix: string) => mirrors.some(s => s.fix === fix && s.target.kind === 'edge' && s.target.i === i);
	// 鏡に映すと、端の内側の角は 2 倍になる。同じ対称面を頂点で分けただけの所は、端とみなさない
	const smooth = (s: CaeModel['supports'][number], i: number) => mirror(s) && (180 + 2 * rawTurn(model.outline, i) <= SHARP_TURN + 1e-6
		|| (Math.abs(rawTurn(model.outline, i)) < 1e-6 && held(i, s.fix) && held((i + n - 1) % n, s.fix)));
	const supported = model.supports.flatMap(s => ends(s.target).filter(i => !smooth(s, i)));
	const loaded = model.loads.filter(l => l.fx !== 0 || l.fy !== 0).flatMap(l => ends(l.target));
	return [...supported, ...loaded].some(near) ? 'edge' : null;
}

/** 節点の数の上限のうち、使い切ったとみなす割合 */
const NODES_USED = 0.8;
/** 誤差の目安がこれより小さければ、細かくしない（0.05 %） */
export const ETA_TARGET = 5e-4;
/** 1 回で小さくする・大きくする倍率の限り。特異な点のまわりだけに節点が集まりすぎるのを防ぐ */
const SHRINK_MIN = 1 / 4;
const GROW_MAX = 2;
/** 大きさの変わり方の限り（離れる距離あたり。初めのメッシュと同じ） */
const GRADE = 0.35;
/**
 * 大きさを決める指数。2 次の要素の応力の誤差は h² に比例し、要素 1 つの誤差（エネルギーの平方根）は、
 * それに面積の平方根 h をかけた h³ に比例する。誤差を τ にそろえるには、大きさを (τ/誤差)^(1/3) 倍にする。
 * 特異な点に触れる要素では誤差が h^λ（λ < 1）でしか減らないので、1 回では足りない。そのぶんは次の回で細かくする
 */
const SIZE_EXPONENT = 1 / 3;

/**
 * 要素の誤差から、次のメッシュの大きさを隅の節点ごとに決める。節点の数が nodes くらいになるように、そろえる誤差の値を探す。
 * 誤差の小さい所は、今より粗くする（同じ節点の数で、誤差の大きい所に回せる。初めの刻みが細かいときによく効く）
 */
export function targetSizes(model: CaeModel, mesh: CaeMesh, element: Float64Array, nodes: number): Float64Array {
	const nc = mesh.corners;
	const ne = element.length;
	const at = (i: number): Vec2 => [mesh.xy[i * 2], mesh.xy[i * 2 + 1]];
	const dist = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
	// 今の大きさ（同じ面積の正三角形の辺）と、隣の節点までの距離
	const size0 = new Float64Array(ne);
	const near: Map<number, number>[] = Array.from({ length: nc }, () => new Map());
	for (let e = 0; e < ne; e++) {
		const v = [mesh.tri[e * 6], mesh.tri[e * 6 + 1], mesh.tri[e * 6 + 2]];
		const [a, b, c] = v.map(at);
		size0[e] = Math.sqrt(2 / Math.sqrt(3) * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])));
		for (let k = 0; k < 3; k++) {
			const p = v[k]; const q = v[(k + 1) % 3];
			const d = dist(at(p), at(q));
			near[p].set(q, d);
			near[q].set(p, d);
		}
	}
	const cap = 2 * Math.max(mesh.size, autoMeshSize(model));
	const floor = polylineFloor(model, mesh);
	// 軸対称の細い中心の穴は体積が小さく、エネルギーの誤差に出にくいので、半径からも大きさを決める
	const boreSizes = (floor: number) => {
		const bore = boreSize(model, floor);
		return Float64Array.from({ length: nc }, (_, i) => bore(at(i)));
	};
	let boreFloor = (model.meshSize ?? autoMeshSize(model)) / BORE_LEVELS_REFINED;
	let boreAt = boreSizes(boreFloor);

	const make = (tau: number): Float64Array => {
		const sum = new Float64Array(nc);
		const count = new Float64Array(nc);
		for (let e = 0; e < ne; e++) {
			const r = element[e] > 0 ? Math.min(GROW_MAX, Math.max(SHRINK_MIN, (tau / element[e]) ** SIZE_EXPONENT)) : GROW_MAX;
			for (let k = 0; k < 3; k++) {
				sum[mesh.tri[e * 6 + k]] += Math.log(size0[e] * r);
				count[mesh.tri[e * 6 + k]]++;
			}
		}
		const s = sum.map((v, i) => Math.max(floor[i], Math.min(cap, boreAt[i], Math.exp(v / count[i]))));
		// 小さい所から離れるにつれて大きくなる速さを抑える。向きを変えながら、変わらなくなるまで伝える
		for (let changed = true, back = false; changed; back = !back) {
			changed = false;
			for (let k = 0; k < nc; k++) {
				const i = back ? nc - 1 - k : k;
				for (const [j, d] of near[i]) {
					if (s[j] + GRADE * d < s[i] * (1 - 1e-9)) { s[i] = s[j] + GRADE * d; changed = true; }
				}
			}
		}
		return s;
	};
	/** 出来上がる節点の数の見当（今の要素 1 つが (今の大きさ/目標)² 個に分かれる） */
	const countOf = (s: Float64Array): number => {
		let c = 0;
		for (let e = 0; e < ne; e++) {
			for (const [xi, eta, w] of GAUSS6) {
				const h = s[mesh.tri[e * 6]] * (1 - xi - eta) + s[mesh.tri[e * 6 + 1]] * xi + s[mesh.tri[e * 6 + 2]] * eta;
				c += 2 * w * (size0[e] / h) ** 2;
			}
		}
		return c * (mesh.xy.length / 2) / ne;
	};
	// 長い穴では、穴の面だけで節点を使い切ると、ほかの所が粗くなって誤差が減らない。節点の 3 分の 2 に収まるまで緩める（今の粗さまで）
	const boreNow = boreLength(model, mesh);
	while (boreFloor < boreNow && countOf(make(1e3)) > nodes * 2 / 3) {
		boreFloor = Math.min(boreNow, boreFloor * 2);
		boreAt = boreSizes(boreFloor);
	}
	let lo = Math.log(1e-9);
	let hi = Math.log(1e3);
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		if (countOf(make(Math.exp(mid))) > nodes) lo = mid; else hi = mid;
	}
	return make(Math.exp(hi));
}

/**
 * 曲線を折れ線にした頂点（折れ角 SHARP_TURN 以下）のまわりの、大きさの下限（節点ごと。無ければ 0）。
 * 折れ線の辺より細かくすると、もとの曲線には無い頂点の角に応力が集まり、最大の応力が大きすぎる値に向かう。
 * 辺の長さで止める。長い辺の間の緩い入り隅では、初めのメッシュの大きさで止める（長い辺の間の緩い出隅は、曲線ではないので止めない）
 */
function polylineFloor(model: CaeModel, mesh: CaeMesh): Float64Array {
	const poly = model.outline;
	const n = poly.length;
	const base = baseSize(model);
	const sharp = new Set(sharpCorners(model));
	const lengths = poly.map((p, i) => Math.hypot(poly[(i + 1) % n][0] - p[0], poly[(i + 1) % n][1] - p[1]));
	const soft = poly.map((_, i) => i).filter(i => Math.abs(turnAt(model, i)) <= SHARP_TURN + 1e-6)
		.map(i => ({ p: poly[i], turn: turnAt(model, i), edge: Math.min(lengths[i], lengths[(i + n - 1) % n]), size: base(poly[i]) }))
		.filter(v => v.turn > 0 || v.edge < v.size)
		.map(v => ({ p: v.p, size: Math.min(v.edge, v.size) }));
	const out = new Float64Array(mesh.corners);
	for (let k = 0; k < mesh.corners; k++) {
		const d = (p: Vec2) => Math.hypot(mesh.xy[k * 2] - p[0], mesh.xy[k * 2 + 1] - p[1]);
		const toSharp = Math.min(...[...sharp].map(i => d(poly[i])));
		for (const v of soft) {
			const r = d(v.p);
			if (r <= v.size * 1.01 && r < toSharp) out[k] = Math.max(out[k], v.size);
		}
	}
	return out;
}

export type AdaptRound = {
	/** 0 が初めのメッシュ */
	round: number;
	mesh: CaeMesh;
	field: CaeField;
	error: CaeErrorEstimate;
	/** 節点の数 */
	nodes: number;
	/** 最大のミーゼス応力 [MPa]。直交異方性の材料なら、最大の Tsai-Wu の強度比の逆数 */
	peak: { kind: 'mises' | 'strength'; value: number; node: number };
	/** 細分化の回ではなく、中心の穴の面に節点を多く回して作り直したメッシュの結果か */
	bore?: true;
};

/**
 * 止めた理由。rounds = 決めた回数を終えた、target = 誤差の目安が十分小さい、maxNodes = 節点の上限で頭打ち、
 * stalled = 細かくしても誤差の目安が減らない、failed = 次のメッシュが作れない・解けない
 */
export type AdaptStop = 'rounds' | 'target' | 'maxNodes' | 'stalled' | 'failed';

export type AdaptResult = { rounds: AdaptRound[]; stop: AdaptStop };

/**
 * 自動の細分化つきの静解析（一様な温度差まで。熱伝導の温度の分布は、メッシュが変わると合わないので使えない）。
 * 初めのメッシュで解いたあと、細かくして解き直すのを rounds 回まで。onRound は、初めの結果も含めて 1 回解くたびに呼ぶ。
 * 誤差の目安が前の回より減らなかった結果は捨てるので、最後の回がいちばん良い。
 * 軸対称の細長い管では、初めのメッシュで穴の面の節点を抑えたぶん、終わっても抑えないメッシュに届かないことがある。
 * そのときは抑えないメッシュも解き、誤差の目安が小さければ最後に足す
 * 初めのメッシュが作れない・解けないときは、buildMesh と solveStatic の例外をそのまま投げる
 */
export function refineStatic(model: CaeModel, opts: { maxNodes: number; rounds?: number; onRound?: (r: AdaptRound) => void }): AdaptResult {
	const { maxNodes, rounds = 3 } = opts;
	const done: AdaptRound[] = [];
	const solve = (mesh: CaeMesh): AdaptRound => {
		const field = solveStatic(model, mesh);
		return {
			round: done.length,
			mesh,
			field,
			error: estimateError(model, mesh, field),
			nodes: mesh.xy.length / 2,
			peak: field.strength != null
				? { kind: 'strength', value: field.maxStrength ?? 0, node: field.maxStrengthNode ?? 0 }
				: { kind: 'mises', value: field.maxMises, node: field.maxMisesNode },
		};
	};
	const accept = (r: AdaptRound) => {
		done.push(r);
		opts.onRound?.(r);
	};
	// 中心の穴の面を細かくするのに節点を使い切ると、次の回で細かくできないので、半分までにする
	let last = solve(buildMesh(model, { maxNodes, boreNodes: Math.floor(maxNodes / 2) }));
	accept(last);
	/** 穴の面の節点を抑えないメッシュの結果。初めのメッシュと同じになるときと、最後の回より良くならないときは null */
	const solveFullBore = (): AdaptRound | null => {
		if (boreLength(model, last.mesh) === 0) return null;
		try {
			const mesh = buildMesh(model, { maxNodes });
			if (mesh.xy.length === done[0].mesh.xy.length || boreLength(model, mesh) > boreLength(model, last.mesh) * 1.05) return null;
			const r = solve(mesh);
			return r.error.eta < last.error.eta ? { ...r, bore: true } : null;
		} catch (err) {
			if (err instanceof MeshError || err instanceof CaeSolveError) return null;
			throw err;
		}
	};
	const finish = (stop: AdaptStop): AdaptResult => {
		if (stop !== 'target') {
			const r = solveFullBore();
			if (r != null) accept(r);
		}
		return { rounds: done, stop };
	};
	// 節点の数は、最後の回で上限に届くように、同じ倍率で増やす
	const growth = Math.max(1, maxNodes / last.nodes) ** (1 / Math.max(1, rounds));
	const first = last.nodes;
	for (let i = 1; ; i++) {
		// 軸対称の細い中心の穴の粗さは、誤差の目安には出ない
		const coarse = boreTooCoarse(model, last.mesh);
		if (last.error.eta <= ETA_TARGET && !coarse) return finish('target');
		if (i > rounds) return finish('rounds');
		// なめらかな所では誤差は節点の数に反比例するので、足りる数が分かれば、それ以上は増やさない
		const want = Math.min(maxNodes, first * growth ** i, coarse ? Infinity : last.nodes * Math.max(1, last.error.eta / ETA_TARGET) * 1.2);
		let next: AdaptRound;
		try {
			// 出来上がる節点の数は見当より 1 割ほど少ない。多すぎたら buildMesh が緩める
			const size = targetSizes(model, last.mesh, last.error.element, want * 1.1);
			next = solve(buildMesh(model, { maxNodes: Math.floor(Math.min(maxNodes, want * 1.05)), target: { mesh: last.mesh, size } }));
		} catch (err) {
			if (err instanceof MeshError || err instanceof CaeSolveError) return finish('failed');
			throw err;
		}
		const full: AdaptStop = next.nodes >= maxNodes * NODES_USED ? 'maxNodes' : 'stalled';
		const ratio = next.error.eta / last.error.eta;
		if (!(ratio < 1) && !(coarse && next.error.eta <= ETA_TARGET)) return finish(full);
		// 穴の面が前の回より粗くなった結果は使わない
		if (coarse && boreLength(model, next.mesh) > boreLength(model, last.mesh) * 1.05) return finish(full);
		accept(next);
		last = next;
		// 1 割も減らなければ、続けても変わらない
		if (ratio > 0.9 && next.error.eta > ETA_TARGET && i < rounds) return finish(full);
	}
}

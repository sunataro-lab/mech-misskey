/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 橋を架けるゲーム（/mech-bridge。Mech-Misskey で追加。mech.9）の計算。
// 節点はピンの平面トラス（剛性マトリクス法）。道路（床）の部材だけは、両端をピンで支えた単純ばりとして曲げも照査する。
// 車は道路の上を左から右へ動く荷重で、車軸の荷重は、その車軸が乗っている道路の部材の両端の節点に、水平の距離の比で分ける。
// 車の位置ごとに静的に解き（揺れ・衝撃は入れない）、部材ごとに安全率をかけた使用率の最大を取る。
// 単位は kN・m。材料は鋼（降伏点は、道路とケーブルが SS400 の厚さ・径の区分で 245 か 235 N/mm²、鋼管が STK400 の 235 N/mm²。ヤング率 200 GPa）で、断面の値は寸法から数える

/**
 * 鋼: ヤング率 [kN/m²]（道路橋の設計で使う 2.0×10⁵ N/mm²。$[truss]・$[buckling] などの既定と同じ）と単位体積重量 [kN/m³]。
 * 降伏点は部材ごと（BridgeMaterial.fy）
 */
export const BRIDGE_STEEL = { E: 200e6, gamma: 77 } as const;

/** SS400 の降伏点の規格の下限 [kN/m²]: 厚さ・径 16 mm 以下は 245 N/mm²、16 を超え 40 mm 以下は 235 N/mm² */
export const BRIDGE_FY_UP_TO_16 = 245e3;
export const BRIDGE_FY_16_TO_40 = 235e3;
/** 鋼管（一般構造用炭素鋼鋼管 STK400、JIS G 3444）の降伏点の規格の下限 [kN/m²]: 235 N/mm² */
export const BRIDGE_FY_STK400 = 235e3;

/** 安全率（使用率 = 安全率 × 作用 ÷ 強さ が 1 以下なら合格） */
export const BRIDGE_SF = 1.5;

/** 格子の間隔 [m]。節点は格子の上にだけ置ける */
export const BRIDGE_GRID = 1;

/** 道路の勾配の上限（縦 ÷ 横） */
export const BRIDGE_MAX_SLOPE = 0.2;

/** 入力と計算の上限 */
export const BRIDGE_LIMITS = {
	/** 節点（支点を含む） */
	nodes: 40,
	/** 部材 */
	members: 80,
	/** 車の位置の数 */
	positions: 6000,
	/** 剛性行列を分解する回数（ケーブルの外し・戻しで増える） */
	factorizations: 300,
	/** 解き直す回数の合計（分解を使い回す前進・後退の代入。1 回の「走らせる」あたり） */
	solves: 30000,
	/** ケーブルの外し・戻しの繰り返し（1 つの位置あたり、2 × ケーブルの数 + この数まで） */
	cableExtra: 2,
	/** 道路の 1 つの部材を、車軸の位置で何等分して調べるか */
	roadSamples: 16,
	/** 元に戻すの履歴 */
	undo: 100,
} as const;

export type BridgeMaterialKey = 'road' | 'thin' | 'thick' | 'cable';
export const BRIDGE_MATERIAL_KEYS: readonly BridgeMaterialKey[] = ['road', 'thin', 'thick', 'cable'];

export type BridgeMaterial = {
	/** 断面積 [m²] */
	A: number;
	/** 座屈に使う弱い軸の断面二次モーメント [m⁴] */
	I: number;
	/** 道路の曲げに使う強い軸の断面係数 [m³]（道路のほかは 0） */
	Z: number;
	/** 降伏点 [kN/m²]（厚さ・径の区分で決まる） */
	fy: number;
	/** 引っ張りだけを持つ（ケーブル） */
	tensionOnly: boolean;
	/** 部材の長さの上限 [m] */
	maxLen: number;
	/** 1 m あたりの費用 */
	costPerM: number;
};

/** 鋼管（外径 D・厚さ t [mm]）の断面積と断面二次モーメント [m²・m⁴] */
export function pipeSection(D: number, t: number): { A: number; I: number } {
	const d = D - 2 * t;
	return { A: Math.PI * (D ** 2 - d ** 2) / 4 * 1e-6, I: Math.PI * (D ** 4 - d ** 4) / 64 * 1e-12 };
}

/** 角形の箱（高さ h・幅 b・厚さ t [mm]）の断面積、弱い軸の断面二次モーメント、強い軸の断面係数 [m²・m⁴・m³] */
export function boxSection(h: number, b: number, t: number): { A: number; Iweak: number; Zstrong: number } {
	const hi = h - 2 * t;
	const bi = b - 2 * t;
	const A = (h * b - hi * bi) * 1e-6;
	const Istrong = (b * h ** 3 - bi * hi ** 3) / 12;
	const Iweak = (h * b ** 3 - hi * bi ** 3) / 12;
	return { A, Iweak: Iweak * 1e-12, Zstrong: Istrong / (h / 2) * 1e-9 };
}

const ROAD = boxSection(300, 200, 9);
const THIN = pipeSection(101.6, 3.2);
const THICK = pipeSection(165.2, 4.5);
/** ケーブルの断面積 [m²]（1,200 mm²。同じ断面積の丸鋼なら径は約 39 mm なので、降伏点は 16 を超え 40 mm 以下の区分の 235 N/mm²） */
const CABLE_A = 1200e-6;

/** 部材の種類: 道路（角形の箱 300×200×9）、細い鋼管（101.6×3.2）、太い鋼管（165.2×4.5）、ケーブル（引っ張りだけ。断面積 1,200 mm²） */
export const BRIDGE_MATERIALS: Record<BridgeMaterialKey, BridgeMaterial> = {
	road: { A: ROAD.A, I: ROAD.Iweak, Z: ROAD.Zstrong, fy: BRIDGE_FY_UP_TO_16, tensionOnly: false, maxLen: 8, costPerM: 25 },
	thin: { A: THIN.A, I: THIN.I, Z: 0, fy: BRIDGE_FY_STK400, tensionOnly: false, maxLen: 6, costPerM: 10 },
	thick: { A: THICK.A, I: THICK.I, Z: 0, fy: BRIDGE_FY_STK400, tensionOnly: false, maxLen: 8, costPerM: 20 },
	cable: { A: CABLE_A, I: 0, Z: 0, fy: BRIDGE_FY_16_TO_40, tensionOnly: true, maxLen: 16, costPerM: 6 },
};

/** 節点 1 つの費用（支点は数えない） */
export const BRIDGE_NODE_COST = 5;

/** 車: 車軸の位置（先頭の車軸から後ろへの距離 [m]、0 から増える順）と荷重 [kN] */
export type BridgeVehicle = { axles: readonly number[]; loads: readonly number[] };

export type BridgeZone = { x0: number; x1: number; y0: number; y1: number };

export type BridgePuzzle = {
	key: string;
	/** 支点（ピン）。[0] が道路の左の端、[1] が右の端 */
	anchors: readonly (readonly [number, number])[];
	/** 節点を置ける範囲 */
	area: BridgeZone;
	/** 節点も部材も入れない所（川の中の島・船の通り道・上の高さの制限など） */
	zones: readonly BridgeZone[];
	vehicle: BridgeVehicle;
	/** ★ の目安の費用（見本の解の費用。試験で確かめる） */
	par: number;
};

export type BridgeMember = { a: number; b: number; mat: BridgeMaterialKey };

/** 組んだ橋。nodes の初めは、問題の支点と同じ並びで同じ座標 */
export type BridgeDesign = { nodes: [number, number][]; members: BridgeMember[] };

export type BridgeProblem =
	| { kind: 'tooManyNodes' | 'tooManyMembers' | 'anchors' | 'noRoad' }
	| { kind: 'nodeOutside' | 'nodeOffGrid' | 'nodeInZone' | 'duplicateNode'; node: number }
	| { kind: 'badIndex' | 'zeroLength' | 'tooLong' | 'memberInZone' | 'duplicateMember' | 'badMaterial'; member: number }
	| { kind: 'roadBranch' | 'roadBackward' | 'roadSlope' | 'roadBroken'; member: number | null };

const EPS = 1e-9;

/** 線分が長方形の内側（ふちは除く）を通るか。Liang–Barsky の切り取りで、内側に入る長さが 0 より大きいかを見る */
export function segmentCrossesZone(p: readonly [number, number], q: readonly [number, number], z: BridgeZone): boolean {
	const x0 = z.x0 + EPS;
	const x1 = z.x1 - EPS;
	const y0 = z.y0 + EPS;
	const y1 = z.y1 - EPS;
	if (x0 >= x1 || y0 >= y1) return false;
	let t0 = 0;
	let t1 = 1;
	const dx = q[0] - p[0];
	const dy = q[1] - p[1];
	const clip = (den: number, num: number): boolean => {
		// den·t ≤ num を満たす t の範囲に狭める
		if (Math.abs(den) < 1e-15) return num >= 0;
		const t = num / den;
		if (den > 0) t1 = Math.min(t1, t);
		else t0 = Math.max(t0, t);
		return t0 <= t1;
	};
	if (!clip(-dx, p[0] - x0)) return false;
	if (!clip(dx, x1 - p[0])) return false;
	if (!clip(-dy, p[1] - y0)) return false;
	if (!clip(dy, y1 - p[1])) return false;
	return t1 - t0 > 1e-9;
}

function inZone(pt: readonly [number, number], z: BridgeZone): boolean {
	return pt[0] > z.x0 + EPS && pt[0] < z.x1 - EPS && pt[1] > z.y0 + EPS && pt[1] < z.y1 - EPS;
}

export function memberLength(d: BridgeDesign, m: BridgeMember): number {
	const p = d.nodes[m.a];
	const q = d.nodes[m.b];
	return Math.hypot(q[0] - p[0], q[1] - p[1]);
}

/**
 * 組み方を確かめる。問題が無ければ道路の節点の並び（左から右）を返す。
 * 支点が問題と同じか、数の上限、格子、範囲、禁止の所、長さ、重なり、道路が左の端から右の端まで 1 本でつながっているか
 */
export function checkDesign(p: BridgePuzzle, d: BridgeDesign): { ok: true; road: number[] } | { ok: false; problems: BridgeProblem[] } {
	const problems: BridgeProblem[] = [];
	if (d.nodes.length > BRIDGE_LIMITS.nodes) problems.push({ kind: 'tooManyNodes' });
	if (d.members.length > BRIDGE_LIMITS.members) problems.push({ kind: 'tooManyMembers' });
	if (problems.length > 0) return { ok: false, problems };
	const na = p.anchors.length;
	if (d.nodes.length < na || p.anchors.some((a, i) => d.nodes[i][0] !== a[0] || d.nodes[i][1] !== a[1])) {
		return { ok: false, problems: [{ kind: 'anchors' }] };
	}
	const seen = new Map<string, number>();
	d.nodes.forEach((pt, i) => {
		const key = `${pt[0]},${pt[1]}`;
		if (seen.has(key)) problems.push({ kind: 'duplicateNode', node: i });
		seen.set(key, i);
		if (i < na) return;
		if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) || Math.abs(pt[0] / BRIDGE_GRID - Math.round(pt[0] / BRIDGE_GRID)) > 1e-9 || Math.abs(pt[1] / BRIDGE_GRID - Math.round(pt[1] / BRIDGE_GRID)) > 1e-9) {
			problems.push({ kind: 'nodeOffGrid', node: i });
			return;
		}
		if (pt[0] < p.area.x0 || pt[0] > p.area.x1 || pt[1] < p.area.y0 || pt[1] > p.area.y1) problems.push({ kind: 'nodeOutside', node: i });
		else if (p.zones.some(z => inZone(pt, z))) problems.push({ kind: 'nodeInZone', node: i });
	});
	const pairs = new Set<string>();
	d.members.forEach((m, e) => {
		if (!Number.isInteger(m.a) || !Number.isInteger(m.b) || m.a < 0 || m.b < 0 || m.a >= d.nodes.length || m.b >= d.nodes.length || m.a === m.b) {
			problems.push({ kind: 'badIndex', member: e });
			return;
		}
		if (!BRIDGE_MATERIAL_KEYS.includes(m.mat)) {
			problems.push({ kind: 'badMaterial', member: e });
			return;
		}
		const key = m.a < m.b ? `${m.a}-${m.b}` : `${m.b}-${m.a}`;
		if (pairs.has(key)) problems.push({ kind: 'duplicateMember', member: e });
		pairs.add(key);
		const L = memberLength(d, m);
		if (!(L > EPS)) problems.push({ kind: 'zeroLength', member: e });
		else if (L > BRIDGE_MATERIALS[m.mat].maxLen + EPS) problems.push({ kind: 'tooLong', member: e });
		if (p.zones.some(z => segmentCrossesZone(d.nodes[m.a], d.nodes[m.b], z))) problems.push({ kind: 'memberInZone', member: e });
	});
	if (problems.length > 0) return { ok: false, problems };
	// 道路: 左の端（支点 0）から右の端（支点 1）まで、枝分かれせずに x が増える向きに 1 本でつながる
	const roads = d.members.map((m, e) => ({ m, e })).filter(r => r.m.mat === 'road');
	if (roads.length === 0) return { ok: false, problems: [{ kind: 'noRoad' }] };
	const adj = new Map<number, number[]>();
	for (const r of roads) {
		for (const n of [r.m.a, r.m.b]) {
			const list = adj.get(n) ?? [];
			list.push(r.e);
			adj.set(n, list);
			if (list.length > 2) problems.push({ kind: 'roadBranch', member: r.e });
		}
	}
	if (problems.length > 0) return { ok: false, problems };
	const path = [0];
	const used = new Set<number>();
	let cur = 0;
	while (cur !== 1) {
		const next = (adj.get(cur) ?? []).find(e => !used.has(e));
		if (next == null) return { ok: false, problems: [{ kind: 'roadBroken', member: null }] };
		used.add(next);
		const m = d.members[next];
		const other = m.a === cur ? m.b : m.a;
		const dx = d.nodes[other][0] - d.nodes[cur][0];
		const dy = d.nodes[other][1] - d.nodes[cur][1];
		if (dx <= EPS) return { ok: false, problems: [{ kind: 'roadBackward', member: next }] };
		if (Math.abs(dy) > BRIDGE_MAX_SLOPE * dx + EPS) return { ok: false, problems: [{ kind: 'roadSlope', member: next }] };
		path.push(other);
		cur = other;
	}
	const stray = roads.find(r => !used.has(r.e));
	if (stray != null) return { ok: false, problems: [{ kind: 'roadBroken', member: stray.e }] };
	return { ok: true, road: path };
}

/** 費用: 部材の 1 m あたりの費用 × 長さの和と、部材につながった節点（支点を除く）の数 × 節点の費用 */
export function designCost(p: BridgePuzzle, d: BridgeDesign): number {
	let c = 0;
	const used = new Set<number>();
	for (const m of d.members) {
		c += BRIDGE_MATERIALS[m.mat].costPerM * memberLength(d, m);
		used.add(m.a);
		used.add(m.b);
	}
	for (const n of used) if (n >= p.anchors.length) c += BRIDGE_NODE_COST;
	return Math.round(c * 100) / 100;
}

/** 圧縮の強さ [kN]: 両端ピン（K = 1）。細長比が λc = π√(2E/σy) より大きければオイラー、小さければジョンソンの放物線（$[buckling] と同じ） */
export function compressionCapacity(mat: BridgeMaterial, L: number): number {
	const { E } = BRIDGE_STEEL;
	const fy = mat.fy;
	if (mat.tensionOnly) return 0;
	const r = Math.sqrt(mat.I / mat.A);
	const lam = L / r;
	const lc = Math.PI * Math.sqrt(2 * E / fy);
	const sigma = lam >= lc ? Math.PI ** 2 * E / lam ** 2 : fy - fy ** 2 / (4 * Math.PI ** 2 * E) * lam ** 2;
	return sigma * mat.A;
}

export function tensionCapacity(mat: BridgeMaterial): number {
	return mat.fy * mat.A;
}

/**
 * 両端を支えた単純ばり（水平の長さ Lx）の曲げモーメントの最大 [kN·m]。
 * 点の荷重（左の端からの水平の距離 a と大きさ P、下向きが正）と、水平 1 m あたりの一様な荷重 w
 */
export function simpleBeamMaxMoment(Lx: number, points: readonly { a: number; P: number }[], w: number): number {
	const pts = points.filter(q => q.a > 0 && q.a < Lx).sort((u, v) => u.a - v.a);
	let RA = w * Lx / 2;
	for (const q of pts) RA += q.P * (Lx - q.a) / Lx;
	const M = (x: number): number => {
		let m = RA * x - w * x * x / 2;
		for (const q of pts) if (q.a < x) m -= q.P * (x - q.a);
		return m;
	};
	let best = 0;
	const cand = pts.map(q => q.a);
	// 点の荷重の間で、せん断が 0 になる所（一様な荷重があるとき）
	if (w > 0) {
		const bounds = [0, ...cand, Lx];
		let V = RA;
		for (let k = 0; k + 1 < bounds.length; k++) {
			if (k > 0) V -= pts[k - 1].P;
			const x = bounds[k] + (V - w * bounds[k]) / w;
			if (x > bounds[k] && x < bounds[k + 1]) cand.push(x);
		}
	}
	for (const x of cand) best = Math.max(best, Math.abs(M(x)));
	return best;
}

/** 対称の正定値の行列のコレスキー分解。ピボットが小さすぎる自由度で止める */
class Cholesky {
	readonly n: number;
	readonly l: Float64Array;
	constructor(k: Float64Array, n: number) {
		this.n = n;
		const l = new Float64Array(n * n);
		let scale = 0;
		for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(k[i * n + i]));
		const tol = 1e-10 * (scale || 1);
		for (let j = 0; j < n; j++) {
			let s = k[j * n + j];
			for (let p = 0; p < j; p++) s -= l[j * n + p] ** 2;
			if (!(s > tol)) throw new BridgeSingular(j);
			const d = Math.sqrt(s);
			l[j * n + j] = d;
			for (let i = j + 1; i < n; i++) {
				let t = k[i * n + j];
				for (let p = 0; p < j; p++) t -= l[i * n + p] * l[j * n + p];
				l[i * n + j] = t / d;
			}
		}
		this.l = l;
	}

	solve(b: Float64Array): Float64Array {
		const { n, l } = this;
		const y = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			let s = b[i];
			for (let p = 0; p < i; p++) s -= l[i * n + p] * y[p];
			y[i] = s / l[i * n + i];
		}
		const x = new Float64Array(n);
		for (let i = n - 1; i >= 0; i--) {
			let s = y[i];
			for (let p = i + 1; p < n; p++) s -= l[p * n + i] * x[p];
			x[i] = s / l[i * n + i];
		}
		return x;
	}
}

class BridgeSingular extends Error {
	constructor(public dof: number) {
		super('singular');
	}
}

export type BridgeGovern = 'tension' | 'compression' | 'bending' | 'none';

export type BridgeMemberResult = {
	/** 使用率の最大（安全率を含む） */
	use: number;
	govern: BridgeGovern;
	/** 軸力の最大と最小 [kN]（引張が正） */
	nMax: number;
	nMin: number;
	/** 道路の曲げモーメントの最大 [kN·m] */
	mMax: number;
	/** 使用率が最大になった車の先頭の位置 [m]（車なしなら null） */
	at: number | null;
};

export type BridgeFailure =
	| { kind: 'unstable'; node: number | null; at: number | null }
	| { kind: 'undetermined'; at: number | null }
	| { kind: 'tooHeavy' };

export type BridgeResult = {
	/** 合格（どの部材も使用率 ≤ 1 で、崩れない） */
	pass: boolean;
	failure: BridgeFailure | null;
	members: BridgeMemberResult[];
	/** 最も使用率の大きい部材 */
	worst: number | null;
	/** 変位の大きさの最大 [m] とその節点 */
	maxDisp: number;
	cost: number;
	/** 解いた車の位置の数と、分解した回数、解き直した回数の合計 */
	positions: number;
	factorizations: number;
	solves: number;
	/** 使用率が最大になった位置での節点の変位 [m]（絵に使う） */
	disp: [number, number][] | null;
};

type Prepared = {
	d: BridgeDesign;
	road: number[];
	dofOf: Int32Array;
	ndof: number;
	freeNode: number[];
	geo: { c: number; s: number; L: number }[];
};

/** 部材につながっていない節点は計算に入れない。支点のほかの節点に自由度を 2 つずつ振る */
function prepare(p: BridgePuzzle, d: BridgeDesign, road: number[]): Prepared {
	const used = new Set<number>();
	for (const m of d.members) {
		used.add(m.a);
		used.add(m.b);
	}
	const dofOf = new Int32Array(d.nodes.length).fill(-1);
	const freeNode: number[] = [];
	let ndof = 0;
	d.nodes.forEach((_, i) => {
		if (i < p.anchors.length || !used.has(i)) return;
		dofOf[i] = ndof;
		freeNode.push(i);
		ndof += 2;
	});
	const geo = d.members.map(m => {
		const P = d.nodes[m.a];
		const Q = d.nodes[m.b];
		const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
		return { c: (Q[0] - P[0]) / L, s: (Q[1] - P[1]) / L, L };
	});
	return { d, road, dofOf, ndof, freeNode, geo };
}

/** 外したケーブルに残す剛さの割合。外したケーブルだけで支えていた所（つり合いの上では力のかからない X の筋かいなど）で行列が解けなくなるのを避ける */
const SLACK_STIFFNESS = 1e-6;

/** 変位がこれより大きければ崩れたとみなす [m] */
export const BRIDGE_COLLAPSE_DISP = 1;

function assemble(pr: Prepared, active: Uint8Array): Float64Array {
	const n = pr.ndof;
	const k = new Float64Array(n * n);
	pr.d.members.forEach((m, e) => {
		const { c, s, L } = pr.geo[e];
		const ea = BRIDGE_STEEL.E * BRIDGE_MATERIALS[m.mat].A / L * (active[e] === 0 ? SLACK_STIFFNESS : 1);
		const t = [c * c, c * s, s * s];
		const local = [[t[0], t[1]], [t[1], t[2]]];
		const ia = pr.dofOf[m.a];
		const ib = pr.dofOf[m.b];
		const dofs = [ia, ia < 0 ? -1 : ia + 1, ib, ib < 0 ? -1 : ib + 1];
		for (let i = 0; i < 4; i++) {
			if (dofs[i] < 0) continue;
			for (let j = 0; j < 4; j++) {
				if (dofs[j] < 0) continue;
				const sign = (i < 2) === (j < 2) ? 1 : -1;
				k[dofs[i] * n + dofs[j]] += sign * local[i % 2][j % 2] * ea;
			}
		}
	});
	return k;
}

function axialForces(pr: Prepared, u: Float64Array, out: Float64Array, active: Uint8Array | null): void {
	pr.d.members.forEach((m, e) => {
		const { c, s, L } = pr.geo[e];
		const ia = pr.dofOf[m.a];
		const ib = pr.dofOf[m.b];
		const ua = ia < 0 ? 0 : u[ia];
		const va = ia < 0 ? 0 : u[ia + 1];
		const ub = ib < 0 ? 0 : u[ib];
		const vb = ib < 0 ? 0 : u[ib + 1];
		const ext = c * (ub - ua) + s * (vb - va);
		// 外したケーブルは、伸び（ext）を入れて、戻すかどうかに使う（力は 0 とする）
		out[e] = active != null && active[e] === 0 ? ext : BRIDGE_STEEL.E * BRIDGE_MATERIALS[m.mat].A / L * ext;
	});
}

function nodeOfDof(pr: Prepared, dof: number): number | null {
	return pr.freeNode[Math.floor(dof / 2)] ?? null;
}

/** 車の先頭の位置の候補: どれかの車軸が道路の節点の真上に来る位置、道路の部材を車軸ごとに等分した位置（ケーブルがあれば中点も含む） */
function vehiclePositions(pr: Prepared, v: BridgeVehicle): number[] {
	const xs = pr.road.map(n => pr.d.nodes[n][0]);
	const set = new Set<number>();
	const add = (s: number) => set.add(Math.round(s * 1e6) / 1e6);
	const N = BRIDGE_LIMITS.roadSamples;
	for (const o of v.axles) {
		for (let k = 0; k + 1 < xs.length; k++) {
			for (let j = 0; j <= N; j++) add(xs[k] + (xs[k + 1] - xs[k]) * j / N + o);
		}
	}
	const x0 = xs[0];
	const x1 = xs[xs.length - 1];
	// どの車軸も橋の外（両端の真上を含む）にある位置は、車なしと同じなので除く
	return [...set].filter(s => v.axles.some(o => s - o > x0 + EPS && s - o < x1 - EPS)).sort((a, b) => a - b);
}

/** ケーブルを外す（縮む力がこの割合より大きい）・戻す（伸びて生じる力がこの割合より大きい）目安。力の最大に対する割合 */
const CABLE_OFF_TOL = 1e-9;
const CABLE_BACK_TOL = 1e-6;

/**
 * 解く。checkDesign が通った組み方だけを渡す（road はその返り値）。
 * 車なし（自重だけ）と、車の位置ごとに解く。ケーブルは、外したものが伸びていれば 1 本戻し、無ければ縮んだものを 1 本外して、解き直す
 */
export function solveBridge(p: BridgePuzzle, d: BridgeDesign, road: number[]): BridgeResult {
	const pr = prepare(p, d, road);
	const nm = d.members.length;
	const mats = d.members.map(m => BRIDGE_MATERIALS[m.mat]);
	const capT = mats.map(m => tensionCapacity(m));
	const capC = mats.map((m, e) => compressionCapacity(m, pr.geo[e].L));
	const members: BridgeMemberResult[] = d.members.map(() => ({ use: 0, govern: 'none', nMax: 0, nMin: 0, mMax: 0, at: null }));
	const cost = designCost(p, d);
	const base = { members, cost, maxDisp: 0, positions: 0, factorizations: 0, solves: 0, disp: null, worst: null } as const;
	const cables = d.members.map((m, e) => (BRIDGE_MATERIALS[m.mat].tensionOnly ? e : -1)).filter(e => e >= 0);
	// 自重: 部材の重さを両端の節点に半分ずつ（下向き）
	const fDead = new Float64Array(pr.ndof);
	d.members.forEach((m, e) => {
		const W = BRIDGE_STEEL.gamma * mats[e].A * pr.geo[e].L;
		for (const n of [m.a, m.b]) {
			const i = pr.dofOf[n];
			if (i >= 0) fDead[i + 1] -= W / 2;
		}
	});
	// 道路の部材の水平の長さと、水平 1 m あたりの自重
	const roadMembers: { e: number; xa: number; xb: number; na: number; nb: number; w: number }[] = [];
	for (let k = 0; k + 1 < road.length; k++) {
		const na = road[k];
		const nb = road[k + 1];
		const e = d.members.findIndex(m => m.mat === 'road' && ((m.a === na && m.b === nb) || (m.a === nb && m.b === na)));
		const xa = d.nodes[na][0];
		const xb = d.nodes[nb][0];
		roadMembers.push({ e, xa, xb, na, nb, w: BRIDGE_STEEL.gamma * mats[e].A * pr.geo[e].L / (xb - xa) });
	}
	const positions = vehiclePositions(pr, p.vehicle);
	if (positions.length + 1 > BRIDGE_LIMITS.positions) return { ...base, pass: false, failure: { kind: 'tooHeavy' } };
	const cache = new Map<string, Cholesky>();
	let factorizations = 0;
	let solves = 0;
	const factor = (active: Uint8Array): Cholesky | { dof: number } | 'tooHeavy' => {
		const key = cables.map(e => active[e]).join('');
		const hit = cache.get(key);
		if (hit != null) return hit;
		if (++factorizations > BRIDGE_LIMITS.factorizations) return 'tooHeavy';
		try {
			const ch = new Cholesky(assemble(pr, active), pr.ndof);
			cache.set(key, ch);
			return ch;
		} catch (err) {
			if (err instanceof BridgeSingular) return { dof: err.dof };
			throw err;
		}
	};
	const active = new Uint8Array(nm).fill(1);
	// 先にすべての部材で組んだ形が立つか確かめる
	if (pr.ndof > 0) {
		const ch = factor(active);
		if (ch === 'tooHeavy') return { ...base, pass: false, failure: { kind: 'tooHeavy' }, factorizations, solves };
		if (!(ch instanceof Cholesky)) return { ...base, pass: false, failure: { kind: 'unstable', node: nodeOfDof(pr, ch.dof), at: null }, factorizations, solves };
	}
	const N = new Float64Array(nm);
	let maxDisp = 0;
	let worstUse = -1;
	let worstDisp: [number, number][] | null = null;
	const loadCase = (s: number | null): BridgeFailure | 'tooHeavy' | null => {
		const f = Float64Array.from(fDead);
		const axleOn: { rm: number; a: number; P: number }[] = [];
		if (s != null) {
			p.vehicle.axles.forEach((o, k) => {
				const x = s - o;
				const P = p.vehicle.loads[k];
				const rm = roadMembers.findIndex(r => x > r.xa - EPS && x < r.xb + EPS);
				if (rm < 0) return;
				const r = roadMembers[rm];
				const t = (x - r.xa) / (r.xb - r.xa);
				const ia = pr.dofOf[r.na];
				const ib = pr.dofOf[r.nb];
				if (ia >= 0) f[ia + 1] -= P * (1 - t);
				if (ib >= 0) f[ib + 1] -= P * t;
				axleOn.push({ rm, a: x - r.xa, P });
			});
		}
		let u: Float64Array = new Float64Array(pr.ndof);
		const limit = 2 * cables.length + BRIDGE_LIMITS.cableExtra;
		let done = false;
		for (let it = 0; it <= limit; it++) {
			if (pr.ndof > 0) {
				const ch = factor(active);
				if (ch === 'tooHeavy') return 'tooHeavy';
				if (!(ch instanceof Cholesky)) return { kind: 'unstable', node: nodeOfDof(pr, ch.dof), at: s };
				if (++solves > BRIDGE_LIMITS.solves) return 'tooHeavy';
				u = ch.solve(f);
			}
			axialForces(pr, u, N, active);
			if (cables.length === 0) {
				done = true;
				break;
			}
			// 力の目安（いま効いている部材の軸力の最大）。外すしきい値と戻すしきい値は同じ力の基準で、間を大きく空ける
			// （ほぼ 0 の力のケーブルで、外す・戻すが入れ替わり続けないように）
			let nAbs = 0;
			for (let e = 0; e < nm; e++) if (active[e] === 1) nAbs = Math.max(nAbs, Math.abs(N[e]));
			const nRef = Math.max(nAbs, 1);
			// 先に、外したケーブルのうち伸びているもの（張るはず）を 1 本戻す。荷重が動いて X の筋かいの張る側が入れ替わる時に、両方を外さないため。
			// 外したケーブルの N は伸び [m] なので、効いていたときの力 EA/L × 伸び に直して比べる
			let back = -1;
			let backN = 0;
			for (const e of cables) {
				if (active[e] !== 0) continue;
				const nWould = BRIDGE_STEEL.E * BRIDGE_MATERIALS[d.members[e].mat].A / pr.geo[e].L * N[e];
				if (nWould > CABLE_BACK_TOL * nRef && nWould > backN) {
					back = e;
					backN = nWould;
				}
			}
			if (back >= 0) {
				active[back] = 1;
				continue;
			}
			// 縮んでいるケーブルを、いちばん強く押されているものから 1 本外す
			let worst = -1;
			for (const e of cables) {
				if (active[e] === 1 && N[e] < -CABLE_OFF_TOL * nRef && (worst < 0 || N[e] < N[worst])) worst = e;
			}
			if (worst >= 0) {
				active[worst] = 0;
				continue;
			}
			done = true;
			break;
		}
		if (!done) return { kind: 'undetermined', at: s };
		for (const e of cables) if (active[e] === 0) N[e] = 0;
		// 効いたまま残したケーブルの、外す目安より小さい縮み（丸めの誤差）は 0 にそろえる（使用率を ∞ にしないため）
		if (cables.length > 0) {
			let nAbs = 0;
			for (let e = 0; e < nm; e++) if (active[e] === 1) nAbs = Math.max(nAbs, Math.abs(N[e]));
			for (const e of cables) if (active[e] === 1 && N[e] < 0 && N[e] >= -CABLE_OFF_TOL * Math.max(nAbs, 1)) N[e] = 0;
		}
		// 外したケーブルだけで支えていた所に荷重がかかると、変位がとても大きくなる。それを崩れたとみなす
		let far = -1;
		let farD = 0;
		for (let i = 0; i + 1 < pr.ndof; i += 2) {
			const dd = Math.hypot(u[i], u[i + 1]);
			if (dd > farD) {
				farD = dd;
				far = i;
			}
		}
		if (farD > BRIDGE_COLLAPSE_DISP) return { kind: 'unstable', node: nodeOfDof(pr, far), at: s };
		// 道路の曲げ
		const Mroad = new Float64Array(nm);
		for (let k = 0; k < roadMembers.length; k++) {
			const r = roadMembers[k];
			const pts = axleOn.filter(q => q.rm === k).map(q => ({ a: q.a, P: q.P }));
			Mroad[r.e] = simpleBeamMaxMoment(r.xb - r.xa, pts, r.w);
		}
		let caseWorst = 0;
		for (let e = 0; e < nm; e++) {
			const mr = members[e];
			const n = N[e];
			mr.nMax = Math.max(mr.nMax, n);
			mr.nMin = Math.min(mr.nMin, n);
			mr.mMax = Math.max(mr.mMax, Mroad[e]);
			let use: number;
			let govern: BridgeGovern;
			const axialUse = n >= 0 ? n / capT[e] : (capC[e] > 0 ? -n / capC[e] : (n < -EPS ? Infinity : 0));
			if (mats[e].Z > 0) {
				use = BRIDGE_SF * (axialUse + Mroad[e] / (mats[e].fy * mats[e].Z));
				govern = 'bending';
			} else {
				use = BRIDGE_SF * axialUse;
				govern = n >= 0 ? 'tension' : 'compression';
			}
			if (n === 0 && Mroad[e] === 0) govern = 'none';
			if (use > mr.use) {
				mr.use = use;
				mr.govern = govern;
				mr.at = s;
			}
			caseWorst = Math.max(caseWorst, use);
		}
		for (let i = 0; i + 1 < pr.ndof; i += 2) maxDisp = Math.max(maxDisp, Math.hypot(u[i], u[i + 1]));
		if (caseWorst > worstUse) {
			worstUse = caseWorst;
			worstDisp = d.nodes.map((_, n) => {
				const i = pr.dofOf[n];
				return i < 0 ? [0, 0] : [u[i], u[i + 1]];
			});
		}
		return null;
	};
	const cases: (number | null)[] = [null, ...positions];
	for (const s of cases) {
		const r = loadCase(s);
		if (r === 'tooHeavy') return { ...base, pass: false, failure: { kind: 'tooHeavy' }, positions: cases.length, factorizations, solves };
		if (r != null) return { ...base, pass: false, failure: r, maxDisp, positions: cases.length, factorizations, solves, disp: worstDisp, worst: null };
	}
	let worst: number | null = null;
	members.forEach((m, e) => {
		if (worst == null || m.use > members[worst].use) worst = e;
	});
	const pass = members.every(m => m.use <= 1);
	return { members, cost, maxDisp, positions: cases.length, factorizations, solves, disp: worstDisp, worst, pass, failure: null };
}

/** 使用率の表示（小数 2 桁）。1 を超えたら切り上げて、不合格の 1.004 が合格の 1.00 と同じに見えないようにする */
export function formatUse(u: number): string {
	// 1.1 × 100 = 110.00000000000001 のような丸めの誤差では切り上げない
	return (u > 1 ? Math.max(101, Math.ceil(u * 100 - 1e-9)) / 100 : u).toFixed(2);
}

/** 組み方を確かめてから解く。確かめが通らなければ problems を返す */
export function runBridge(p: BridgePuzzle, d: BridgeDesign): { ok: true; result: BridgeResult } | { ok: false; problems: BridgeProblem[] } {
	const c = checkDesign(p, d);
	if (!c.ok) return c;
	return { ok: true, result: solveBridge(p, d, c.road) };
}

/** 端末に残す作りかけの形（version 1）。知らない形・大きすぎるものは読まない */
export const BRIDGE_SAVE_VERSION = 1;
const SAVE_MAX_BYTES = 16 * 1024;

export function bridgeToSave(d: BridgeDesign): string {
	return JSON.stringify({ version: BRIDGE_SAVE_VERSION, nodes: d.nodes, members: d.members.map(m => [m.a, m.b, m.mat]) });
}

export function bridgeFromSave(p: BridgePuzzle, text: string | null): BridgeDesign | null {
	if (text == null || text.length > SAVE_MAX_BYTES) return null;
	let v: unknown;
	try {
		v = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	if (o.version !== BRIDGE_SAVE_VERSION || !Array.isArray(o.nodes) || !Array.isArray(o.members)) return null;
	if (o.nodes.length > BRIDGE_LIMITS.nodes || o.members.length > BRIDGE_LIMITS.members) return null;
	const nodes: [number, number][] = [];
	for (const n of o.nodes) {
		if (!Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'number' || typeof n[1] !== 'number' || !Number.isFinite(n[0]) || !Number.isFinite(n[1])) return null;
		nodes.push([n[0], n[1]]);
	}
	const members: BridgeMember[] = [];
	for (const m of o.members) {
		if (!Array.isArray(m) || m.length !== 3 || !Number.isInteger(m[0]) || !Number.isInteger(m[1]) || !BRIDGE_MATERIAL_KEYS.includes(m[2])) return null;
		if (m[0] < 0 || m[1] < 0 || m[0] >= nodes.length || m[1] >= nodes.length) return null;
		members.push({ a: m[0], b: m[1], mat: m[2] });
	}
	if (nodes.length < p.anchors.length || p.anchors.some((a, i) => nodes[i][0] !== a[0] || nodes[i][1] !== a[1])) return null;
	return { nodes, members };
}

/** 問題の初めの形（支点だけ） */
export function emptyDesign(p: BridgePuzzle): BridgeDesign {
	return { nodes: p.anchors.map(a => [a[0], a[1]] as [number, number]), members: [] };
}

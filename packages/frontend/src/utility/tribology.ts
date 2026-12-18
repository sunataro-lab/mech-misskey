/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// トライボロジーの芯（Mech-Misskey で追加。mech.10）: ヘルツの接触、ストライベック曲線（定性）、すべり軸受の短軸受の近似。
// 単位: 半径・直径・幅・すき間は mm、ヤング率は GPa、力は N、円筒の単位長さあたりの荷重は N/mm、回転数は rpm、
// 粘度は mPa·s、圧力・応力は MPa。軸受特性数 hersey は η[Pa·s]·N[rps]/P[Pa]（無次元）
//
// 式の出典:
// - ヘルツの接触と、軸の上の応力の分布: K. L. Johnson, "Contact Mechanics", Cambridge University Press, 1985
//   （ISBN 978-0-521-34796-9、doi:10.1017/CBO9781139171731）の球（3 章）と円筒（4 章）の式。章と式の番号は原典で確かめていない
// - 短軸受の近似: F. W. Ocvirk, "Short-Bearing Approximation for Full Journal Bearings", NACA TN 2808, 1952。
//   負の圧力は 0 とし（0 < θ < π だけで荷重を持つ）、摩擦は 2π の油膜のせん断だけで数える（報告に書かれた前提）。
//   閉じた形の荷重の式は報告の PDF の読み取りが崩れていて照合できなかったので、同じ前提の圧力の式を積分した値と試験で比べている
// - ストライベック曲線は経験の形の定性の図。μ の値と最小の点の軸受特性数は書く人が決める
// - ISO の粘度グレード（ISO 3448）の 40 ℃ の動粘度の中心の値

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

type Range = readonly [number, number];

/** 引数を表の範囲で読む（両端を含む）。知らない名前・重なり・範囲の外は null */
function readRanged<K extends string>(kv: Map<string, string>, ranges: Record<K, Range>, words: readonly string[] = []): Partial<Record<K, number>> | null {
	const out: Partial<Record<K, number>> = {};
	for (const [key, raw] of kv) {
		if (words.includes(key)) continue;
		if (!Object.hasOwn(ranges, key)) return null;
		const v = finiteNumber(raw);
		if (v == null) return null;
		const [lo, hi] = ranges[key as K];
		if (v < lo || v > hi) return null;
		out[key as K] = v;
	}
	return out;
}

// ---- ヘルツの接触 ----

/** 引数の範囲（両端を含む） */
export const HERTZ_RANGES = {
	/** 物体 1 の半径 [mm]（凸） */
	R1: [1e-3, 1e5],
	/** 物体 2 の半径 [mm]（負なら凹。平面は R2=flat か、書かない） */
	R2: [-1e5, 1e5],
	/** 球の押しつける力 [N] */
	F: [1e-6, 1e7],
	/** 円筒の単位長さあたりの荷重 [N/mm] */
	q: [1e-6, 1e6],
	/** ヤング率 [GPa] */
	E1: [0.01, 1500],
	E2: [0.01, 1500],
	/** ポアソン比 */
	nu1: [0, 0.5],
	nu2: [0, 0.5],
} as const satisfies Record<string, Range>;

/** 半径・剛性の比の上限 */
const HERTZ_MAX_RATIO = 1e6;

export type HertzShape = 'sphere' | 'cylinder';

export type HertzInput = {
	shape: HertzShape;
	R1: number;
	/** null は平面 */
	R2: number | null;
	/** 球は F [N]、円筒は q [N/mm] */
	load: number;
	E1: number;
	nu1: number;
	E2: number;
	nu2: number;
};

export function parseHertz(src: string): HertzInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 1) return null;
	const shape = p.rest[0] ?? 'sphere';
	if (shape !== 'sphere' && shape !== 'cylinder') return null;
	const flat = p.kv.get('R2') === 'flat';
	const v = readRanged(p.kv, HERTZ_RANGES, flat ? ['R2'] : []);
	if (v == null || v.R1 == null) return null;
	// 球は F、円筒は q（同時に書けない）
	if (shape === 'sphere' ? (v.F == null || v.q != null) : (v.q == null || v.F != null)) return null;
	const R2 = flat ? null : v.R2 ?? null;
	if (R2 != null && Math.abs(R2) < HERTZ_RANGES.R1[0]) return null;
	const input: HertzInput = {
		shape,
		R1: v.R1,
		R2,
		load: shape === 'sphere' ? v.F! : v.q!,
		E1: v.E1 ?? 200,
		nu1: v.nu1 ?? 0.3,
		E2: v.E2 ?? 200,
		nu2: v.nu2 ?? 0.3,
	};
	const k = curvatureSum(input);
	// 凹の半径が凸より小さいか同じ（中に入らない・面で接する）ものは読まない
	if (!(k > 0)) return null;
	if (R2 != null) {
		const ratio = input.R1 / Math.abs(R2);
		if (ratio > HERTZ_MAX_RATIO || 1 / ratio > HERTZ_MAX_RATIO) return null;
	}
	// 凹で半径がほとんど同じ（等価の半径がとても大きい）もの
	if (1 / k > HERTZ_MAX_RATIO * input.R1) return null;
	if (input.E1 / input.E2 > HERTZ_MAX_RATIO || input.E2 / input.E1 > HERTZ_MAX_RATIO) return null;
	return input;
}

function curvatureSum(h: Pick<HertzInput, 'R1' | 'R2'>): number {
	return 1 / h.R1 + (h.R2 == null ? 0 : 1 / h.R2);
}

/** 等価のヤング率 E* [MPa]: 1/E* = (1 − ν1²)/E1 + (1 − ν2²)/E2 */
export function effectiveModulus(h: Pick<HertzInput, 'E1' | 'nu1' | 'E2' | 'nu2'>): number {
	return 1000 / ((1 - h.nu1 ** 2) / h.E1 + (1 - h.nu2 ** 2) / h.E2);
}

export type HertzResult = {
	/** 等価の半径 [mm] */
	R: number;
	/** 等価のヤング率 [MPa] */
	Estar: number;
	/** 接触の半径（球）・半幅（円筒） [mm] */
	a: number;
	/** 最大の圧力 [MPa] */
	p0: number;
	/** 平均の圧力 [MPa] */
	pm: number;
	/** 近寄り量 [mm]（球だけ） */
	delta: number | null;
	/** 軸の上の最大せん断応力 [MPa] とその深さ [mm] */
	tauMax: number;
	zTau: number;
	/** a が小さいほうの半径の 0.1 倍を超える（a ≪ R の仮定が崩れる） */
	large: boolean;
};

/** 軸の上（中心の真下）の深さ z [mm] の主応力 [MPa]（物体 1 の ν で）と最大せん断応力 */
export function hertzStressAt(shape: HertzShape, a: number, p0: number, nu: number, z: number): { sz: number; sr: number; tau: number } {
	const zeta = z / a;
	if (shape === 'sphere') {
		const sz = -p0 / (1 + zeta * zeta);
		const tail = zeta === 0 ? 0 : zeta * Math.atan(1 / zeta);
		const sr = p0 * (-(1 + nu) * (1 - tail) + 0.5 / (1 + zeta * zeta));
		return { sz, sr, tau: Math.abs(sr - sz) / 2 };
	}
	const root = Math.sqrt(1 + zeta * zeta);
	const sz = -p0 / root;
	const sx = -p0 * ((1 + 2 * zeta * zeta) / root - 2 * zeta);
	// 平面ひずみの奥行きの向き
	const sy = nu * (sx + sz);
	const tau = Math.max(Math.abs(sx - sz), Math.abs(sy - sz), Math.abs(sx - sy)) / 2;
	return { sz, sr: sx, tau };
}

export function solveHertz(h: HertzInput, load = h.load): HertzResult {
	const R = 1 / curvatureSum(h);
	const Estar = effectiveModulus(h);
	let a: number; let p0: number; let pm: number; let delta: number | null;
	if (h.shape === 'sphere') {
		a = Math.cbrt(3 * load * R / (4 * Estar));
		p0 = 3 * load / (2 * Math.PI * a * a);
		pm = load / (Math.PI * a * a);
		delta = a * a / R;
	} else {
		a = Math.sqrt(4 * load * R / (Math.PI * Estar));
		p0 = 2 * load / (Math.PI * a);
		pm = load / (2 * a);
		delta = null;
	}
	// 最大せん断応力の深さ: 0〜3a を粗く見てから、まわりを黄金分割で詰める
	const f = (z: number) => hertzStressAt(h.shape, a, p0, h.nu1, z).tau;
	let best = 0;
	for (let i = 1; i <= 60; i++) if (f(3 * a * i / 60) > f(3 * a * best / 60)) best = i;
	let lo = 3 * a * Math.max(0, best - 1) / 60;
	let hi = 3 * a * Math.min(60, best + 1) / 60;
	const g = (Math.sqrt(5) - 1) / 2;
	for (let i = 0; i < 60; i++) {
		const m1 = hi - g * (hi - lo);
		const m2 = lo + g * (hi - lo);
		if (f(m1) < f(m2)) lo = m1; else hi = m2;
	}
	const zTau = (lo + hi) / 2;
	const rMin = Math.min(h.R1, h.R2 == null ? Infinity : Math.abs(h.R2));
	return { R, Estar, a, p0, pm, delta, tauMax: f(zTau), zTau, large: a > 0.1 * rMin };
}

/** 深さ 0〜3a の応力の分布（図用。z は mm、応力は MPa） */
export function hertzProfile(h: HertzInput, r: HertzResult, n = 60): { sz: [number, number][]; sr: [number, number][]; tau: [number, number][] } {
	const out = { sz: [] as [number, number][], sr: [] as [number, number][], tau: [] as [number, number][] };
	for (let i = 0; i <= n; i++) {
		const z = 3 * r.a * i / n;
		const s = hertzStressAt(h.shape, r.a, r.p0, h.nu1, z);
		out.sz.push([z, s.sz]);
		out.sr.push([z, s.sr]);
		out.tau.push([z, s.tau]);
	}
	return out;
}

// ---- ストライベック曲線（定性） ----

export const STRIBECK_RANGES = {
	/** 境界潤滑の摩擦係数 */
	mub: [0.001, 1],
	/** 最小の摩擦係数 */
	mumin: [1e-5, 0.5],
	/** 摩擦係数が最小になる軸受特性数 */
	hmin: [1e-12, 1e-2],
	/** 今の点の軸受特性数 η·N/P（無次元） */
	hersey: [1e-14, 1],
	/** 粘度 [mPa·s] */
	eta: [0.01, 1e5],
	/** 回転数 [rpm] */
	n: [0.01, 1e6],
	/** 面圧（投影面積あたり） [MPa] */
	P: [1e-6, 1e4],
} as const satisfies Record<string, Range>;

/** 今の点を置ける範囲（最小の点の何桁下〜何桁上か）。図の横軸もこの中に収める */
export const STRIBECK_POINT_DECADES = [8, 4] as const;

/** 境界から混合への変わり目を、最小の点の何桁下に置くか */
const STRIBECK_MIXED_DECADES = 1.5;
/** 境界潤滑の帯の上の端（最小の点の何桁下か） */
export const STRIBECK_BOUNDARY_DECADES = 2.5;

export type StribeckInput = {
	mub: number;
	mumin: number;
	hmin: number;
	/** 今の点の軸受特性数（書かなければ null） */
	hersey: number | null;
};

export function parseStribeck(src: string): StribeckInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const v = readRanged(p.kv, STRIBECK_RANGES);
	if (v == null) return null;
	const mub = v.mub ?? 0.12;
	const mumin = v.mumin ?? 0.005;
	if (!(mumin < mub)) return null;
	const given = [v.eta, v.n, v.P].filter(x => x != null).length;
	let hersey: number | null = v.hersey ?? null;
	if (given > 0) {
		// η・N・P は 3 つそろえて書く。hersey と一緒には書けない
		if (given !== 3 || hersey != null) return null;
		hersey = (v.eta! / 1000) * (v.n! / 60) / (v.P! * 1e6);
		if (hersey < STRIBECK_RANGES.hersey[0] || hersey > STRIBECK_RANGES.hersey[1]) return null;
	}
	const hmin = v.hmin ?? 1e-7;
	// 図に描けない遠さの点は読まない（流体潤滑の比例の式をどこまでも延ばさないため）
	if (hersey != null) {
		const x = Math.log10(hersey / hmin);
		if (x < -STRIBECK_POINT_DECADES[0] - 1e-9 || x > STRIBECK_POINT_DECADES[1] + 1e-9) return null;
	}
	return { mub, mumin, hmin, hersey };
}

/**
 * 経験の形の摩擦係数: μ = μmin + (μb − μmin)/(1 + 10^{2.5(x + 1.5)}) + μmin·max(0, H/Hmin − 1)、x = log10(H/Hmin)。
 * 境界では μb に、Hmin でほぼ μmin になり、流体潤滑の域では H に比例して上がる（ペトロフの式の形）
 */
export function stribeckMu(s: StribeckInput, H: number): number {
	const x = Math.log10(H / s.hmin);
	return s.mumin + (s.mub - s.mumin) / (1 + 10 ** (2.5 * (x + STRIBECK_MIXED_DECADES))) + s.mumin * Math.max(0, H / s.hmin - 1);
}

export type LubricationRegime = 'boundary' | 'mixed' | 'hydrodynamic';

export function stribeckRegime(s: StribeckInput, H: number): LubricationRegime {
	const x = Math.log10(H / s.hmin);
	if (x < -STRIBECK_BOUNDARY_DECADES) return 'boundary';
	if (x < 0) return 'mixed';
	return 'hydrodynamic';
}

/**
 * 横軸（log10 H）の範囲: 最小の点の 4 桁下から、流体潤滑の域で μ が μb に戻るあたり（log10(μb/μmin) 桁上。0.5〜2 桁）まで。
 * 今の点があれば、それを含むよう広げる（最小の点の 8 桁下〜4 桁上まで）
 */
export function stribeckRange(s: StribeckInput): [number, number] {
	const c = Math.log10(s.hmin);
	let lo = c - 4;
	let hi = c + Math.max(0.5, Math.min(2, Math.log10(s.mub / s.mumin)));
	if (s.hersey != null) {
		const x = Math.log10(s.hersey);
		lo = Math.max(Math.min(lo, Math.floor(x - 0.5)), c - STRIBECK_POINT_DECADES[0]);
		hi = Math.min(Math.max(hi, Math.ceil(x + 0.5)), c + STRIBECK_POINT_DECADES[1]);
	}
	return [lo, hi];
}

// ---- すべり軸受（短軸受の近似） ----

/** ISO 3448 の粘度グレードと、40 ℃ の動粘度の中心の値 [mm²/s] */
export const ISO_VG: Readonly<Record<number, number>> = {
	2: 2.2, 3: 3.2, 5: 4.6, 7: 6.8, 10: 10, 15: 15, 22: 22, 32: 32, 46: 46, 68: 68,
	100: 100, 150: 150, 220: 220, 320: 320, 460: 460, 680: 680, 1000: 1000, 1500: 1500,
};

export const JBEARING_RANGES = {
	/** 軸の直径 [mm] */
	D: [1, 5000],
	/** 軸受の幅 [mm] */
	L: [0.1, 5000],
	/** 半径すき間 [mm] */
	c: [1e-4, 10],
	/** 荷重 [N] */
	W: [1e-3, 1e8],
	/** 回転数 [rpm] */
	n: [1, 1e6],
	/** 粘度 [mPa·s] */
	eta: [0.01, 1e5],
	/** ISO の粘度グレード（表の値だけ） */
	vg: [2, 1500],
	/** 油の密度 [kg/m³]（vg のときだけ） */
	rho: [500, 2000],
} as const satisfies Record<string, Range>;

/** 偏心率がこれを超えたら近似の外（数値を出さない） */
export const JBEARING_MAX_EPS = 0.95;

export type JbearingInput = {
	D: number;
	L: number;
	c: number;
	W: number;
	n: number;
	/** 粘度 [Pa·s] */
	eta: number;
	/** vg で書いたときのグレード */
	vg: number | null;
};

export function parseJbearing(src: string): JbearingInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const v = readRanged(p.kv, JBEARING_RANGES);
	if (v == null) return null;
	const { D, L, c, W, n } = v;
	if (D == null || L == null || c == null || W == null || n == null) return null;
	// 粘度は eta か vg のどちらか 1 つ。rho は vg のときだけ
	if ((v.eta == null) === (v.vg == null)) return null;
	if (v.rho != null && v.vg == null) return null;
	if (v.vg != null && !Object.hasOwn(ISO_VG, v.vg)) return null;
	// L/D が 1 を超えるもの、すき間が半径の 5% を超えるもの（薄い油膜でない）は読まない
	if (L / D > 1) return null;
	if (c > 0.05 * D / 2) return null;
	const eta = v.vg != null ? ISO_VG[v.vg] * 1e-6 * (v.rho ?? 870) : v.eta! / 1000;
	return { D, L, c, W, n, eta, vg: v.vg ?? null };
}

/** 短軸受の無次元の荷重 W·c²/(η·U·L³) = ε·√(16ε² + π²(1 − ε²)) / (4(1 − ε²)²) */
export function shortBearingLoad(eps: number): number {
	const e2 = eps * eps;
	return eps * Math.sqrt(16 * e2 + Math.PI * Math.PI * (1 - e2)) / (4 * (1 - e2) ** 2);
}

export type JbearingResult = {
	/** 偏心率 */
	eps: number;
	/** 近似の外（ε > 0.95）。このときほかの値は出さない */
	outside: boolean;
	/** 最小の油膜の厚さ [mm] */
	hmin: number;
	/** 偏心角 [度] */
	phi: number;
	/** 面圧 W/(L·D) [MPa] */
	pBar: number;
	/** ゾンマーフェルト数 (η·N/P)(R/c)²（N は rps） */
	S: number;
	/** 最大の油膜の圧力 [MPa] とその角度 [度]（最も厚い所から回る向き） */
	pMax: number;
	thetaMax: number;
	/** 摩擦係数と摩擦の損失 [W]（2π の油膜のせん断） */
	mu: number;
	power: number;
	/** L/D が 0.5 を超える（短軸受の近似が粗くなる） */
	wide: boolean;
};

export function solveJbearing(b: JbearingInput, W = b.W): JbearingResult {
	const R = b.D / 2000; const L = b.L / 1000; const c = b.c / 1000;
	const U = 2 * Math.PI * b.n / 60 * R;
	const target = W * c * c / (b.eta * U * L ** 3);
	let lo = 0; let hi = 1 - 1e-9;
	for (let i = 0; i < 200; i++) {
		const m = (lo + hi) / 2;
		if (shortBearingLoad(m) < target) lo = m; else hi = m;
	}
	const eps = (lo + hi) / 2;
	const pBar = W / (L * 2 * R) / 1e6;
	const S = b.eta * (b.n / 60) / (pBar * 1e6) * (R / c) ** 2;
	const wide = b.L / b.D > 0.5;
	if (eps > JBEARING_MAX_EPS) {
		return { eps, outside: true, hmin: NaN, phi: NaN, pBar, S, pMax: NaN, thetaMax: NaN, mu: NaN, power: NaN, wide };
	}
	const phi = Math.atan2(Math.PI * Math.sqrt(1 - eps * eps), 4 * eps) * 180 / Math.PI;
	const cosM = eps === 0 ? 0 : (1 - Math.sqrt(1 + 24 * eps * eps)) / (4 * eps);
	const thetaM = Math.acos(cosM);
	const pMax = jbearingPressure(b, eps, thetaM, 0, U);
	const F = 2 * Math.PI * b.eta * U * R * L / (c * Math.sqrt(1 - eps * eps));
	return { eps, outside: false, hmin: b.c * (1 - eps), phi, pBar, S, pMax, thetaMax: thetaM * 180 / Math.PI, mu: F / W, power: F * U, wide };
}

/** 油膜の圧力 [MPa]（θ は最も厚い所から回る向き [rad]、z は幅の真ん中からの距離 [m]）。負の圧力は 0 */
export function jbearingPressure(b: JbearingInput, eps: number, theta: number, z: number, U = 2 * Math.PI * b.n / 60 * b.D / 2000): number {
	const R = b.D / 2000; const L = b.L / 1000; const c = b.c / 1000;
	const s = Math.sin(theta);
	if (s <= 0) return 0;
	const p = 3 * b.eta * U / (R * c * c) * (L * L / 4 - z * z) * eps * s / (1 + eps * Math.cos(theta)) ** 3;
	return Math.max(0, p) / 1e6;
}

/** 図用: 周の向き（幅の真ん中、θ は度）と幅の向き（最大の圧力の角度、z は mm）の圧力 [MPa] */
export function jbearingProfiles(b: JbearingInput, r: JbearingResult, n = 72): { around: [number, number][]; across: [number, number][] } {
	const around: [number, number][] = [];
	for (let i = 0; i <= n; i++) {
		const deg = 360 * i / n;
		around.push([deg, jbearingPressure(b, r.eps, deg * Math.PI / 180, 0)]);
	}
	const across: [number, number][] = [];
	for (let i = 0; i <= 40; i++) {
		const zmm = -b.L / 2 + b.L * i / 40;
		across.push([zmm, jbearingPressure(b, r.eps, r.thetaMax * Math.PI / 180, zmm / 1000)]);
	}
	return { around, across };
}

/** スライダーの範囲（書いた値の 1/10〜10 倍） */
export function loadKnob(value: number): { min: number; max: number; step: number } {
	const min = value / 10; const max = value * 10;
	return { min, max, step: Number(((max - min) / 200).toPrecision(2)) };
}

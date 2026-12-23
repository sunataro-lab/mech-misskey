/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 破壊力学と疲労の芯（Mech-Misskey で追加。mech.8）: 応力拡大係数 K（中央き裂・端のき裂・半楕円の表面き裂）、
// Paris 則のき裂の進展、修正グッドマン線図（ゾーダーバーグ・ガーバー・降伏の線）と S-N 曲線、マイナー則。
// 単位: き裂の長さ a・c、板の幅 W・厚さ t は mm。応力は MPa。K と破壊靭性 KIc は MPa√m（K = Y·σ·√(π·a/1000)）。
// Paris 則の C は、da/dN を m/cycle、ΔK を MPa√m としたときの値。
//
// 式の出典:
// - 中央き裂の有限幅の補正 Y = √sec(πa/W)（a は半長、W は全幅）: C. E. Feddersen の割線の式。2a/W ≤ 0.7 で使う
//   （範囲の値は教科書の記述によるもので、原典では確かめていない）
// - 端のき裂の補正 1.12 − 0.231α + 10.55α² − 21.72α³ + 30.39α⁴（α = a/W ≤ 0.6）: Tada・Paris・Irwin の便覧に載る式
//   （元は Brown・Srawley ら）。便覧のページは確かめていない
// - 半楕円の表面き裂: J. C. Newman, Jr., I. S. Raju, "Stress-Intensity Factor Equations for Cracks in Three-Dimensional
//   Finite Bodies", NASA TM-83200, 1981（https://ntrs.nasa.gov/citations/19810023035）。広く写されている形で書いた。
//   原典の PDF は読み取りが崩れていて、M1 と幅の補正 f_w の引数は 1 つずつは突き合わせられていない
// - Paris 則: P. Paris, F. Erdogan, "A Critical Analysis of Crack Propagation Laws", J. Basic Eng., 85(4), 528–533, 1963
// - 修正グッドマン・ガーバー・ゾーダーバーグ・降伏の線（ランガー）と、平均応力が圧縮のときの扱い: Shigley の機械設計の
//   教科書の形（版・式の番号は確かめていない）
// - マイナー則: M. A. Miner, "Cumulative Damage in Fatigue", J. Appl. Mech., 12, A159–A164, 1945
// - Basquin の式は応力の振幅 = Sf·(2N)^b の 2N の形（反転の回数 2N で書く）

import { finiteNumber } from '@/utility/mech-expr.js';
import { readNumbers, readTuples, splitArgs } from '@/utility/mech-args.js';

// ---- 応力拡大係数 ----

export type CrackShape = 'center' | 'edge' | 'surface';

export type SifInput = {
	shape: CrackShape;
	/** き裂の長さ [mm]。中央き裂は半長、表面き裂は深さ */
	a: number;
	/** 板の全幅 [mm] */
	W: number;
	/** 板の厚さ [mm]（表面き裂だけ） */
	t: number;
	/** 表面き裂の表面での半長 [mm]（表面き裂だけ） */
	c: number;
	/** 遠くの引張り応力 [MPa] */
	sigma: number;
	/** 破壊靭性 [MPa√m]。0 なら比べない */
	KIc: number;
};

export type SifPoint = {
	/** 補正係数（K = Y·σ·√(πa)） */
	Y: number;
	/** K [MPa√m]。表面き裂は最深点と表面の点の大きい方 */
	K: number;
	/** 表面き裂の最深点（φ = 90°）と表面の点（φ = 0°）の K */
	Kdeep?: number;
	Ksurf?: number;
};

/** 形ごとの、式が使える a の上限 [mm]（表面き裂は a/c を保ったまま伸ばす） */
export function sifMaxA(s: Pick<SifInput, 'shape' | 'a' | 'W' | 't' | 'c'>): number {
	switch (s.shape) {
		case 'center': return 0.35 * s.W;
		case 'edge': return 0.6 * s.W;
		case 'surface': {
			const ratio = s.a / s.c;
			// a/t ≤ 0.8 と 2c/W ≤ 0.5
			return Math.min(0.8 * s.t, 0.25 * s.W * ratio);
		}
	}
}

/**
 * つまみの範囲。下限は上限の 1/100 か書いた値の小さいほう、上限は上限か書いた値の大きいほう。
 * 書いた値がそのまま範囲に入るので、つまみの下限で値が丸められない
 */
export function knobRange(value: number, max: number): { min: number; max: number } {
	return { min: Math.min(max / 100, value), max: Math.max(max, value) };
}

/** Newman–Raju の半楕円の表面き裂（a/c ≤ 1、引張り）の補正 F（K = σ√(πa/Q)·F） */
function newmanRaju(a: number, c: number, t: number, W: number, phi: number): number {
	const ac = a / c;
	const at = a / t;
	const M1 = 1.13 - 0.09 * ac;
	const M2 = -0.54 + 0.89 / (0.2 + ac);
	const M3 = 0.5 - 1 / (0.65 + ac) + 14 * (1 - ac) ** 24;
	const g = 1 + (0.1 + 0.35 * at * at) * (1 - Math.sin(phi)) ** 2;
	const fphi = (ac * ac * Math.cos(phi) ** 2 + Math.sin(phi) ** 2) ** 0.25;
	// 幅の補正: W は全幅（2b）。sec(πc/(2b)·√(a/t)) = sec(πc/W·√(a/t))
	const fw = Math.sqrt(1 / Math.cos(Math.PI * c / W * Math.sqrt(at)));
	return (M1 + M2 * at * at + M3 * at ** 4) * g * fphi * fw;
}

/** 形状係数 Q = 1 + 1.464 (a/c)^1.65（a/c ≤ 1） */
export function shapeQ(ac: number): number {
	return 1 + 1.464 * ac ** 1.65;
}

/** a [mm] での K。式の範囲の外なら null */
export function sifAt(s: SifInput, a: number): SifPoint | null {
	if (!(a > 0)) return null;
	const sqrtPiA = Math.sqrt(Math.PI * a / 1000);
	switch (s.shape) {
		case 'center': {
			if (2 * a / s.W > 0.7 + 1e-12) return null;
			const Y = Math.sqrt(1 / Math.cos(Math.PI * a / s.W));
			return { Y, K: Y * s.sigma * sqrtPiA };
		}
		case 'edge': {
			const x = a / s.W;
			if (x > 0.6 + 1e-12) return null;
			const Y = 1.12 - 0.231 * x + 10.55 * x ** 2 - 21.72 * x ** 3 + 30.39 * x ** 4;
			return { Y, K: Y * s.sigma * sqrtPiA };
		}
		case 'surface': {
			// a/c は書いた値のまま、c を a に合わせて伸ばす
			const ratio = s.a / s.c;
			const c = a / ratio;
			if (a / s.t > 0.8 + 1e-12 || 2 * c / s.W > 0.5 + 1e-12) return null;
			const q = Math.sqrt(shapeQ(ratio));
			const Fd = newmanRaju(a, c, s.t, s.W, Math.PI / 2);
			const Fs = newmanRaju(a, c, s.t, s.W, 0);
			const Kdeep = s.sigma * sqrtPiA / q * Fd;
			const Ksurf = s.sigma * sqrtPiA / q * Fs;
			const K = Math.max(Kdeep, Ksurf);
			return { Y: K / (s.sigma * sqrtPiA), K, Kdeep, Ksurf };
		}
	}
}

/** K が KIc に届く a [mm]。式の範囲の中で届かなければ null（K は a に対して増える前提で、刻んでから二分法） */
export function criticalA(s: SifInput, Kc: number, aMax: number): number | null {
	if (!(Kc > 0)) return null;
	const n = 200;
	let lo = aMax / 1e4;
	const k0 = sifAt(s, lo);
	if (k0 == null) return null;
	if (k0.K >= Kc) return lo;
	for (let i = 1; i <= n; i++) {
		const hi = aMax * i / n;
		const k = sifAt(s, hi);
		if (k == null) return null;
		if (k.K >= Kc) {
			let a = lo;
			let b = hi;
			for (let j = 0; j < 60; j++) {
				const m = (a + b) / 2;
				const km = sifAt(s, m);
				if (km == null) return null;
				if (km.K >= Kc) b = m; else a = m;
			}
			return (a + b) / 2;
		}
		lo = hi;
	}
	return null;
}

export function parseSif(src: string): SifInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 1) return null;
	const shape = p.rest[0] ?? 'center';
	if (shape !== 'center' && shape !== 'edge' && shape !== 'surface') return null;
	const v = readNumbers(p.kv, {
		a: { def: 10, min: 0, max: 1e4, open: true },
		W: { def: 100, min: 0, max: 1e5, open: true },
		t: { def: 10, min: 0, max: 1e4, open: true },
		sigma: { def: 100, min: 0, max: 1e4, open: true },
		KIc: { def: 0, min: 0, max: 1e4 },
	}, ['c']);
	if (v == null) return null;
	const c = p.kv.has('c') ? finiteNumber(p.kv.get('c')) ?? NaN : v.a;
	if (shape === 'surface') {
		if (!(c > 0) || c > 1e4) return null;
		if (p.kv.has('c') && !p.kv.has('a')) return null;
	} else if (p.kv.has('c') || p.kv.has('t')) {
		return null;
	}
	const s: SifInput = { shape, a: v.a, W: v.W, t: v.t, c, sigma: v.sigma, KIc: v.KIc };
	if (shape === 'surface' && (s.a / s.c > 1 || s.a / s.c < 0.05)) return null;
	if (sifAt(s, s.a) == null) return null;
	return s;
}

// ---- Paris 則 ----

export type ParisInput = {
	C: number;
	m: number;
	shape: 'center' | 'edge';
	/** 初めのき裂の長さ [mm] */
	a0: number;
	W: number;
	/** 応力の範囲 Δσ [MPa]（R = 0 とし、最大の応力も Δσ） */
	ds: number;
	KIc: number;
};

export type ParisResult = {
	/** 終わりのき裂の長さ [mm]。限界の長さか、式の範囲の終わり */
	aEnd: number;
	/** 限界の長さに届いたか（false なら式の範囲の終わりまでの回数） */
	critical: boolean;
	/** 回数 */
	N: number;
	/** a [mm] と回数の組（回数の順） */
	curve: [number, number][];
};

/**
 * Paris 則 da/dN = C·ΔK^m を a0 から a1 まで積分した回数。u = ln a に置き換え、シンプソンの公式で steps 区間（偶数）。
 * Y は a [mm] の関数。返す曲線は偶数番目の点（steps/2 + 1 点）
 */
export function integrateParis(Y: (a: number) => number, a0: number, a1: number, C: number, m: number, ds: number, steps = 400): { N: number; curve: [number, number][] } {
	const n = steps % 2 === 0 ? steps : steps + 1;
	const u0 = Math.log(a0);
	const h = (Math.log(a1) - u0) / n;
	const f = (u: number): number => {
		const a = Math.exp(u);
		const dK = Y(a) * ds * Math.sqrt(Math.PI * a / 1000);
		// da は m で数える（a·du mm → a·du/1000 m）
		return a / 1000 / (C * dK ** m);
	};
	let N = 0;
	const curve: [number, number][] = [[a0, 0]];
	for (let i = 0; i < n; i += 2) {
		const ua = u0 + i * h;
		N += h / 3 * (f(ua) + 4 * f(ua + h) + f(ua + 2 * h));
		curve.push([Math.exp(ua + 2 * h), N]);
	}
	return { N, curve };
}

export function solveParis(p: ParisInput): ParisResult | null {
	const s: SifInput = { shape: p.shape, a: p.a0, W: p.W, t: 1, c: p.a0, sigma: p.ds, KIc: p.KIc };
	const aMax = sifMaxA(s);
	if (p.a0 >= aMax) return null;
	const ac = criticalA(s, p.KIc, aMax);
	if (ac != null && ac <= p.a0) return { aEnd: p.a0, critical: true, N: 0, curve: [[p.a0, 0]] };
	const aEnd = ac ?? aMax;
	const Y = (a: number) => sifAt(s, Math.min(a, aMax))?.Y ?? NaN;
	const r = integrateParis(Y, p.a0, aEnd, p.C, p.m, p.ds);
	if (!Number.isFinite(r.N)) return null;
	return { aEnd, critical: ac != null, N: r.N, curve: r.curve };
}

export function parseCrackgrowth(src: string): ParisInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const shape = p.kv.get('shape') ?? 'center';
	if (shape !== 'center' && shape !== 'edge') return null;
	const v = readNumbers(p.kv, {
		C: { def: 1e-11, min: 0, max: 1e-3, open: true },
		m: { def: 3, min: 1, max: 10 },
		a0: { def: 1, min: 0, max: 1e4, open: true },
		W: { def: 100, min: 0, max: 1e5, open: true },
		ds: { def: 100, min: 0, max: 1e4, open: true },
		KIc: { def: 30, min: 0, max: 1e4, open: true },
	}, ['shape']);
	if (v == null) return null;
	const out: ParisInput = { ...v, shape };
	if (out.a0 >= sifMaxA({ shape, a: out.a0, W: out.W, t: 1, c: out.a0 })) return null;
	return out;
}

// ---- S-N 曲線 ----

export type SnCurve =
	| { kind: 'basquin'; Sf: number; b: number }
	| { kind: 'points'; pts: [number, number][] };

/** `Sf,b`（Basquin、b < 0）か `N1,S1;N2,S2;…`（2〜8 点、N が増え S が減る）。読めなければ null */
export function readSn(s: string | undefined): SnCurve | null {
	if (s == null || s === '') return null;
	if (!s.includes(';')) {
		const parts = s.split(',');
		if (parts.length !== 2) return null;
		const Sf = finiteNumber(parts[0]);
		const b = finiteNumber(parts[1]);
		if (Sf == null || b == null || !(Sf > 0) || Sf > 1e5 || !(b < 0) || b < -1) return null;
		return { kind: 'basquin', Sf, b };
	}
	const t = readTuples(s, 2, 8);
	if (t == null || t.length < 2) return null;
	for (let i = 0; i < t.length; i++) {
		const [N, S] = t[i];
		if (!(N >= 1) || N > 1e15 || !(S > 0) || S > 1e5) return null;
		if (i > 0 && !(N > t[i - 1][0] && S < t[i - 1][1])) return null;
	}
	return { kind: 'points', pts: t.map(([N, S]) => [N, S]) };
}

/** 回数 N での疲労強度（振幅）[MPa]。点の形は両対数で線をつなぎ、端の外は端の線を延ばす */
export function snStrength(sn: SnCurve, N: number): number {
	if (sn.kind === 'basquin') return sn.Sf * (2 * N) ** sn.b;
	const pts = sn.pts;
	let i = 0;
	while (i < pts.length - 2 && N > pts[i + 1][0]) i++;
	const [n0, s0] = pts[i];
	const [n1, s1] = pts[i + 1];
	const k = Math.log(s1 / s0) / Math.log(n1 / n0);
	return s0 * (N / n0) ** k;
}

/** 応力の振幅 sa [MPa] で壊れるまでの回数 */
export function snLife(sn: SnCurve, sa: number): number {
	if (sn.kind === 'basquin') return 0.5 * (sa / sn.Sf) ** (1 / sn.b);
	const pts = sn.pts;
	let i = 0;
	while (i < pts.length - 2 && sa < pts[i + 1][1]) i++;
	const [n0, s0] = pts[i];
	const [n1, s1] = pts[i + 1];
	const k = Math.log(s1 / s0) / Math.log(n1 / n0);
	return n0 * (sa / s0) ** (1 / k);
}

// ---- 修正グッドマン線図 ----

export type GoodmanInput = {
	Su: number;
	/** 疲労強度 [MPa]（Se= か、sn= と N= から） */
	Se: number;
	/** 降伏応力 [MPa]。0 なら降伏の線を引かない */
	Sy: number;
	sm: number;
	sa: number;
	/** sn= を書いたときの曲線と、Se を読んだ回数 */
	sn: SnCurve | null;
	N: number;
	/** Se= を書いたか（sn= と両方なら Se= を使う） */
	seGiven: boolean;
};

export type GoodmanResult = {
	/** 疲労の安全率（σm ≥ 0 なら修正グッドマン、σm < 0 なら Se/σa） */
	nFatigue: number;
	nGerber: number | null;
	nSoderberg: number | null;
	/** 降伏の安全率（ランガー）。Sy が無ければ null */
	nYield: number | null;
};

export function solveGoodman(g: GoodmanInput): GoodmanResult {
	const { Su, Se, Sy, sm, sa } = g;
	if (sm < 0) {
		return {
			nFatigue: Se / sa,
			nGerber: null,
			nSoderberg: null,
			nYield: Sy > 0 ? Sy / (sa - sm) : null,
		};
	}
	const nFatigue = 1 / (sa / Se + sm / Su);
	// n·σa/Se + (n·σm/Su)² = 1 の正の解。分子を有理化した形（σa や σm がとても小さくても ∞ × 0 や桁落ちにならない）
	const ga = sa / Se;
	const nGerber = 2 / (ga + Math.hypot(ga, 2 * sm / Su));
	return {
		nFatigue,
		nGerber,
		nSoderberg: Sy > 0 ? 1 / (sa / Se + sm / Sy) : null,
		nYield: Sy > 0 ? Sy / (sa + sm) : null,
	};
}

export function parseGoodman(src: string): GoodmanInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const v = readNumbers(p.kv, {
		Su: { def: 400, min: 0, max: 1e5, open: true },
		Se: { def: 200, min: 0, max: 1e5, open: true },
		Sy: { def: 0, min: 0, max: 1e5 },
		sm: { def: 100, min: -1e5, max: 1e5 },
		sa: { def: 80, min: 0, max: 1e5, open: true },
		N: { def: 1e6, min: 1, max: 1e12 },
	}, ['sn']);
	if (v == null) return null;
	let sn: SnCurve | null = null;
	if (p.kv.has('sn')) {
		sn = readSn(p.kv.get('sn'));
		if (sn == null) return null;
	} else if (p.kv.has('N')) {
		return null;
	}
	const seGiven = p.kv.has('Se');
	const Se = seGiven || sn == null ? v.Se : snStrength(sn, v.N);
	if (!(Se > 0) || Se > v.Su || v.Sy > v.Su) return null;
	return { Su: v.Su, Se, Sy: v.Sy, sm: v.sm, sa: v.sa, sn, N: v.N, seGiven };
}

// ---- マイナー則 ----

export type MinerInput = {
	/** [応力の振幅 MPa, 回数] の並び */
	blocks: [number, number][];
	sn: SnCurve;
	/** sn= を書かず、既定（900,-0.1）を使ったか */
	snDefault?: boolean;
};

/** S-N 曲線を 1 行で（Basquin は Sf と b、点の形は両端の点と [点の数]） */
export function snLabel(sn: SnCurve): string {
	if (sn.kind === 'basquin') return `Sf = ${fmtSn(sn.Sf)} MPa, b = ${fmtSn(sn.b)}`;
	const a = sn.pts[0];
	const b = sn.pts[sn.pts.length - 1];
	return `(N, S MPa) = (${fmtSn(a[0])}, ${fmtSn(a[1])}) … (${fmtSn(b[0])}, ${fmtSn(b[1])}) [${sn.pts.length}]`;
}

function fmtSn(v: number): string {
	if (Math.abs(v) >= 1e5) return Number(v.toPrecision(4)).toExponential().replace('e+', 'e');
	return Number(v.toPrecision(4)).toString();
}

export type MinerResult = {
	/** 段ごとの壊れるまでの回数と損傷 n/N */
	rows: { sa: number; n: number; N: number; d: number }[];
	D: number;
	/** 同じ並びを何回繰り返すと D = 1 になるか（D が 0 なら Infinity） */
	repeats: number;
};

export function solveMiner(m: MinerInput): MinerResult {
	const rows = m.blocks.map(([sa, n]) => {
		const N = snLife(m.sn, sa);
		return { sa, n, N, d: n / N };
	});
	const D = rows.reduce((s, r) => s + r.d, 0);
	return { rows, D, repeats: D > 0 ? 1 / D : Infinity };
}

export function parseMiner(src: string): MinerInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	for (const k of p.kv.keys()) if (k !== 'blocks' && k !== 'sn') return null;
	const t = readTuples(p.kv.get('blocks'), 2, 12);
	const snDefault = !p.kv.has('sn');
	const sn = readSn(p.kv.get('sn') ?? '900,-0.1');
	if (t == null || sn == null) return null;
	for (const [sa, n] of t) {
		if (!(sa > 0) || sa > 1e5 || !(n > 0) || n > 1e15) return null;
	}
	const blocks = t.map(([sa, n]) => [sa, n] as [number, number]);
	const r = solveMiner({ blocks, sn });
	if (!r.rows.every(x => Number.isFinite(x.N) && x.N > 0)) return null;
	return snDefault ? { blocks, sn, snDefault } : { blocks, sn };
}

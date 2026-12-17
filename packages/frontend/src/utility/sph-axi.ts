/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 軸対称（r–z）の固体の粒子法（SPH）。Mech-Misskey で追加（mech.9）。工房（/mech-sph）のバードストライクとデブリの衝突で使い、MFM にはしない。
// 粒子は r ≥ 0 の半面に置いたリング（質量は 2π r ρ0 dx²）で、核は 2 次元の Wendland C2。
// 面密度 η = 2π r ρ を使う対称の形（García-Senz ほか 2009 の式と同じ形）に、フープの項 −σθθ/(ρ r) を足す。
// 軸の向こうは鏡に映した粒子で補う（位置 (−r, z)、速さ (−vr, vz)、応力の rz は符号を変える。
// 質量と面密度は奇関数として延ばす: 質量 −m・面密度 −η。このとき η と 2π r σ が軸をなめらかに通る）。
// 映した粒子との組は、r の向きの式では P̃_j − P_i（軸のそばの一様な応力で釣り合う）、z の向きの式では P_i + P̃_j（組の z の力が打ち消し合い、z の運動量が保たれる）とする。
// 固体は弾完全塑性（von Mises）。偏差応力 Srr・Szz・Sθθ・Srz を Jaumann の速さで進め、降伏面を越えたら半径の向きに戻す（Gray ほか 2001 の形）。
// 状態方程式は線形 p = c²(ρ − ρ0)、Mie–Grüneisen、Tillotson（後の 2 つは内部エネルギーも進める）、JH-2 の多項式（K1μ + K2μ² + K3μ³。mech.2）。
// Mie–Grüneisen には、膨らんで熱い所（ρ < ρ0 かつ e > Es）だけ Tillotson の膨張の式を使う形と、ばらばらの粒子だけ理想気体にする形を選べる。
// 強さは降伏応力一定か Johnson–Cook（温度は内部エネルギーから T = T0 + e/cp）か Steinberg–Guinan（mech.2）。破壊は圧力の下限と、選べば Johnson–Cook の損傷の和。
// セラミックには Johnson–Holmquist（JH-2。mech.2）: 強さは壊れていないときと砕けたときの間を損傷 D でつなぎ、D が 1 に達した粒子は砕けた強さだけを持つ（dmg 3）。
// 相（固体・溶融・気化し始め・気化）は内部エネルギーの目安で決め、ρ ≤ ρ0 のときだけ進めて戻さない。Johnson–Cook の材料は溶融で強さを外す。
// 引張りの不安定には Monaghan（2000）の人工応力、衝撃には Monaghan の人工粘性。
// 破断は簡単な形: 圧力が破断の圧力（負）を下回るか Johnson–Cook の損傷が 1 に達したら、その粒子は以後せん断も引っ張りも持たず、
// 膨らむ向きでは、気化の式（Tillotson の膨張・理想気体）に入ったときだけ圧力を持つ。
// 別の体（鳥と板、弾と板など）のあいだは押す向きの圧力と人工粘性だけ（滑る・くっつかない）。
// 単位は SI（m・s・kg・Pa・J）。x 配列が r、y 配列が z

import { kernelDW, kernelW } from '@/utility/sph-core.js';

/**
 * Tillotson の係数（SI。E0・Es・Ecv は単位質量あたり [J/kg]、A・B は [Pa]）。
 * 圧縮と冷たい膨張（E ≤ Es）: P_c = [a + b/(E/(E0 η²) + 1)] ρE + Aμ + Bμ²。
 * 熱い膨張（ρ < ρ0 かつ E ≥ Ecv）: P_e = aρE + [bρE/(E/(E0 η²) + 1) + Aμ e^{−β(1/η − 1)}] e^{−α(1/η − 1)²}（η = ρ/ρ0、μ = η − 1）。
 * あいだ（ρ < ρ0 かつ Es < E < Ecv）は E について一次で P_c から P_e へつなぐ
 * （Schäfer ほか 2016、arXiv:1604.03290 の式 14・15 と、WoMa の tillotson.py の同じ形）。Es は文献の E_iv、Ecv は E_cv
 */
export type TillotsonParams = { a: number; b: number; E0: number; A: number; B: number; Es: number; Ecv: number; alpha: number; beta: number };

/** 気化の圧力の形。tillotson は ρ < ρ0 かつ e > Es のすべての粒子に、ideal はばらばらの粒子（破断・溶融）だけに使う */
export type AxiVapour =
	| { kind: 'tillotson'; t: TillotsonParams }
	/** 理想気体 P = (γ − 1)ρe（e > Es のとき） */
	| { kind: 'ideal'; gamma: number; Es: number };

/**
 * Hugoniot の 2 つ目の枝（相の変わり目）。低い枝で圧力が pt に届く μ（muA）から、高い枝で pt に届く μ（muB）までは、圧力を pt で一定にする
 * （変わり目で体積が減るあいだは押し返す力が増えない）。muB から上は高い枝。Grüneisen の係数 0 の材料（ポリカーボネート）だけで使う
 */
export type AxiMieHigh = { c0: number; s: number; pt: number; muA: number; muB: number };

/** 線形の Hugoniot（Us = c0 + s·up）で圧力 p に届く粒子の速さ up（ρ0(c0 + s·up)up = p の正の根） */
export function hugoniotUp(rho0: number, c0: number, s: number, p: number): number {
	return s > 0 ? (-c0 + Math.sqrt(c0 * c0 + 4 * s * p / rho0)) / (2 * s) : p / (rho0 * c0);
}

/** 線形の Hugoniot で圧力 p に届く μ = ρ/ρ0 − 1 = up/(Us − up) */
export function hugoniotMu(rho0: number, c0: number, s: number, p: number): number {
	const up = hugoniotUp(rho0, c0, s, p);
	return up / (c0 + (s - 1) * up);
}

/** 2 つ目の枝の値（c0・s・pt）から、平らな区間の端 muA・muB を足す */
export function mieHigh(rho0: number, low: { c0: number; s: number }, high: { c0: number; s: number; pt: number }): AxiMieHigh {
	return { ...high, muA: hugoniotMu(rho0, low.c0, low.s, high.pt), muB: hugoniotMu(rho0, high.c0, high.s, high.pt) };
}

export type AxiEos =
	| { kind: 'linear'; c: number }
	/** JH-2 の多項式。圧縮（μ > 0）は K1μ + K2μ² + K3μ³、膨張は K1μ。内部エネルギーは使わない。膨らみ（bulking）は入れない */
	| { kind: 'poly'; K1: number; K2: number; K3: number }
	/**
	 * Mie–Grüneisen（衝撃波の速さが粒子の速さの 1 次の式）。c0 は音速、s は傾き、gamma0 と a はエネルギーの係数。vapour が無ければ気化の圧力は無い。
	 * high があれば、圧縮の基準の曲線を、圧力 pt の変わり目で 2 つ目の Hugoniot（c0・s）に替える（AxiMieHigh）
	 */
	| { kind: 'mie'; c0: number; s: number; gamma0: number; a: number; vapour?: AxiVapour; high?: AxiMieHigh }
	| { kind: 'tillotson'; t: TillotsonParams };

/**
 * Johnson–Cook の強さ σ_y = (A + B ε_p^n)(1 + C ln ε̇*)(1 − T*^m)。ε̇* = max(ε̇/rate0, 1)、T* = (T − T0)/(Tm − T0) を 0〜1 に。
 * 温度は内部エネルギーから T = T0 + e/cp（冷たい圧縮のエネルギーと人工粘性の熱も入る）
 */
export type AxiJohnsonCook = { A: number; B: number; n: number; C: number; m: number; Tm: number; T0: number; cp: number; rate0: number };

/** Johnson–Cook の破壊のひずみ ε_f = [d1 + d2 exp(d3 σ*)][1 + d4 ln ε̇*][1 + d5 T*]、σ* = −p/σ_eq */
export type AxiJcFailure = { d1: number; d2: number; d3: number; d4: number; d5: number };

/**
 * Steinberg–Guinan の強さ（Steinberg, Cochran & Guinan 1980）。ひずみ速度によらない。
 * G = G0 [1 + (G′P/G0) P η^{−1/3} + (G′T/G0)(T − 300)]、Y = min(Y0 [1 + β(ε_p + εi)]^n, Ymax) · G/G0（Y′P/Y0 = G′P/G0 とする）。
 * 融点 Tm = Tm0 exp(2a(1 − 1/η)) η^{2(γ0 − a − 1/3)} を越えたら G = Y = 0。温度は T = T0 + e/cp（T0 は内部エネルギーが 0 の温度）。
 * gp は G′P/G0 [1/Pa]、gt は G′T/G0 [1/K]（ふつう負）
 */
export type AxiSteinberg = { G0: number; Y0: number; Ymax: number; beta: number; n: number; epsI: number; gp: number; gt: number; Tm0: number; gamma0: number; a: number; cp: number; T0: number };

/** Steinberg–Guinan の融点 [K]（η = ρ/ρ0） */
export function sgMeltT(sg: AxiSteinberg, eta: number): number {
	return sg.Tm0 * Math.exp(2 * sg.a * (1 - 1 / eta)) * Math.pow(eta, 2 * (sg.gamma0 - sg.a - 1 / 3));
}

/** Steinberg–Guinan の G/G0（0 以上。融点を越えたら 0）。p [Pa]、e [J/kg] */
export function sgShearFactor(sg: AxiSteinberg, p: number, eta: number, e: number): number {
	const T = sg.T0 + e / sg.cp;
	if (T >= sgMeltT(sg, eta)) return 0;
	return Math.max(0, 1 + sg.gp * p / Math.cbrt(eta) + sg.gt * (T - 300));
}

/** Steinberg–Guinan の降伏応力 [Pa]。f は sgShearFactor */
export function sgYield(sg: AxiSteinberg, ep: number, f: number): number {
	return Math.min(sg.Y0 * Math.pow(1 + sg.beta * (ep + sg.epsI), sg.n), sg.Ymax) * f;
}

/**
 * Johnson–Holmquist（JH-2）の強さと損傷（Johnson & Holmquist 1994）。応力は σHEL = 1.5(HEL − PHEL)、圧力は PHEL で割った値で書く。
 * 壊れていない σi* = A(P* + T*)^N(1 + C ln ε̇*)、砕けた σf* = B(P*)^M(1 + C ln ε̇*)（sfmax で頭打ち。無い値は Infinity）、σ* = σi* − D(σi* − σf*)。
 * 損傷 D = Σ Δε_p / ε_pf、ε_pf = D1(P* + T*)^D2。引張の圧力は −T(1 − D) まで。A・B・C・M・N・D1・D2 は無次元、T・hel・phel は [Pa]
 */
export type AxiJH2 = { A: number; B: number; C: number; M: number; N: number; rate0: number; T: number; sfmax: number; hel: number; phel: number; D1: number; D2: number };

/** JH-2 の降伏応力 [Pa]（p [Pa]、ε̇* は 1 以上、D は 0〜1） */
export function jh2Yield(jh: AxiJH2, p: number, rateStar: number, D: number): number {
	const sHel = 1.5 * (jh.hel - jh.phel);
	const ps = p / jh.phel;
	const ts = jh.T / jh.phel;
	const rate = 1 + jh.C * Math.log(rateStar);
	const si = ps + ts > 0 ? jh.A * Math.pow(ps + ts, jh.N) * rate : 0;
	const sf = ps > 0 ? Math.min(jh.B * Math.pow(ps, jh.M) * rate, jh.sfmax) : 0;
	return Math.max(0, si - D * (si - sf)) * sHel;
}

/** JH-2 の砕けるまでの塑性ひずみ ε_pf = D1(P* + T*)^D2（P* + T* が 0 以下なら 0） */
export function jh2FractureStrain(jh: AxiJH2, p: number): number {
	const x = (p + jh.T) / jh.phel;
	return x > 0 ? jh.D1 * Math.pow(x, jh.D2) : 0;
}

/** 内部エネルギー e [J/kg] からの T* = (T − T0)/(Tm − T0)（T = T0 + e/cp）を 0〜1 に */
export function jcTStar(jc: AxiJohnsonCook, e: number): number {
	return Math.min(1, Math.max(0, e / (jc.cp * (jc.Tm - jc.T0))));
}

/** Johnson–Cook の降伏応力 σ_y = (A + B ε_p^n)(1 + C ln ε̇*)(1 − T*^m)。ε̇* は 1 以上、T* は 0〜1 を渡す */
export function jcYield(jc: AxiJohnsonCook, ep: number, rateStar: number, tStar: number): number {
	return (jc.A + jc.B * Math.pow(ep, jc.n)) * (1 + jc.C * Math.log(rateStar)) * (1 - Math.pow(tStar, jc.m));
}

/** Johnson–Cook の破壊のひずみ。triax は σ* = −p/σ_eq */
export function jcFailureStrain(jf: AxiJcFailure, triax: number, rateStar: number, tStar: number): number {
	return (jf.d1 + jf.d2 * Math.exp(jf.d3 * triax)) * (1 + jf.d4 * Math.log(rateStar)) * (1 + jf.d5 * tStar);
}

export type AxiMaterial = {
	/** 基準の密度 [kg/m³] */
	rho0: number;
	eos: AxiEos;
	/** せん断弾性係数 [Pa]（0 なら液体） */
	G: number;
	/** 降伏応力 [Pa] */
	Y: number;
	/** 人工粘性とステップに使う縦波の速さ [m/s] */
	cWave: number;
	/** 圧力の下限 [Pa]（液体は 0、固体は −∞） */
	pMin: number;
	/** 破断の圧力 [Pa]（負。これを下回ったら破断。−∞ なら破断しない） */
	pFrac: number;
	/** 体の番号（同じ番号どうしは応力でつながり、違う番号どうしは押し合うだけ） */
	body: number;
	/** 動かさない（押さえ） */
	fixed: boolean;
	/** 箱の外に出たら消してよい（そうでない粒子が出たら計算が壊れたとみなす） */
	canLeave: boolean;
	/** 内部エネルギーを進める（Mie–Grüneisen・Tillotson・Johnson–Cook の材料） */
	trackE: boolean;
	/** Johnson–Cook の強さ（無ければ降伏応力 Y で一定） */
	jc: AxiJohnsonCook | null;
	/** Johnson–Cook の破壊（無ければ圧力の下限だけ） */
	jcFail: AxiJcFailure | null;
	/** 相を進める内部エネルギー [J/kg]（溶融・気化し始め・気化。無ければ相を数えない） */
	phaseE: readonly [number, number, number] | null;
	/** Steinberg–Guinan の強さ（あれば jc より先。G は G0 × G/G0 で変わる） */
	sg: AxiSteinberg | null;
	/** JH-2 の強さと損傷（あれば強さはこれだけ。状態方程式は poly と組む） */
	jh2: AxiJH2 | null;
};

export type AxiStrengthOptions = { jc?: AxiJohnsonCook | null; sg?: AxiSteinberg | null; jcFail?: AxiJcFailure | null; phaseE?: readonly [number, number, number] | null };

/** Johnson–Cook・Steinberg–Guinan の材料で相の目安が無いときは、溶融だけ e = cp(Tm − T0)（Tm は Johnson–Cook の Tm か Steinberg–Guinan の Tm0。潜熱なし）で数える */
function phaseOf(o: AxiStrengthOptions): readonly [number, number, number] | null {
	if (o.phaseE != null) return o.phaseE;
	if (o.sg != null) return [o.sg.cp * (o.sg.Tm0 - o.sg.T0), Infinity, Infinity];
	if (o.jc != null) return [o.jc.cp * (o.jc.Tm - o.jc.T0), Infinity, Infinity];
	return null;
}

/** 縦波の速さ √((K + 4G/3)/ρ0)。K = ρ0 c² */
function waveSpeed(rho0: number, c: number, G: number): number {
	return Math.sqrt(c * c + 4 * G / (3 * rho0));
}

/** ヤング率・ポアソン比・密度・降伏応力（SI）から、線形の状態方程式の固体を作る */
export function linearSolid(E: number, nu: number, rho0: number, Y: number, body: number, opts: { fixed?: boolean; canLeave?: boolean } & AxiStrengthOptions = {}): AxiMaterial {
	const K = E / (3 * (1 - 2 * nu));
	const G = E / (2 * (1 + nu));
	const c = Math.sqrt(K / rho0);
	const jc = opts.jc ?? null;
	return {
		rho0, eos: { kind: 'linear', c }, G, Y, cWave: waveSpeed(rho0, c, G), pMin: -Infinity, pFrac: -Infinity, body, fixed: opts.fixed ?? false, canLeave: opts.canLeave ?? false,
		// 線形の状態方程式では、Johnson–Cook・Steinberg–Guinan の温度のためだけに内部エネルギーを数える
		trackE: jc != null || opts.sg != null, jc, jcFail: opts.jcFail ?? null, phaseE: phaseOf(opts), sg: opts.sg ?? null, jh2: null,
	};
}

/** 液体（強さなし、引っ張りは 0 で切る） */
export function linearLiquid(rho0: number, c: number, body: number): AxiMaterial {
	return { rho0, eos: { kind: 'linear', c }, G: 0, Y: Infinity, cWave: c, pMin: 0, pFrac: -Infinity, body, fixed: false, canLeave: true, trackE: false, jc: null, jcFail: null, phaseE: null, sg: null, jh2: null };
}

/** Mie–Grüneisen の固体 */
export function mieSolid(o: { rho0: number; c0: number; s: number; gamma0: number; a: number; G: number; Y: number; pFrac: number; body: number; fixed?: boolean; canLeave?: boolean; vapour?: AxiVapour; high?: { c0: number; s: number; pt: number } | null } & AxiStrengthOptions): AxiMaterial {
	const eos: Extract<AxiEos, { kind: 'mie' }> = { kind: 'mie', c0: o.c0, s: o.s, gamma0: o.gamma0, a: o.a };
	if (o.vapour != null) eos.vapour = o.vapour;
	if (o.high != null) {
		// 平らな区間と高い枝は、基準の曲線が Hugoniot そのもの（Grüneisen の係数 0）のときだけ Hugoniot の上に乗る
		if (o.gamma0 !== 0 || o.a !== 0) throw new Error('mieSolid: high needs gamma0 = 0 and a = 0');
		eos.high = mieHigh(o.rho0, o, o.high);
	}
	return {
		rho0: o.rho0,
		eos,
		G: o.G, Y: o.Y, cWave: waveSpeed(o.rho0, o.c0, o.G), pMin: -Infinity, pFrac: o.pFrac, body: o.body,
		fixed: o.fixed ?? false, canLeave: o.canLeave ?? false,
		trackE: true, jc: o.jc ?? null, jcFail: o.jcFail ?? null, phaseE: phaseOf(o), sg: o.sg ?? null, jh2: null,
	};
}

/** Tillotson の固体（cWave は圧縮の音速 √(A/ρ0) と、比べるための音速 cRef の大きい方から） */
export function tillotsonSolid(o: { rho0: number; t: TillotsonParams; cRef: number; G: number; Y: number; pFrac: number; body: number; fixed?: boolean; canLeave?: boolean } & AxiStrengthOptions): AxiMaterial {
	const c = Math.max(Math.sqrt(o.t.A / o.rho0), o.cRef);
	return {
		rho0: o.rho0,
		eos: { kind: 'tillotson', t: o.t },
		G: o.G, Y: o.Y, cWave: waveSpeed(o.rho0, c, o.G), pMin: -Infinity, pFrac: o.pFrac, body: o.body,
		fixed: o.fixed ?? false, canLeave: o.canLeave ?? false,
		trackE: true, jc: o.jc ?? null, jcFail: o.jcFail ?? null, phaseE: phaseOf(o), sg: o.sg ?? null, jh2: null,
	};
}

/**
 * JH-2 のセラミック（状態方程式は多項式、強さと損傷は JH-2）。相は数えない（溶融・気化の目安を持たない）。
 * 内部エネルギーは圧力に使わないが、エネルギーの確かめのために数える
 */
export function jh2Solid(o: { rho0: number; G: number; K1: number; K2: number; K3: number; jh2: AxiJH2; body: number; fixed?: boolean; canLeave?: boolean }): AxiMaterial {
	return {
		rho0: o.rho0,
		eos: { kind: 'poly', K1: o.K1, K2: o.K2, K3: o.K3 },
		G: o.G, Y: 1.5 * (o.jh2.hel - o.jh2.phel), cWave: waveSpeed(o.rho0, Math.sqrt(o.K1 / o.rho0), o.G), pMin: -Infinity, pFrac: -Infinity, body: o.body,
		fixed: o.fixed ?? false, canLeave: o.canLeave ?? false,
		trackE: true, jc: null, jcFail: null, phaseE: null, sg: null, jh2: o.jh2,
	};
}

/** 状態方程式の音速（線形は c、Mie–Grüneisen は c0、Tillotson は √(A/ρ0)、多項式は √(K1/ρ0)） */
export function bulkSpeed(m: AxiMaterial): number {
	const eos = m.eos;
	if (eos.kind === 'linear') return eos.c;
	if (eos.kind === 'poly') return Math.sqrt(eos.K1 / m.rho0);
	if (eos.kind === 'tillotson') return Math.sqrt(eos.t.A / m.rho0);
	return eos.c0;
}

/** Tillotson の圧力 [Pa]。e が 0 未満のときは 0 として使う（分母が 0 に近づかないように） */
export function tillotsonPressure(t: TillotsonParams, rho0: number, rho: number, e: number): number {
	const E = Math.max(0, e);
	const eta = rho / rho0;
	const mu = eta - 1;
	const w = E / (t.E0 * eta * eta) + 1;
	const pc = (t.a + t.b / w) * rho * E + t.A * mu + t.B * mu * mu;
	if (rho >= rho0 || E <= t.Es) return pc;
	const x = 1 / eta - 1;
	const pe = t.a * rho * E + (t.b * rho * E / w + t.A * mu * Math.exp(-t.beta * x)) * Math.exp(-t.alpha * x * x);
	if (E >= t.Ecv || !(t.Ecv > t.Es)) return pe;
	// 部分的に気化した所: 2 つの式を E で一次につなぎ、Es と Ecv で圧力が飛ばないようにする
	return pc + (E - t.Es) / (t.Ecv - t.Es) * (pe - pc);
}

/**
 * ばらばらの粒子（破断・溶融）の圧力。引っ張りは持たない。膨らむ向き（ρ < ρ0）では、気化の式に入ったとき（e > Es）だけ
 * その圧力（0 未満は 0）、それ以外は 0（Mie–Grüneisen のエネルギーの項が、薄くなった破片で大きな圧力を出さないように）
 */
export function loosePressure(m: AxiMaterial, rho: number, e: number, p: number): number {
	if (rho >= m.rho0) return Math.max(0, p);
	const eos = m.eos;
	if (eos.kind === 'tillotson') return e > eos.t.Es ? Math.max(0, p) : 0;
	if (eos.kind === 'mie' && eos.vapour != null) {
		const v = eos.vapour;
		if (v.kind === 'tillotson') return e > v.t.Es ? Math.max(0, p) : 0;
		return e > v.Es ? (v.gamma - 1) * rho * e : 0;
	}
	return 0;
}

/**
 * 圧力 [Pa]。e は単位質量あたりの内部エネルギー [J/kg]（線形では使わない）。
 * Mie–Grüneisen: μ = ρ/ρ0 − 1、E = ρ0 e（基準の体積あたり）として、
 * 圧縮（μ > 0）は ρ0 c0² μ [1 + (1 − γ0/2) μ − (a/2) μ²] / [1 − (s − 1) μ]² + (γ0 + a μ) E、膨張は ρ0 c0² μ + (γ0 + a μ) E。
 * Tillotson の E は単位質量あたり（tillotsonPressure）
 */
export function eosPressure(m: AxiMaterial, rho: number, e: number): number {
	const eos = m.eos;
	if (eos.kind === 'linear') return eos.c * eos.c * (rho - m.rho0);
	if (eos.kind === 'poly') {
		const mu = rho / m.rho0 - 1;
		return mu > 0 ? eos.K1 * mu + eos.K2 * mu * mu + eos.K3 * mu * mu * mu : eos.K1 * mu;
	}
	if (eos.kind === 'tillotson') return tillotsonPressure(eos.t, m.rho0, rho, e);
	// 膨らんで熱い所だけ Tillotson の膨張の式（ρ = ρ0 の境目で圧力に段差がある）
	if (eos.vapour?.kind === 'tillotson' && rho < m.rho0 && e > eos.vapour.t.Es) return tillotsonPressure(eos.vapour.t, m.rho0, rho, e);
	const mu = rho / m.rho0 - 1;
	const E = m.rho0 * e;
	const k = m.rho0 * eos.c0 * eos.c0;
	if (mu <= 0) return k * mu + (eos.gamma0 + eos.a * mu) * E;
	const hi = eos.high;
	if (hi != null && mu > hi.muA) {
		// 変わり目: muA〜muB は pt で一定、その上は高い枝（Grüneisen の係数 0 の材料だけで使うので、エネルギーの項は下と同じ形で足す）
		if (mu < hi.muB) return hi.pt + (eos.gamma0 + eos.a * mu) * E;
		const kh = m.rho0 * hi.c0 * hi.c0;
		const dh = Math.max(0.05, 1 - (hi.s - 1) * mu);
		return kh * mu * (1 + (1 - eos.gamma0 / 2) * mu - eos.a / 2 * mu * mu) / (dh * dh) + (eos.gamma0 + eos.a * mu) * E;
	}
	// 分母が 0 に近づく（とても強い圧縮）ところは止めておく（そこまで行く前にステップの確かめで止まる）
	const den = Math.max(0.05, 1 - (eos.s - 1) * mu);
	return k * mu * (1 + (1 - eos.gamma0 / 2) * mu - eos.a / 2 * mu * mu) / (den * den) + (eos.gamma0 + eos.a * mu) * E;
}

/** 偏差応力を持つ（変形で進める）粒子か。壊れていない粒子と、JH-2 で砕けた粒子（dmg 3。砕けた強さを持つ） */
export function carriesDeviatoric(m: AxiMaterial, dmg: number): boolean {
	return m.G > 0 && (dmg === 0 || (dmg === 3 && m.jh2 != null));
}

/** 偏差応力の von Mises の相当応力 √(3 J2) */
export function vonMises(srr: number, szz: number, stt: number, srz: number): number {
	return Math.sqrt(1.5 * (srr * srr + szz * szz + stt * stt + 2 * srz * srz));
}

export type AxiParams = {
	dx: number;
	h: number;
	dt: number;
	materials: AxiMaterial[];
	alpha: number;
	beta: number;
	/** 人工応力の係数 ε と指数 n（Monaghan 2000）。ε = 0 で使わない */
	artEps: number;
	artN: number;
	/** 粒子が出たら消す（または壊れたとみなす）箱 [m]。r は 0 から */
	bounds: { r1: number; z0: number; z1: number };
	/** この速さを越えたら計算が壊れたとみなす [m/s] */
	vLimit: number;
	/** 体の数（体ごとに受けた力を数える） */
	bodies: number;
};

export type AxiSystem = {
	params: AxiParams;
	n: number;
	mat: Uint8Array;
	mass: Float64Array;
	/** r と z [m] */
	x: Float64Array;
	y: Float64Array;
	vx: Float64Array;
	vy: Float64Array;
	rho: Float64Array;
	p: Float64Array;
	/** 単位質量あたりの内部エネルギー [J/kg] */
	e: Float64Array;
	/** 偏差応力 Srr・Szz・Sθθ・Srz [Pa] */
	sxx: Float64Array;
	syy: Float64Array;
	stt: Float64Array;
	sxy: Float64Array;
	/** 相当塑性ひずみ */
	ep: Float64Array;
	/** Johnson–Cook の損傷 Σ Δε_p / ε_f */
	D: Float64Array;
	/** 相（0 固体、1 溶融、2 気化し始め、3 気化）。戻さない */
	phase: Uint8Array;
	/** ばらばらの粒子は 0 以外（1 破断、2 溶融） */
	dmg: Uint8Array;
	/** 消えた粒子は 0 */
	active: Uint8Array;
	drho: Float64Array;
	de: Float64Array;
	lxx: Float64Array;
	lxy: Float64Array;
	lyx: Float64Array;
	lyy: Float64Array;
	ax: Float64Array;
	ay: Float64Array;
	rxx: Float64Array;
	ryy: Float64Array;
	rxy: Float64Array;
	/** 直前のステップで、体ごとにほかの体から受けた力の z 成分 [N]（リングを合わせた全体） */
	contactFz: Float64Array;
	/** 直前のステップで、粒子ごとにほかの体から受けた加速度の z 成分 [m/s²] */
	contactAz: Float64Array;
	t: number;
	steps: number;
	/** 近傍の一覧（CSR）。mirror が 1 の組は軸の向こうに映した粒子 */
	nbStart: Int32Array;
	nbJ: Int32Array;
	nbM: Uint8Array;
	nbDx: Float64Array;
	nbDy: Float64Array;
	nbR: Float64Array;
	cellStart: Int32Array;
	cellIdx: Int32Array;
	cellOf: Int32Array;
	grid: { nr: number; nz: number; size: number; z0: number };
};

export type AxiParticles = { r: number[]; z: number[]; mat: number[]; vr?: number[]; vz?: number[] };

export function createAxiSystem(params: AxiParams, parts: AxiParticles): AxiSystem {
	const n = parts.r.length;
	const f = () => new Float64Array(n);
	const size = 2 * params.h;
	const nr = Math.max(1, Math.ceil(params.bounds.r1 / size));
	const nz = Math.max(1, Math.ceil((params.bounds.z1 - params.bounds.z0) / size));
	const cap = n * 40;
	const sys: AxiSystem = {
		params, n,
		mat: new Uint8Array(n),
		mass: f(), x: f(), y: f(), vx: f(), vy: f(), rho: f(), p: f(), e: f(),
		sxx: f(), syy: f(), stt: f(), sxy: f(), ep: f(), D: f(),
		phase: new Uint8Array(n),
		dmg: new Uint8Array(n),
		active: new Uint8Array(n),
		drho: f(), de: f(), lxx: f(), lxy: f(), lyx: f(), lyy: f(), ax: f(), ay: f(),
		rxx: f(), ryy: f(), rxy: f(),
		contactFz: new Float64Array(params.bodies),
		contactAz: f(),
		t: 0, steps: 0,
		nbStart: new Int32Array(n + 1),
		nbJ: new Int32Array(cap),
		nbM: new Uint8Array(cap),
		nbDx: new Float64Array(cap),
		nbDy: new Float64Array(cap),
		nbR: new Float64Array(cap),
		cellStart: new Int32Array(nr * nz + 1),
		cellIdx: new Int32Array(n),
		cellOf: new Int32Array(n),
		grid: { nr, nz, size, z0: params.bounds.z0 },
	};
	const dx2 = params.dx * params.dx;
	for (let i = 0; i < n; i++) {
		const m = params.materials[parts.mat[i]];
		sys.mat[i] = parts.mat[i];
		sys.x[i] = parts.r[i];
		sys.y[i] = parts.z[i];
		sys.rho[i] = m.rho0;
		sys.mass[i] = m.rho0 * 2 * Math.PI * parts.r[i] * dx2;
		sys.vx[i] = parts.vr?.[i] ?? 0;
		sys.vy[i] = parts.vz?.[i] ?? 0;
		sys.active[i] = 1;
	}
	return sys;
}

function cellOfPoint(sys: AxiSystem, r: number, z: number): number {
	const g = sys.grid;
	let cr = Math.floor(r / g.size);
	let cz = Math.floor((z - g.z0) / g.size);
	if (cr < 0) cr = 0; else if (cr >= g.nr) cr = g.nr - 1;
	if (cz < 0) cz = 0; else if (cz >= g.nz) cz = g.nz - 1;
	return cz * g.nr + cr;
}

function growNeighbors(sys: AxiSystem): void {
	const cap = sys.nbJ.length * 2;
	const j = new Int32Array(cap); j.set(sys.nbJ); sys.nbJ = j;
	const m = new Uint8Array(cap); m.set(sys.nbM); sys.nbM = m;
	const a = new Float64Array(cap); a.set(sys.nbDx); sys.nbDx = a;
	const b = new Float64Array(cap); b.set(sys.nbDy); sys.nbDy = b;
	const c = new Float64Array(cap); c.set(sys.nbR); sys.nbR = c;
}

/** 近傍の一覧を作り直す（自分は入れない。軸の近くでは映した粒子も入れる。映した自分は入れる） */
export function buildAxiNeighbors(sys: AxiSystem): void {
	const { n, grid: g } = sys;
	const nCells = g.nr * g.nz;
	const start = sys.cellStart;
	start.fill(0);
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) { sys.cellOf[i] = -1; continue; }
		const c = cellOfPoint(sys, sys.x[i], sys.y[i]);
		sys.cellOf[i] = c;
		start[c + 1]++;
	}
	for (let c = 0; c < nCells; c++) start[c + 1] += start[c];
	const fill = start.slice(0, nCells);
	for (let i = 0; i < n; i++) {
		const c = sys.cellOf[i];
		if (c < 0) continue;
		sys.cellIdx[fill[c]++] = i;
	}
	const support = 2 * sys.params.h;
	const s2 = support * support;
	let count = 0;
	const push = (j: number, mirror: number, dx: number, dy: number, r2: number) => {
		if (count >= sys.nbJ.length) growNeighbors(sys);
		sys.nbJ[count] = j;
		sys.nbM[count] = mirror;
		sys.nbDx[count] = dx;
		sys.nbDy[count] = dy;
		sys.nbR[count] = Math.sqrt(r2);
		count++;
	};
	for (let i = 0; i < n; i++) {
		sys.nbStart[i] = count;
		const c = sys.cellOf[i];
		if (c < 0) continue;
		const ri = sys.x[i];
		const zi = sys.y[i];
		const cr = c % g.nr;
		const cz = (c - cr) / g.nr;
		for (let dcz = -1; dcz <= 1; dcz++) {
			const z = cz + dcz;
			if (z < 0 || z >= g.nz) continue;
			for (let dcr = -1; dcr <= 1; dcr++) {
				const r = cr + dcr;
				if (r < 0 || r >= g.nr) continue;
				const cell = z * g.nr + r;
				for (let k = start[cell]; k < start[cell + 1]; k++) {
					const j = sys.cellIdx[k];
					if (j === i) continue;
					const dx = ri - sys.x[j];
					const dy = zi - sys.y[j];
					const r2 = dx * dx + dy * dy;
					if (r2 < s2) push(j, 0, dx, dy, r2);
				}
			}
			// 軸の近く: 映した粒子（−r_j, z_j）。セルは r の向きの最初の 2 列だけ見ればよい
			if (ri < support) {
				for (let r = 0; r <= 1 && r < g.nr; r++) {
					const cell = z * g.nr + r;
					for (let k = start[cell]; k < start[cell + 1]; k++) {
						const j = sys.cellIdx[k];
						const dx = ri + sys.x[j];
						const dy = zi - sys.y[j];
						const r2 = dx * dx + dy * dy;
						if (r2 < s2 && dx > 0) push(j, 1, dx, dy, r2);
					}
				}
			}
		}
	}
	sys.nbStart[n] = count;
}

/** 人工応力（Monaghan 2000）。r–z 面の主応力のうち引張りのものだけ −ε σ にする（ここでは Pa のまま。使う側で ρη で割る） */
function artificialStress(sys: AxiSystem, i: number): void {
	const eps = sys.params.artEps;
	if (eps <= 0) {
		sys.rxx[i] = 0; sys.ryy[i] = 0; sys.rxy[i] = 0;
		return;
	}
	const p = sys.p[i];
	const txx = sys.sxx[i] - p;
	const tyy = sys.syy[i] - p;
	const txy = sys.sxy[i];
	const th = 0.5 * Math.atan2(2 * txy, txx - tyy);
	const c = Math.cos(th);
	const s = Math.sin(th);
	const s1 = c * c * txx + 2 * c * s * txy + s * s * tyy;
	const s2 = s * s * txx - 2 * c * s * txy + c * c * tyy;
	const r1 = s1 > 0 ? -eps * s1 : 0;
	const r2 = s2 > 0 ? -eps * s2 : 0;
	sys.rxx[i] = c * c * r1 + s * s * r2;
	sys.ryy[i] = s * s * r1 + c * c * r2;
	sys.rxy[i] = c * s * (r1 - r2);
}

export type AxiStep = 'ok' | 'diverged';

/** 粒子の r（軸のすぐそばでは面密度とフープの項が大きくなりすぎないよう、dx/4 を下限にする） */
function rEff(sys: AxiSystem, i: number): number {
	return Math.max(sys.x[i], 0.25 * sys.params.dx);
}

/**
 * 1 ステップ進める。順番は平面の固体と同じ（密度・内部エネルギー・応力を今の速さで進め → 加速度 → 速さ → 位置）。
 * 押さえの粒子は動かさないが、応力は進める
 */
export function stepAxi(sys: AxiSystem): AxiStep {
	const { params, n } = sys;
	const { dt, h, materials } = params;
	buildAxiNeighbors(sys);
	const eta2 = 0.01 * h * h;
	const wRef = kernelW(params.dx, h);
	const TWO_PI = 2 * Math.PI;

	// 速さの勾配、密度と内部エネルギーの変化
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const mi = materials[sys.mat[i]];
		// 速さの勾配とエネルギーの仕事は、偏差応力を進める粒子（下の更新と同じ条件）だけ数える
		const strong = carriesDeviatoric(mi, sys.dmg[i]);
		let div = 0; let lxx = 0; let lxy = 0; let lyx = 0; let lyy = 0;
		// エネルギーの式に使う、相手の質量で重みを付けた和（同じ体と、別の体）
		let wSame = 0; let wCross = 0; let mxx = 0; let mxy = 0; let myx = 0; let myy = 0;
		for (let k = sys.nbStart[i]; k < sys.nbStart[i + 1]; k++) {
			const j = sys.nbJ[k];
			const r = sys.nbR[k];
			if (r <= 0) continue;
			const dw = kernelDW(r, h) / r;
			const gx = dw * sys.nbDx[k];
			const gy = dw * sys.nbDy[k];
			const vol = sys.mass[j] / (TWO_PI * rEff(sys, j) * sys.rho[j]);
			const vjx = sys.nbM[k] === 1 ? -sys.vx[j] : sys.vx[j];
			const dvx = sys.vx[i] - vjx;
			const dvy = sys.vy[i] - sys.vy[j];
			div += vol * (dvx * gx + dvy * gy);
			// エネルギーの式の r の速さの差。映した粒子の組は、運動の式の r の行が「P̃_j − P_i」の形なので、
			// 映さない速さの差の符号を変えたもの（v_j − v_i）を使うと組の仕事が打ち消し合う（自分の像では 0）
			const evx = sys.nbM[k] === 1 ? sys.vx[j] - sys.vx[i] : dvx;
			const vg = evx * gx + dvy * gy;
			const mj = sys.mass[j];
			const same = materials[sys.mat[j]].body === mi.body;
			if (same) wSame += mj * vg;
			else wCross += mj * vg;
			if (strong && same) {
				lxx -= vol * dvx * gx;
				lxy -= vol * dvx * gy;
				lyx -= vol * dvy * gx;
				lyy -= vol * dvy * gy;
				mxx -= mj * evx * gx;
				mxy -= mj * evx * gy;
				myx -= mj * dvy * gx;
				myy -= mj * dvy * gy;
			}
		}
		const ri = rEff(sys, i);
		const ett = sys.vx[i] / ri;
		// ∇·v = −Σ V (v_i − v_j)·∇W + v_r / r
		const divv = -div + ett;
		sys.drho[i] = -sys.rho[i] * divv;
		sys.lxx[i] = lxx; sys.lxy[i] = lxy; sys.lyx[i] = lyx; sys.lyy[i] = lyy;
		if (mi.trackE) {
			// 内部エネルギーの変化は、運動の式と同じ重み（σ_i / (ρ_i η_i) と相手の質量 m_j）で数える。こうすると組の仕事が打ち消し合い、
			// 運動エネルギー + 内部エネルギーが保たれる。連続の式の 3 次元の発散（相手の体積 m_j / η_j）をそのまま使うと、
			// η の大きく違う組（大きく膨らんだ破片と壁など）でエネルギーが増える。別の体との組は、運動の式と同じく押す向きの圧力だけ
			// 映した粒子の組の r の速さの差は v_j − v_i（自分の像では 0）。全体の和は保つが、軸のそば（r < 2h）の粒子ごとの加熱は σ:D と少しずれる。
			// 残るのは時間の進め方の誤差で、ステップに比例して少し減る
			const etaI = TWO_PI * ri * sys.rho[i];
			const work = (sys.sxx[i] * mxx + sys.syy[i] * myy + sys.sxy[i] * (mxy + myx)) / etaI + sys.stt[i] * ett;
			const pv = -sys.p[i] * (ett - wSame / etaI) - Math.max(0, sys.p[i]) * (-wCross / etaI);
			sys.de[i] = (pv + work) / sys.rho[i];
		}
	}

	// 密度・内部エネルギー・圧力・偏差応力を進める
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const m = materials[sys.mat[i]];
		const rho = sys.rho[i] + dt * sys.drho[i];
		if (!(rho > 0) || !Number.isFinite(rho)) return 'diverged';
		sys.rho[i] = rho;
		if (m.trackE) sys.e[i] += dt * sys.de[i];
		// 相は膨らんでいる（ρ ≤ ρ0）ときだけ進め、戻さない（圧縮のあいだの、戻るエネルギーで進めないように）
		const ph = m.phaseE;
		if (ph != null && rho <= m.rho0) {
			let k = sys.phase[i];
			while (k < 3 && sys.e[i] >= ph[k]) k++;
			sys.phase[i] = k;
		}
		let p = eosPressure(m, rho, sys.e[i]);
		if (sys.dmg[i] === 0 && p < m.pFrac) {
			sys.dmg[i] = 1;
			sys.sxx[i] = 0; sys.syy[i] = 0; sys.stt[i] = 0; sys.sxy[i] = 0;
		}
		// Johnson–Cook の材料は、融けた（相 1 以上）粒子と、膨らんで（ρ ≤ ρ0）Johnson–Cook の Tm に届いた（T* = 1、降伏応力 0）粒子の強さを外し、
		// 引っ張りも持たせない。Tm は当てはめの値で融けた目安より低いので、その間を「強さ 0 で引っ張りを持つ固体」にしない
		if (sys.dmg[i] === 0 && m.jc != null && (sys.phase[i] >= 1 || (rho <= m.rho0 && jcTStar(m.jc, sys.e[i]) >= 1))) {
			sys.dmg[i] = 2;
			sys.sxx[i] = 0; sys.syy[i] = 0; sys.stt[i] = 0; sys.sxy[i] = 0;
		}
		// Steinberg–Guinan も同じ: 融けた粒子と、膨らんで融点（η で変わる）に届いた粒子の強さを外す
		const sg = m.sg;
		if (sys.dmg[i] === 0 && sg != null && (sys.phase[i] >= 1 || (rho <= m.rho0 && sg.T0 + sys.e[i] / sg.cp >= sgMeltT(sg, rho / m.rho0)))) {
			sys.dmg[i] = 2;
			sys.sxx[i] = 0; sys.syy[i] = 0; sys.stt[i] = 0; sys.sxy[i] = 0;
		}
		// JH-2: 引張の圧力は −T(1 − D) まで（砕けた粒子は引っ張りを持たない）
		const jh = m.jh2;
		if (jh != null && sys.dmg[i] === 0) p = Math.max(p, -jh.T * (1 - sys.D[i]));
		// ばらばらの粒子（破断・溶融・JH-2 で砕けた）は引っ張りを持たず、膨らむ向きでは気化の式に入ったときだけ圧力を持つ
		if (sys.dmg[i] !== 0) p = loosePressure(m, rho, sys.e[i], p);
		sys.p[i] = Math.max(m.pMin, p);
		// JH-2 で砕けた粒子（dmg 3）は、押されているあいだ砕けた強さを持つ
		if (carriesDeviatoric(m, sys.dmg[i])) {
			const exx = sys.lxx[i];
			const eyy = sys.lyy[i];
			const ett = sys.vx[i] / rEff(sys, i);
			const exy = 0.5 * (sys.lxy[i] + sys.lyx[i]);
			const w = 0.5 * (sys.lxy[i] - sys.lyx[i]);
			const tr3 = (exx + eyy + ett) / 3;
			const dxx = exx - tr3; const dyy = eyy - tr3; const dtt = ett - tr3;
			const rate = Math.sqrt(2 / 3 * (dxx * dxx + dyy * dyy + dtt * dtt + 2 * exy * exy));
			// Steinberg–Guinan はせん断弾性係数も圧力と温度で変える（ステップの初めの値。融点を越えたら 0）
			const gFac = sg != null ? sgShearFactor(sg, sys.p[i], rho / m.rho0, sys.e[i]) : 1;
			const G = m.G * gFac;
			const sxx = sys.sxx[i]; const syy = sys.syy[i]; const sxy = sys.sxy[i];
			let nxx = sxx + dt * (2 * G * dxx + 2 * w * sxy);
			let nyy = syy + dt * (2 * G * dyy - 2 * w * sxy);
			let ntt = sys.stt[i] + dt * (2 * G * dtt);
			let nxy = sxy + dt * (2 * G * exy + w * (syy - sxx));
			const eq = vonMises(nxx, nyy, ntt, nxy);
			let Y = m.Y;
			let rateStar = 1;
			let tStar = 0;
			const jc = m.jc;
			if (sg != null) {
				// ひずみ速度によらない。損傷の T* は、そのときの融点（η で変わる）までの割合
				Y = sgYield(sg, sys.ep[i], gFac);
				tStar = Math.min(1, Math.max(0, sys.e[i] / sg.cp / (sgMeltT(sg, rho / m.rho0) - sg.T0)));
				// 損傷の ε̇* は Johnson–Cook の基準 1 s⁻¹ で
				rateStar = Math.max(rate, 1);
			} else if (jh != null) {
				rateStar = Math.max(rate / jh.rate0, 1);
				Y = jh2Yield(jh, sys.p[i], rateStar, sys.D[i]);
			} else if (jc != null) {
				// 降伏応力はステップの初めの ε_p・ひずみ速度・温度で決める（陽的。硬化の接線は使わない）。
				// 圧縮のあいだの T* は、その時だけ軟化に使う値（相は戻さないが、ここは戻る）
				rateStar = Math.max(rate / jc.rate0, 1);
				tStar = jcTStar(jc, sys.e[i]);
				Y = jcYield(jc, sys.ep[i], rateStar, tStar);
			}
			let broken = false;
			if (G <= 0) {
				// 融けて G が 0: 偏差応力を持たない（上の溶融の判定に入らない圧縮中の粒子）
				nxx = 0; nyy = 0; ntt = 0; nxy = 0;
			} else if (eq > Y) {
				const f = Y / eq;
				const dep = (eq - Y) / (3 * G);
				sys.ep[i] += dep;
				nxx *= f; nyy *= f; ntt *= f; nxy *= f;
				const jf = m.jcFail;
				if (jh != null) {
					// JH-2 の損傷。P* + T* が 0 以下（引っ張り）では、塑性が出たらすぐ砕ける
					const epf = jh2FractureStrain(jh, sys.p[i]);
					sys.D[i] = epf > 0 ? Math.min(1, sys.D[i] + dep / epf) : 1;
					if (sys.D[i] >= 1 && sys.dmg[i] === 0) {
						sys.dmg[i] = 3;
						if (sys.p[i] < 0) sys.p[i] = 0;
					}
				} else if (jf != null && Y > 0) {
					// 三軸度 σ* = −p/σ_eq（戻したあとの σ_eq = σ_y）。強い圧縮（σ* < −1/3）では損傷を進めない
					const triax = -sys.p[i] / Y;
					if (triax >= -1 / 3) {
						const epsF = jcFailureStrain(jf, triax, rateStar, tStar);
						if (epsF > 0) sys.D[i] += dep / epsF;
						if (sys.D[i] >= 1) {
							sys.dmg[i] = 1;
							broken = true;
							if (sys.p[i] < 0) sys.p[i] = 0;
						}
					}
				}
			}
			if (broken) {
				sys.sxx[i] = 0; sys.syy[i] = 0; sys.stt[i] = 0; sys.sxy[i] = 0;
			} else {
				sys.sxx[i] = nxx; sys.syy[i] = nyy; sys.stt[i] = ntt; sys.sxy[i] = nxy;
			}
		}
		artificialStress(sys, i);
	}

	// 加速度
	sys.contactFz.fill(0);
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const mi = materials[sys.mat[i]];
		const ri = rEff(sys, i);
		const rhoI = sys.rho[i];
		const etaI = TWO_PI * ri * rhoI;
		const di = rhoI * etaI;
		// σ / (ρ η)
		const pxx = (sys.sxx[i] - sys.p[i]) / di;
		const pyy = (sys.syy[i] - sys.p[i]) / di;
		const pxy = sys.sxy[i] / di;
		const qxx = sys.rxx[i] / di;
		const qyy = sys.ryy[i] / di;
		const qxy = sys.rxy[i] / di;
		const pcI = Math.max(0, sys.p[i]) / di;
		const ci = mi.cWave;
		let ax = 0; let ay = 0; let cz = 0; let heat = 0;
		for (let k = sys.nbStart[i]; k < sys.nbStart[i + 1]; k++) {
			const j = sys.nbJ[k];
			const r = sys.nbR[k];
			if (r <= 0) continue;
			const mirror = sys.nbM[k] === 1;
			const rx = sys.nbDx[k];
			const ry = sys.nbDy[k];
			const dw = kernelDW(r, h) / r;
			const gx = dw * rx;
			const gy = dw * ry;
			const mj = sys.mass[j];
			const mjMat = materials[sys.mat[j]];
			const rhoJ = sys.rho[j];
			const etaJ = TWO_PI * rEff(sys, j) * rhoJ;
			const dj = rhoJ * etaJ;
			const sgn = mirror ? -1 : 1;
			// 人工粘性（近づく組だけ）
			const vjx = mirror ? -sys.vx[j] : sys.vx[j];
			const dvx = sys.vx[i] - vjx;
			const dvy = sys.vy[i] - sys.vy[j];
			const vr = dvx * rx + dvy * ry;
			let pi = 0;
			if (vr < 0) {
				const mu = h * vr / (r * r + eta2);
				const cbar = 0.5 * (ci + mjMat.cWave);
				pi = (-params.alpha * cbar * mu + params.beta * mu * mu) / (0.5 * (etaI + etaJ));
				heat += 0.5 * mj * pi * vr * dw;
			}
			if (mjMat.body === mi.body) {
				// 実の粒子: P_i + P_j。映した粒子（rz の符号を変えた P̃_j）は、r の向きの式では P̃_j − P_i
				// （軸のそばの一様な応力で釣り合う）、z の向きの式では P_i + P̃_j（組の z の力が打ち消し合い、z の運動量が保たれる）
				const rzJ = sgn * sys.sxy[j] / dj;
				let rxx = sgn * pxx + (sys.sxx[j] - sys.p[j]) / dj;
				let rxy = sgn * pxy + rzJ;
				let zxy = pxy + rzJ;
				let zyy = pyy + (sys.syy[j] - sys.p[j]) / dj;
				if (params.artEps > 0) {
					const fn = Math.pow(kernelW(r, h) / wRef, params.artN);
					const qrzJ = sgn * sys.rxy[j] / dj;
					rxx += (sgn * qxx + sys.rxx[j] / dj) * fn;
					rxy += (sgn * qxy + qrzJ) * fn;
					zxy += (qxy + qrzJ) * fn;
					zyy += (qyy + sys.ryy[j] / dj) * fn;
				}
				rxx -= pi; zyy -= pi;
				ax += mj * (rxx * gx + rxy * gy);
				ay += mj * (zxy * gx + zyy * gy);
			} else {
				// 別の体とは押す向きの圧力と人工粘性だけ（映した粒子は上と同じ分け方）。固体の側の偏差応力の法線の成分は入れない
				// （バードストライクの先の平らな鳥で −σzz を入れて比べると、真ん中の圧力の最初の山は 0.61 → 0.60 P_H でほぼ同じだった）
				const pcJ = Math.max(0, sys.p[j]) / dj;
				const qr = (mirror ? -(pcJ - pcI) : -(pcI + pcJ)) - pi;
				const qz = -(pcI + pcJ) - pi;
				const fy = mj * qz * gy;
				ax += mj * qr * gx;
				ay += fy;
				cz += fy;
			}
		}
		// フープの項 −σθθ / (ρ r)
		ax += -(sys.stt[i] - sys.p[i]) / (rhoI * ri);
		sys.ax[i] = ax;
		sys.ay[i] = ay;
		sys.contactAz[i] = cz;
		sys.contactFz[mi.body] += sys.mass[i] * cz;
		if (mi.trackE) sys.e[i] += dt * heat;
	}

	// 速さと位置
	const { r1, z0, z1 } = params.bounds;
	const vmax2 = params.vLimit * params.vLimit;
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const m = materials[sys.mat[i]];
		if (m.fixed) continue;
		let vx = sys.vx[i] + dt * sys.ax[i];
		const vy = sys.vy[i] + dt * sys.ay[i];
		let x = sys.x[i] + dt * vx;
		const y = sys.y[i] + dt * vy;
		if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(x) || !Number.isFinite(y)) return 'diverged';
		if (vx * vx + vy * vy > vmax2) return 'diverged';
		// 軸を越えたら映して戻す
		if (x < 0) { x = -x; vx = -vx; }
		sys.vx[i] = vx; sys.vy[i] = vy; sys.x[i] = x; sys.y[i] = y;
		if (x > r1 || y < z0 || y > z1) {
			if (!m.canLeave) return 'diverged';
			sys.active[i] = 0;
		}
	}
	sys.t += dt;
	sys.steps++;
	return 'ok';
}

/** z の向きの全運動量（試験用） [kg·m/s] */
export function axialMomentum(sys: AxiSystem): number {
	let pz = 0;
	for (let i = 0; i < sys.n; i++) {
		if (sys.active[i] === 0) continue;
		pz += sys.mass[i] * sys.vy[i];
	}
	return pz;
}

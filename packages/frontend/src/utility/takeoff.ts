/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[takeoff w=3000 s=15 t=5300]: 離陸と着陸の距離（Mech-Misskey で追加。mech.13）。
//
// 地上滑走（離陸）: 速度 V で積分する。W は重さ [N]、q = ½ρV²
//   dV/dt = (g/W)[T − μ_r (W − L) − D]、T = T₀ − k_T V²、L = qS C_L、D = qS(C_D0 + K C_L²)
//   s_LO = ∫₀^{V_LO} V/(dV/dt) dV、t_LO = ∫₀^{V_LO} 1/(dV/dt) dV（被積分関数は V だけの関数なので、シンプソンの公式で積分する）
//   浮揚速度 V_LO = (vlo) V_s（1.1〜1.3、既定 1.2）、失速速度 V_s = √(2W/(ρ S C_L,max))
//   J. G. Leishman, Introduction to Aerospace Flight Vehicles（Embry-Riddle Aeronautical University、離着陸の性能の章）の式 (1)〜(3)・(25)
//   地面効果（同じ章の式 (4)）は入れていない
//   滑走中は L < W とする（Leishman は摩擦が浮揚の時点で 0 になるとし、Clarkson 大学 AE429 の資料は滑走中の C_L を 0.1 以下としている）。
//   L/W = (c_l/c_l,max)(V/V_s)² なので、滑走の終わり（離陸は vlo·V_s、着陸は 1.3 V_s）で L < W となるよう
//   c_l·vlo² < c_l,max（着陸は c_l·1.3² < c_l,max）を求め、そうでなければ解かずに理由を出す（clLift）
// 空中の距離（離陸）: 引き起こしの円弧と直線の上昇
//   引き起こしは速度 V_TR = 1.15 V_s、C_L = 0.9 C_L,max の円弧。n = 0.9 × 1.15² ≈ 1.19、半径 R = V_TR²/(g(n − 1))
//   上昇角は sin θ_CL = (T − D)/W（V_TR で、C_L は水平飛行の値 W/(qS) とする）。円弧は θ_CL で終わり、高さ h_TR = R(1 − cos θ_CL)
//   (T − D)/W ≥ 1 は定常の上昇の式の外なので、空中の距離と合計は出さない（地上滑走だけ出す。noSteady）
//   上昇の C_L を W/(qS) とするのは揚力 L = W cos θ を W とみなす小角の近似で、誤差 1 − cos θ は 30° で約 13 % になる。
//   上昇角が 30° を超えるときは、障害物を円弧の 30° までに越える場合（直線の上昇を使わない）だけ空中の距離を出し、
//   そうでなければ空中の距離と合計は出さない（地上滑走だけ出す。steepClimb）
//   障害物の高さ h_OB が h_TR 以下なら円弧の途中で越える: cos θ_OB = 1 − h_OB/R、s_TR = R sin θ_OB
//   そうでなければ s_TR = R sin θ_CL、s_CL = (h_OB − h_TR)/tan θ_CL
//   R・n・円弧で越える場合の式は Clarkson 大学 AE429 の講義資料（13）で確かめた。上昇角と直線の上昇は Anderson, Aircraft Performance
//   and Design（McGraw-Hill, 1999）の形とされるもの（原典は未確認）
// 着陸の滑走: 接地速度 V_T = 1.3 V_s から止まるまで
//   dV/dt = −(g/W)[T_rev + μ (W − L) + D]。T_rev は逆噴射の大きさで、止まるまで一定とする（既定 0 = アイドルの推力を無視）
//   Leishman の同じ章の式 (46)〜(50)
// 平均の力の見積もり: Leishman の式 (23)・(49)（力を 0.7V_LO・0.7V_T で取る）。数値積分と並べて出す
//
// 単位: 既定は SI（w は質量 kg、s は m²、t・rev は N、tk は N/(m/s)²、alt は m）。units=us なら w は重さ lb、s は ft²、
//   t・rev は lbf、tk は lbf/(ft/s)²、alt は ft。換算は定義値（1 lb = 0.45359237 kg、1 ft = 0.3048 m、1 kt = 1852/3600 m/s、
//   g₀ = 9.80665 m/s²）。障害物の高さは単位によらず ft で書く（35 か 50）

import { G0, atmosphere } from '@/utility/aerospace.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 1 lb [kg]・1 lbf [N]・1 ft [m]・1 kt [m/s]（いずれも定義値から） */
export const LB_KG = 0.45359237;
export const LBF_N = LB_KG * G0;
export const FT_M = 0.3048;
export const KT_MS = 1852 / 3600;

/** 原文の長さの上限（文字） */
export const TAKEOFF_MAX_LENGTH = 400;
/** シンプソンの公式の区間の数（偶数） */
export const TAKEOFF_STEPS = 2000;
/** 計算時間の上限（ms）。ほかの MFM と同じ */
export const TAKEOFF_TIME_LIMIT_MS = 100;
/** 描く点の数（地上滑走の曲線） */
export const TAKEOFF_SAMPLES = 200;
/** 引き起こしの速度の比（V_TR/V_s）と荷重倍数 */
export const TRANSITION_SPEED_RATIO = 1.15;
export const TRANSITION_N = 1.19;
/** 接地速度の比（V_T/V_s） */
export const TOUCHDOWN_RATIO = 1.3;
/** 平均の力を取る速度の比（Leishman の式 (24)） */
export const AVERAGE_SPEED_RATIO = 0.7;
/** 障害物の高さとして書ける値 [ft]（35 は FAR Part 25、50 は Part 23 の乾いた滑走路） */
export const OBSTACLE_FT = [35, 50] as const;
export const OBSTACLE_DEFAULT_FT = 50;
/** 1 lb/ft² [N/m²]（定義値から。約 47.88） */
export const PSF_PA = LBF_N / (FT_M * FT_M);
/**
 * 翼面荷重 W/S の範囲 [N/m²]。実在の機体が入る広さにした:
 *   下は人力機（Gossamer Albatross は約 100 kg・約 45 m² で約 22 N/m²）、
 *   上は大型の旅客機（Boeing 747-8 は最大離陸質量 約 448 t・翼面積 約 554 m² で約 7,900 N/m²）に余裕を持たせた。
 *   範囲の外では、失速速度や引き起こしの半径が実在しない大きさになる（w=600000 s=0.5 で円弧の高さが数百 km）
 *   判定は単位によらずこの N/m² の境で行う
 */
export const WING_LOADING_SI = { min: 20, max: 10000 } as const;
/** 表示用の翼面荷重の範囲（SI は N/m²、US は lb/ft²。US は SI の境を換算した値で、約 0.418〜208.9 lb/ft²） */
export const WING_LOADING_RANGE = {
	si: { min: WING_LOADING_SI.min, max: WING_LOADING_SI.max },
	us: { min: WING_LOADING_SI.min / PSF_PA, max: WING_LOADING_SI.max / PSF_PA },
} as const;
/** 上昇角の上限 [°]。これを超えると小角の近似（cos θ ≈ 1）の誤差が 13 % を超えるので、直線の上昇の距離を出さない */
export const CLIMB_ANGLE_MAX_DEG = 30;

export type TakeoffMode = 'takeoff' | 'landing';
export type TakeoffUnits = 'si' | 'us';

type Spec = {
	/** 離陸の既定（defLand があれば着陸はそちら） */
	def: number;
	defLand?: number;
	min: number;
	max: number;
	/** true なら min ちょうどは許さない */
	open?: boolean;
};

/** 数の引数の名前 */
export const TAKEOFF_NUM_KEYS = ['w', 's', 't', 'tk', 'clmax', 'cl', 'cd0', 'k', 'mu', 'vlo', 'rev', 'alt'] as const;
export type TakeoffNumKey = typeof TAKEOFF_NUM_KEYS[number];
/** 文字の引数の名前 */
export const TAKEOFF_WORD_KEYS = ['mode', 'units', 'obs'] as const;

/** 離陸だけ・着陸だけで使う引数 */
export const TAKEOFF_ONLY: readonly string[] = ['t', 'tk', 'vlo', 'obs'];
export const LANDING_ONLY: readonly string[] = ['rev'];

/** 単位によらない引数の範囲 */
const COMMON = {
	clmax: { def: 1.6, defLand: 2.1, min: 0.5, max: 4 },
	// cl の上は、c_l·vlo² < c_l,max（clLift）を clmax=4・vlo=1.1 で満たせる 3 まで（4/1.1² ≈ 3.3）
	cl: { def: 0.4, defLand: 0, min: 0, max: 3 },
	cd0: { def: 0.03, defLand: 0.05, min: 0.005, max: 0.5 },
	k: { def: 0.055, min: 0, max: 0.5 },
	mu: { def: 0.02, defLand: 0.4, min: 0, max: 1 },
	vlo: { def: 1.2, min: 1.1, max: 1.3 },
} as const satisfies Record<string, Spec>;

/** SI の範囲（w は質量 kg、s m²、t・rev N、tk N/(m/s)²、alt m） */
export const TAKEOFF_RANGES_SI = {
	w: { def: 3000, defLand: 2400, min: 10, max: 600000 },
	s: { def: 15, min: 0.5, max: 1000 },
	t: { def: 5300, min: 0, max: 2e6 },
	tk: { def: 0, min: 0, max: 1000 },
	rev: { def: 0, min: 0, max: 1e6 },
	alt: { def: 0, min: 0, max: 4000 },
	...COMMON,
} as const satisfies Record<TakeoffNumKey, Spec>;

/** US の範囲（w は重さ lb、s ft²、t・rev lbf、tk lbf/(ft/s)²、alt ft）。既定は Leishman の例 1・例 2 の値 */
export const TAKEOFF_RANGES_US = {
	w: { def: 6600, defLand: 5200, min: 20, max: 1.3e6 },
	s: { def: 160, min: 5, max: 10000 },
	t: { def: 1200, min: 0, max: 450000 },
	tk: { def: 0, min: 0, max: 20 },
	rev: { def: 0, min: 0, max: 225000 },
	alt: { def: 0, min: 0, max: 13000 },
	...COMMON,
} as const satisfies Record<TakeoffNumKey, Spec>;

/** 引数の範囲（単位ごと） */
export function takeoffRanges(units: TakeoffUnits): Record<TakeoffNumKey, Spec> {
	return units === 'us' ? TAKEOFF_RANGES_US : TAKEOFF_RANGES_SI;
}

/** 書いた値を SI に直す係数（w は重さ [N] にする） */
export function toSIFactor(key: TakeoffNumKey, units: TakeoffUnits): number {
	switch (key) {
		case 'w': return units === 'us' ? LBF_N : G0;
		case 's': return units === 'us' ? FT_M * FT_M : 1;
		case 't': case 'rev': return units === 'us' ? LBF_N : 1;
		case 'tk': return units === 'us' ? LBF_N / (FT_M * FT_M) : 1;
		case 'alt': return units === 'us' ? FT_M : 1;
		default: return 1;
	}
}

export type TakeoffErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'word' // mode・units・obs の値が読めない（detail に名前）
	| 'mode' // そのモードでは使えない引数（detail に名前）
	| 'range' // 範囲の外（detail に名前）
	| 'clLift' // 滑走の終わりまでに揚力が重さ以上になる（detail に速度の比 vlo か 1.3。mode に離陸か着陸）
	| 'wingLoading' // 翼面荷重が範囲の外（detail に書いた単位での値）
	| 'noThrust' // 止まった状態で推力が転がりの抵抗以下（動き出せない）
	| 'noAccel' // 浮揚速度の前に加速が止まる（detail にそのときの速度 [m/s]）
	| 'noClimb' // 引き起こしの速度で推力が抵抗以下（上昇できない）
	| 'noStop' // 着陸で μ も逆噴射も 0（止まりきらない）
	| 'time' // 計算時間の上限
	| 'diverged'; // 数にならなかった

export class TakeoffError extends Error {
	/**
	 * units は range・wingLoading のときの単位（範囲の文をその単位で出すため）。
	 * mode は clLift のときのモード（離陸と着陸で文を分けるため。vlo=1.3 の離陸と着陸は detail が同じ）
	 */
	constructor(public code: TakeoffErrorCode, public detail = '', public units: TakeoffUnits = 'si', public mode: TakeoffMode = 'takeoff') {
		super(`takeoff: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 読んだ引数（SI に直したもの） */
export type TakeoffInput = {
	mode: TakeoffMode;
	units: TakeoffUnits;
	/** 書いた値（既定を含む。表示用、書いた単位のまま） */
	raw: Record<TakeoffNumKey, number>;
	/** 重さ [N]・翼面積 [m²]・静止推力 [N]・推力の減り k_T [N/(m/s)²]・逆噴射 [N] */
	W: number;
	S: number;
	T0: number;
	tk: number;
	rev: number;
	clmax: number;
	cl: number;
	cd0: number;
	k: number;
	mu: number;
	/** 浮揚速度の比（V_LO/V_s） */
	vlo: number;
	/** 障害物の高さ [ft] と [m] */
	obsFt: number;
	obs: number;
	/** 高度 [m] と、そこの密度 [kg/m³]（1976 年の米国標準大気） */
	alt: number;
	rho: number;
};

const ALL_KEYS: readonly string[] = [...TAKEOFF_NUM_KEYS, ...TAKEOFF_WORD_KEYS];

/** `$[takeoff …]` の中身を読む。読めなければ TakeoffError */
export function parseTakeoff(src: string): TakeoffInput {
	if (src.length > TAKEOFF_MAX_LENGTH) throw new TakeoffError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new TakeoffError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new TakeoffError('syntax');
	for (const key of a.kv.keys()) {
		if (!ALL_KEYS.includes(key)) throw new TakeoffError('option', key);
	}
	const modeRaw = a.kv.get('mode') ?? 'takeoff';
	if (modeRaw !== 'takeoff' && modeRaw !== 'landing') throw new TakeoffError('word', 'mode');
	const mode: TakeoffMode = modeRaw;
	const unitsRaw = a.kv.get('units') ?? 'si';
	if (unitsRaw !== 'si' && unitsRaw !== 'us') throw new TakeoffError('word', 'units');
	const units: TakeoffUnits = unitsRaw;
	// モードに合わない引数
	const notHere = mode === 'takeoff' ? LANDING_ONLY : TAKEOFF_ONLY;
	for (const key of a.kv.keys()) {
		if (notHere.includes(key)) throw new TakeoffError('mode', key);
	}
	let obsFt: number = OBSTACLE_DEFAULT_FT;
	const obsRaw = a.kv.get('obs');
	if (obsRaw != null) {
		const v = finiteNumber(obsRaw);
		if (v == null || !(OBSTACLE_FT as readonly number[]).includes(v)) throw new TakeoffError('word', 'obs');
		obsFt = v;
	}
	const ranges = takeoffRanges(units);
	const raw = {} as Record<TakeoffNumKey, number>;
	for (const key of TAKEOFF_NUM_KEYS) {
		const s = ranges[key];
		const str = a.kv.get(key);
		const def = mode === 'landing' && s.defLand != null ? s.defLand : s.def;
		const v = str == null ? def : finiteNumber(str);
		if (v == null) throw new TakeoffError('option', key);
		if (str != null && (v > s.max || v < s.min || (s.open === true && v === s.min))) throw new TakeoffError('range', key, units);
		raw[key] = v;
	}
	// 翼面荷重。判定は N/m² で行い（US でも同じ境）、detail は書いた単位（SI は N/m²、US は lb/ft²）
	const wlSI = raw.w * toSIFactor('w', units) / (raw.s * toSIFactor('s', units));
	if (!(wlSI >= WING_LOADING_SI.min && wlSI <= WING_LOADING_SI.max)) {
		throw new TakeoffError('wingLoading', String(units === 'us' ? wlSI / PSF_PA : wlSI), units);
	}
	// 滑走の終わりまで L < W（c_l ≥ c_l,max も含む。vlo ≥ 1.1 なので）
	const ratio = mode === 'takeoff' ? raw.vlo : TOUCHDOWN_RATIO;
	if (raw.cl * ratio * ratio >= raw.clmax) throw new TakeoffError('clLift', String(ratio), units, mode);
	const si = (key: TakeoffNumKey): number => raw[key] * toSIFactor(key, units);
	const alt = si('alt');
	const rho = atmosphere(alt)?.rho;
	if (rho == null) throw new TakeoffError('range', 'alt', units);
	return {
		mode,
		units,
		raw,
		W: si('w'),
		S: si('s'),
		T0: si('t'),
		tk: si('tk'),
		rev: si('rev'),
		clmax: raw.clmax,
		cl: raw.cl,
		cd0: raw.cd0,
		k: raw.k,
		mu: raw.mu,
		vlo: raw.vlo,
		obsFt,
		obs: obsFt * FT_M,
		alt,
		rho,
	};
}

/** 失速速度 [m/s] */
export function stallSpeed(W: number, rho: number, S: number, clmax: number): number {
	return Math.sqrt(2 * W / (rho * S * clmax));
}

/** 滑走中の力の和 [N]（離陸は前向きが正。着陸は減速の向きが正）。parseTakeoff が滑走中の L < W を確かめてある */
export function rollForce(inp: Pick<TakeoffInput, 'mode' | 'W' | 'S' | 'T0' | 'tk' | 'rev' | 'cl' | 'cd0' | 'k' | 'mu' | 'rho'>, V: number): number {
	const qS = 0.5 * inp.rho * V * V * inp.S;
	const L = qS * inp.cl;
	const D = qS * (inp.cd0 + inp.k * inp.cl * inp.cl);
	const friction = inp.mu * (inp.W - L);
	if (inp.mode === 'takeoff') return inp.T0 - inp.tk * V * V - friction - D;
	return inp.rev + friction + D;
}

export type RollPoint = {
	/** 距離 [m]・速度 [m/s]・時刻 [s] */
	s: number;
	v: number;
	t: number;
};

export type RollResult = {
	/** 滑走の距離 [m] と時間 [s] */
	distance: number;
	time: number;
	/** 描く点（TAKEOFF_SAMPLES + 1 点。距離の小さい順） */
	points: RollPoint[];
};

export type RollOptions = {
	steps?: number;
	samples?: number;
	timeLimitMs?: number;
	/** 時間を測る関数（試験で差し替える） */
	now?: () => number;
};

/**
 * 速度 0 と vEnd のあいだの ∫ V/a dV と ∫ 1/a dV をシンプソンの公式で求める。a = g F(V)/W（F > 0 を呼ぶ側で確かめる）。
 * 点は速度で等間隔に取り、距離・時刻は 0 から積み上げる（着陸は終わりから数えて距離の小さい順に並べ直す）
 */
function integrateRoll(F: (V: number) => number, W: number, vEnd: number, landing: boolean, opts: RollOptions): RollResult {
	let steps = opts.steps ?? TAKEOFF_STEPS;
	if (steps % 2 === 1) steps++;
	const samples = Math.max(2, opts.samples ?? TAKEOFF_SAMPLES);
	const timeLimit = opts.timeLimitMs ?? TAKEOFF_TIME_LIMIT_MS;
	const now = opts.now ?? (() => performance.now());
	const start = now();
	const h = vEnd / steps;
	const g = G0;
	// 速度 V での ds/dV と dt/dV
	const dsdv = (V: number): number => V * W / (g * F(V));
	const dtdv = (V: number): number => W / (g * F(V));
	// 区間 [0, V_i] の累積（2 区間ずつシンプソン。奇数番の点は台形と中点で埋める）
	const sAt = new Float64Array(steps + 1);
	const tAt = new Float64Array(steps + 1);
	for (let i = 0; i < steps; i += 2) {
		if (i % 256 === 0 && now() - start > timeLimit) throw new TakeoffError('time');
		const v0 = i * h; const v1 = v0 + h; const v2 = v0 + 2 * h;
		const s0 = dsdv(v0); const s1 = dsdv(v1); const s2 = dsdv(v2);
		const t0 = dtdv(v0); const t1 = dtdv(v1); const t2 = dtdv(v2);
		sAt[i + 2] = sAt[i] + h / 3 * (s0 + 4 * s1 + s2);
		tAt[i + 2] = tAt[i] + h / 3 * (t0 + 4 * t1 + t2);
		// 中の点は、2 次の補間の [v0, v1] の積分（(5f0 + 8f1 − f2) h/12）
		sAt[i + 1] = sAt[i] + h / 12 * (5 * s0 + 8 * s1 - s2);
		tAt[i + 1] = tAt[i] + h / 12 * (5 * t0 + 8 * t1 - t2);
	}
	const distance = sAt[steps];
	const time = tAt[steps];
	if (!Number.isFinite(distance) || !Number.isFinite(time)) throw new TakeoffError('diverged');
	const points: RollPoint[] = [];
	for (let j = 0; j <= samples; j++) {
		const i = Math.round(j * steps / samples);
		const v = i * h;
		// 離陸は 0 からの累積がそのまま距離。着陸は V_T から V まで = 全体 − [0, V] の累積
		points.push(landing
			? { s: distance - sAt[i], v, t: time - tAt[i] }
			: { s: sAt[i], v, t: tAt[i] });
	}
	if (landing) points.reverse();
	return { distance, time, points };
}

/** F(V) = 0 となる速度を [lo, hi] で 2 分法で探す（F(lo) > 0 ≥ F(hi)） */
function balanceSpeed(F: (V: number) => number, lo: number, hi: number): number {
	for (let i = 0; i < 80; i++) {
		const mid = (lo + hi) / 2;
		if (F(mid) > 0) lo = mid; else hi = mid;
	}
	return (lo + hi) / 2;
}

export type Airborne = {
	/** 引き起こしの速度 [m/s]・半径 [m]・上昇角 [rad]・円弧の終わりの高さ [m] */
	vtr: number;
	radius: number;
	climbAngle: number;
	hTransition: number;
	/** 引き起こしと上昇の水平距離 [m]。障害物を円弧の途中で越えるなら climb は 0 */
	transition: number;
	climb: number;
	/** 円弧の途中で越えたか */
	clearedInArc: boolean;
};

type AirInput = Pick<TakeoffInput, 'W' | 'S' | 'T0' | 'tk' | 'clmax' | 'cd0' | 'k' | 'rho' | 'obs'>;

/** 引き起こしの速度での上昇角の正弦 sin θ_CL = (T − D)/W。0 以下なら noClimb */
export function climbSine(inp: Omit<AirInput, 'obs'>): number {
	const vs = stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
	const vtr = TRANSITION_SPEED_RATIO * vs;
	const qS = 0.5 * inp.rho * vtr * vtr * inp.S;
	// 上昇中の C_L は水平飛行の値（W/(qS) = C_L,max/1.15²）とする
	const clClimb = inp.W / qS;
	const D = qS * (inp.cd0 + inp.k * clClimb * clClimb);
	const T = Math.max(inp.T0 - inp.tk * vtr * vtr, 0);
	const sinCl = (T - D) / inp.W;
	if (!(sinCl > 0)) throw new TakeoffError('noClimb');
	return sinCl;
}

/**
 * 空中の距離（引き起こしの円弧と直線の上昇）。
 * (T − D)/W ≥ 1 で定常の上昇の式が使えないときは null。上昇角が CLIMB_ANGLE_MAX_DEG を超えて小角の近似が成り立たないときは、
 * 障害物を円弧の CLIMB_ANGLE_MAX_DEG までに越える場合（距離が上昇角によらない）だけ返し、ほかは null
 */
export function airborne(inp: AirInput): Airborne | null {
	const sinCl = climbSine(inp);
	if (sinCl >= 1) return null;
	const climbAngle = Math.asin(sinCl);
	const steep = climbAngle * 180 / Math.PI > CLIMB_ANGLE_MAX_DEG;
	const vs = stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
	const vtr = TRANSITION_SPEED_RATIO * vs;
	const radius = vtr * vtr / (G0 * (TRANSITION_N - 1));
	const hTransition = radius * (1 - Math.cos(climbAngle));
	if (inp.obs <= (steep ? radius * (1 - Math.cos(CLIMB_ANGLE_MAX_DEG * Math.PI / 180)) : hTransition)) {
		const cosOb = 1 - inp.obs / radius;
		return { vtr, radius, climbAngle, hTransition, transition: radius * Math.sqrt(Math.max(1 - cosOb * cosOb, 0)), climb: 0, clearedInArc: true };
	}
	if (steep) return null;
	const climb = (inp.obs - hTransition) / Math.tan(climbAngle);
	return { vtr, radius, climbAngle, hTransition, transition: radius * Math.sin(climbAngle), climb, clearedInArc: false };
}

export type TakeoffResult = {
	mode: 'takeoff';
	/** 失速速度・浮揚速度 [m/s] */
	vs: number;
	vlo: number;
	/** 引き起こしの速度 [m/s]（1.15 V_s） */
	vtr: number;
	ground: RollResult;
	/** 空中の距離。定常の上昇の式の外（(T − D)/W ≥ 1）か、上昇角が CLIMB_ANGLE_MAX_DEG を超えて円弧のそこまでに障害物を越えないなら null */
	air: Airborne | null;
	/** 上昇角が CLIMB_ANGLE_MAX_DEG を超えて空中の距離を出さなかったときの上昇角 [°]。それ以外は null */
	steepDeg: number | null;
	/** 障害物までの合計 [m]。air が null なら null */
	total: number | null;
	/** 力を 0.7V_LO で平均した見積もり（Leishman の式 (23)） [m] */
	average: number;
};

export type LandingResult = {
	mode: 'landing';
	vs: number;
	/** 接地速度 [m/s] */
	vt: number;
	ground: RollResult;
	/** 力を 0.7V_T で平均した見積もり（Leishman の式 (49)） [m] */
	average: number;
};

/** 平均の力の見積もり: s = V²/(2 g F_av/W)。F_av は ratio·V での力 */
export function averageEstimate(F: (V: number) => number, W: number, V: number): number {
	return V * V * W / (2 * G0 * F(AVERAGE_SPEED_RATIO * V));
}

/** 離陸か着陸の距離を求める。解けなければ TakeoffError */
export function solveTakeoff(inp: TakeoffInput, opts: RollOptions = {}): TakeoffResult | LandingResult {
	const vs = stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
	if (!Number.isFinite(vs) || !(vs > 0)) throw new TakeoffError('diverged');
	const F = (V: number): number => rollForce(inp, V);
	if (inp.mode === 'landing') {
		if (!(F(0) > 0)) throw new TakeoffError('noStop');
		const vt = TOUCHDOWN_RATIO * vs;
		const ground = integrateRoll(F, inp.W, vt, true, opts);
		return { mode: 'landing', vs, vt, ground, average: averageEstimate(F, inp.W, vt) };
	}
	const vlo = inp.vlo * vs;
	if (!(F(0) > 0)) throw new TakeoffError('noThrust');
	// 滑走中は L < W なので F は V² の 1 次式。両端で正なら間でも正
	if (!(F(vlo) > 0)) throw new TakeoffError('noAccel', String(balanceSpeed(F, 0, vlo)));
	const ground = integrateRoll(F, inp.W, vlo, false, opts);
	const air = airborne(inp);
	const sinCl = climbSine(inp);
	const steepDeg = air == null && sinCl < 1 ? Math.asin(sinCl) * 180 / Math.PI : null;
	const total = air == null ? null : ground.distance + air.transition + air.climb;
	if (total != null && !Number.isFinite(total)) throw new TakeoffError('diverged');
	return { mode: 'takeoff', vs, vlo, vtr: TRANSITION_SPEED_RATIO * vs, ground, air, steepDeg, total, average: averageEstimate(F, inp.W, vlo) };
}

/** 距離 [m] を表示の単位（m か ft）に */
export function distanceOut(m: number, units: TakeoffUnits): number {
	return units === 'us' ? m / FT_M : m;
}

/** 速度 [m/s] を表示の単位（m/s か kt）に */
export function speedOut(ms: number, units: TakeoffUnits): number {
	return units === 'us' ? ms / KT_MS : ms;
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[takeoff …]（離陸と着陸の距離）の試験
//
// 原典の数（確かめたもの）: J. G. Leishman, Introduction to Aerospace Flight Vehicles（Embry-Riddle Aeronautical University、
//   「Takeoff & Landing Performance」の章、CC BY-NC-ND）の Check Your Understanding #1・#2。文は写さず、条件と答えの数だけを使う
//   例 1: W = 6600 lb、T = 1200 lb、S = 160 ft²、C_D = 0.03 + 0.055 C_L²、C_L,max = 1.6、滑走中の C_L = 0.4、μ_r = 0.02、海面
//         → V_stall ≈ 147.3 ft/s、V_LO = 1.2 V_stall ≈ 176.7 ft/s、0.7V_LO での L = 1164.2 lb・D = 112.9 lb・R_av = 221.6 lb、s_LO ≈ 3274 ft
//   例 2: W = 5200 lb、S = 160 ft²、C_L,max = 2.1、C_D = 0.05、L ≈ 0、μ_r = 0.4、海面
//         → V_stall ≈ 114.1 ft/s、V_T = 1.3 V_stall ≈ 148.3 ft/s、0.7V_T での D = 102.5 lb・R_av = 2182.5 lb、s_L ≈ 814.6 ft
//   原典の答えは力を 0.7V で平均した見積もり（式 (23)・(49)）。この MFM の本体は速度で数値積分するので、
//   平均の見積もり（averageEstimate）は原典の答えに 0.1 % で、数値積分は原典の答えに 1 % で合うことを確かめる
//   原典の密度は 0.002378 slug/ft³、ここでは 1976 年の米国標準大気の海面 1.225 kg/m³（0.0023769 slug/ft³）なので、0.05 % ほど違う
//
// 自分で計算した値（自己整合）: F = A − BV²（推力一定・揚力が重さ未満）の閉じた形 s = W/(2gB)·ln(A/(A − BV²)) と数値積分の一致、
//   単位の往復、空中の距離の幾何

import { describe, expect, test } from 'vitest';
import { G0 } from '@/utility/aerospace.js';
import {
	FT_M,
	KT_MS,
	LBF_N,
	LB_KG,
	OBSTACLE_FT,
	TAKEOFF_MAX_LENGTH,
	TAKEOFF_NUM_KEYS,
	TAKEOFF_RANGES_SI,
	TAKEOFF_RANGES_US,
	CLIMB_ANGLE_MAX_DEG,
	PSF_PA,
	TRANSITION_N,
	TRANSITION_SPEED_RATIO,
	TakeoffError,
	WING_LOADING_RANGE,
	WING_LOADING_SI,
	airborne,
	averageEstimate,
	distanceOut,
	parseTakeoff,
	rollForce,
	solveTakeoff,
	speedOut,
	stallSpeed,
	toSIFactor,
} from '@/utility/takeoff.js';
import type { LandingResult, TakeoffResult } from '@/utility/takeoff.js';

const EX1 = 'units=us w=6600 t=1200 s=160 cd0=0.03 k=0.055 clmax=1.6 cl=0.4 mu=0.02';
const EX2 = 'mode=landing units=us w=5200 s=160 clmax=2.1 cd0=0.05 k=0 cl=0 mu=0.4';

function errOf(src: string): { code: string; detail: string } {
	try {
		const inp = parseTakeoff(src);
		solveTakeoff(inp);
	} catch (err) {
		if (err instanceof TakeoffError) return { code: err.code, detail: err.detail };
		throw err;
	}
	return { code: 'ok', detail: '' };
}

const takeoff = (src: string): TakeoffResult => {
	const r = solveTakeoff(parseTakeoff(src));
	if (r.mode !== 'takeoff') throw new Error('mode');
	return r;
};
const landing = (src: string): LandingResult => {
	const r = solveTakeoff(parseTakeoff(src));
	if (r.mode !== 'landing') throw new Error('mode');
	return r;
};

describe('$[takeoff] の単位', () => {
	test('換算は定義値', () => {
		expect(LB_KG).toBe(0.45359237);
		expect(FT_M).toBe(0.3048);
		expect(KT_MS).toBeCloseTo(0.514444, 6);
		expect(LBF_N).toBeCloseTo(4.4482216152605, 12);
	});

	test('US と SI の往復（同じ機体を両方の単位で書くと同じ距離）', () => {
		const us = takeoff(EX1);
		const lb = 6600; const ft2 = 160; const lbf = 1200;
		// SI の w は質量 kg
		const si = takeoff(`w=${lb * LB_KG} s=${ft2 * FT_M * FT_M} t=${lbf * LBF_N} cd0=0.03 k=0.055 clmax=1.6 cl=0.4 mu=0.02`);
		expect(si.ground.distance).toBeCloseTo(us.ground.distance, 6);
		expect(si.total).toBeCloseTo(us.total ?? NaN, 6);
		expect(distanceOut(si.ground.distance, 'us')).toBeCloseTo(si.ground.distance / 0.3048, 9);
		expect(speedOut(si.vlo, 'us') * KT_MS).toBeCloseTo(si.vlo, 9);
		expect(speedOut(si.vlo, 'si')).toBe(si.vlo);
	});

	test('SI に直す係数', () => {
		expect(toSIFactor('w', 'si')).toBe(G0);
		expect(toSIFactor('w', 'us')).toBeCloseTo(LBF_N, 12);
		expect(toSIFactor('s', 'us')).toBeCloseTo(0.09290304, 12);
		expect(toSIFactor('alt', 'us')).toBe(0.3048);
		expect(toSIFactor('mu', 'us')).toBe(1);
	});
});

describe('$[takeoff] の読み方', () => {
	test('既定（SI・離陸）と着陸の既定', () => {
		const p = parseTakeoff('');
		expect(p.mode).toBe('takeoff');
		expect(p.units).toBe('si');
		expect(p.W).toBeCloseTo(3000 * G0, 9);
		expect(p.vlo).toBe(1.2);
		expect(p.obsFt).toBe(50);
		expect(p.obs).toBeCloseTo(15.24, 9);
		expect(p.rho).toBeCloseTo(1.225, 3);
		const l = parseTakeoff('mode=landing');
		expect(l.mu).toBe(0.4);
		expect(l.clmax).toBe(2.1);
		expect(l.cl).toBe(0);
		expect(l.cd0).toBe(0.05);
		expect(l.raw.w).toBe(2400);
		const u = parseTakeoff('units=us');
		expect(u.raw.w).toBe(6600);
		expect(u.W).toBeCloseTo(6600 * LBF_N, 6);
		expect(parseTakeoff('obs=35').obsFt).toBe(35);
		expect(parseTakeoff('alt=1000').rho).toBeLessThan(1.225);
	});

	test('既定の値で両方とも解ける（NaN を出さない）', () => {
		const t = takeoff('');
		if (t.air == null) throw new Error('air');
		for (const v of [t.vs, t.vlo, t.vtr, t.ground.distance, t.ground.time, t.air.transition, t.air.climb, t.total, t.average]) expect(Number.isFinite(v)).toBe(true);
		for (const p of t.ground.points) expect(Number.isFinite(p.s) && Number.isFinite(p.v) && Number.isFinite(p.t)).toBe(true);
		const l = landing('mode=landing');
		for (const p of l.ground.points) expect(Number.isFinite(p.s) && Number.isFinite(p.v)).toBe(true);
		expect(Number.isFinite(landing('units=us mode=landing').ground.distance)).toBe(true);
	});

	test('書き方のエラー', () => {
		expect(errOf('x').code).toBe('syntax');
		expect(errOf('w=1 w=2').code).toBe('syntax');
		expect(errOf('foo=1')).toEqual({ code: 'option', detail: 'foo' });
		expect(errOf('w=abc')).toEqual({ code: 'option', detail: 'w' });
		expect(errOf('mode=cruise')).toEqual({ code: 'word', detail: 'mode' });
		expect(errOf('units=metric')).toEqual({ code: 'word', detail: 'units' });
		expect(errOf('obs=40')).toEqual({ code: 'word', detail: 'obs' });
		expect(errOf('mode=landing t=1000')).toEqual({ code: 'mode', detail: 't' });
		expect(errOf('mode=landing obs=35')).toEqual({ code: 'mode', detail: 'obs' });
		expect(errOf('rev=100')).toEqual({ code: 'mode', detail: 'rev' });
		expect(errOf('cl=2 clmax=1.5')).toEqual({ code: 'clLift', detail: '1.2' });
		// 語の値は小文字だけ
		expect(errOf('mode=Landing')).toEqual({ code: 'word', detail: 'mode' });
		expect(errOf('units=US')).toEqual({ code: 'word', detail: 'units' });
		expect(errOf('a'.repeat(TAKEOFF_MAX_LENGTH + 1)).code).toBe('tooLong');
	});

	test('範囲の境（SI と US の両方、全部の数の引数）', () => {
		for (const [units, ranges] of [['si', TAKEOFF_RANGES_SI], ['us', TAKEOFF_RANGES_US]] as const) {
			for (const key of TAKEOFF_NUM_KEYS) {
				const r = ranges[key];
				const mode = key === 'rev' ? 'mode=landing ' : '';
				// c_l·vlo² < c_l,max の決まりがあるので、clmax の下限には cl=0 を、cl の上限には clmax=4 vlo=1.1 を添える。
				// 翼面荷重の決まりがあるので、w と s の端にはもう一方を添える
				const lo: Record<string, string> = units === 'si'
					? { clmax: ' cl=0', cl: ' clmax=4 vlo=1.1', w: ' s=1', s: ' w=100' }
					: { clmax: ' cl=0', cl: ' clmax=4 vlo=1.1', w: ' s=10', s: ' w=500' };
				const hi: Record<string, string> = units === 'si'
					? { clmax: ' cl=0', cl: ' clmax=4 vlo=1.1', w: ' s=1000' }
					: { clmax: ' cl=0', cl: ' clmax=4 vlo=1.1', w: ' s=10000' };
				expect(() => parseTakeoff(`${mode}units=${units} ${key}=${r.min}${lo[key] ?? ''}`)).not.toThrow();
				expect(() => parseTakeoff(`${mode}units=${units} ${key}=${r.max}${hi[key] ?? ''}`)).not.toThrow();
				expect(errOf(`${mode}units=${units} ${key}=${r.max * 1.01 + 0.01}${hi[key] ?? ''}`)).toEqual({ code: 'range', detail: key });
				if (r.min > 0) expect(errOf(`${mode}units=${units} ${key}=${r.min * 0.99}`)).toEqual({ code: 'range', detail: key });
				else expect(errOf(`${mode}units=${units} ${key}=-1`)).toEqual({ code: 'range', detail: key });
			}
		}
		expect(OBSTACLE_FT).toEqual([35, 50]);
		// 範囲のエラーは書いた単位を持つ（部品はその単位の範囲を出す）
		for (const units of ['si', 'us'] as const) {
			try {
				parseTakeoff(`units=${units} w=-1`);
			} catch (err) {
				expect(err instanceof TakeoffError && err.units).toBe(units);
			}
		}
	});
});

describe('Leishman の例 1（離陸の地上滑走）', () => {
	const r = takeoff(EX1);
	const inp = parseTakeoff(EX1);
	const ftps = (v: number) => v / FT_M;
	const lbf = (n: number) => n / LBF_N;

	test('失速速度・浮揚速度（原典 147.3・176.7 ft/s）', () => {
		expect(ftps(r.vs)).toBeCloseTo(147.3, 0);
		expect(ftps(r.vlo)).toBeCloseTo(176.7, 0);
		expect(speedOut(r.vlo, 'us')).toBeCloseTo(104.7, 0);
	});

	test('0.7V_LO の力（原典 L 1164.2 lb・D 112.9 lb・R_av 221.6 lb）', () => {
		const V = 0.7 * r.vlo;
		const qS = 0.5 * inp.rho * V * V * inp.S;
		expect(lbf(qS * 0.4)).toBeCloseTo(1164.2, -1);
		expect(lbf(qS * (0.03 + 0.055 * 0.16))).toBeCloseTo(112.9, 0);
		const Rav = 1200 - lbf(rollForce(inp, V));
		expect(Rav).toBeCloseTo(221.6, 0);
	});

	test('平均の見積もりは原典の 3274 ft に 0.1 % で合う', () => {
		expect(Math.abs(r.average / FT_M - 3274) / 3274).toBeLessThan(0.001);
	});

	test('数値積分は原典の 3274 ft に 1 % で合う（自分の計算では約 3289 ft）', () => {
		const ft = r.ground.distance / FT_M;
		expect(Math.abs(ft - 3274) / 3274).toBeLessThan(0.01);
		expect(ft).toBeGreaterThan(3274);
	});

	test('数値積分は閉じた形と一致（自己整合）', () => {
		// 推力一定・揚力 < 重さ なので F = A − BV²
		const qS1 = 0.5 * inp.rho * inp.S;
		const A = inp.T0 - inp.mu * inp.W;
		const B = qS1 * (inp.cd0 + inp.k * inp.cl * inp.cl - inp.mu * inp.cl);
		const exact = inp.W / (2 * G0 * B) * Math.log(A / (A - B * r.vlo * r.vlo));
		expect(r.ground.distance / exact).toBeCloseTo(1, 9);
		// 点は距離の順で、終わりは浮揚速度
		const pts = r.ground.points;
		expect(pts[0]).toEqual({ s: 0, v: 0, t: 0 });
		expect(pts[pts.length - 1].v).toBeCloseTo(r.vlo, 9);
		expect(pts[pts.length - 1].s).toBeCloseTo(r.ground.distance, 9);
		for (let i = 1; i < pts.length; i++) expect(pts[i].s).toBeGreaterThanOrEqual(pts[i - 1].s);
	});

	test('空中の距離の幾何（自己整合）', () => {
		const a = r.air;
		if (a == null || r.total == null) throw new Error('air');
		expect(a.vtr).toBeCloseTo(TRANSITION_SPEED_RATIO * r.vs, 9);
		expect(a.radius).toBeCloseTo(a.vtr ** 2 / (G0 * (TRANSITION_N - 1)), 6);
		// n = 0.9 × 1.15² ≈ 1.19
		expect(0.9 * 1.15 ** 2).toBeCloseTo(TRANSITION_N, 2);
		// 上昇角: sin θ = (T − D)/W（C_L = W/(qS)）
		const qS = 0.5 * inp.rho * a.vtr ** 2 * inp.S;
		const cl = inp.W / qS;
		const sin = (inp.T0 - qS * (inp.cd0 + inp.k * cl * cl)) / inp.W;
		expect(Math.sin(a.climbAngle)).toBeCloseTo(sin, 12);
		if (a.clearedInArc) {
			expect(a.climb).toBe(0);
			expect(a.radius - Math.sqrt(a.radius ** 2 - a.transition ** 2)).toBeCloseTo(inp.obs, 6);
		} else {
			expect(a.hTransition + a.climb * Math.tan(a.climbAngle)).toBeCloseTo(inp.obs, 6);
		}
		expect(r.total).toBeCloseTo(r.ground.distance + a.transition + a.climb, 9);
	});

	test('障害物 35 ft は 50 ft より短い', () => {
		expect(r.total).not.toBeNull();
		expect(takeoff(`${EX1} obs=35`).total).toBeLessThan(r.total ?? 0);
	});

	test('円弧の途中で越える場合（推力が大きい。上昇角 20° で、30° の上限の内側）', () => {
		const vtr = TRANSITION_SPEED_RATIO * stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
		const qS = 0.5 * inp.rho * vtr * vtr * inp.S;
		const clc = inp.W / qS;
		const D = qS * (inp.cd0 + inp.k * clc * clc);
		const a = airborne({ ...inp, T0: Math.sin(20 * Math.PI / 180) * inp.W + D });
		if (a == null) throw new Error('air');
		expect(a.climbAngle * 180 / Math.PI).toBeCloseTo(20, 9);
		expect(a.clearedInArc).toBe(true);
		expect(a.climb).toBe(0);
		const cos = 1 - inp.obs / a.radius;
		expect(a.transition).toBeCloseTo(a.radius * Math.sqrt(1 - cos * cos), 6);
	});
});

describe('Leishman の例 2（着陸の滑走）', () => {
	const r = landing(EX2);
	const inp = parseTakeoff(EX2);

	test('失速速度・接地速度（原典 114.1・148.3 ft/s）', () => {
		expect(r.vs / FT_M).toBeCloseTo(114.1, 0);
		expect(r.vt / FT_M).toBeCloseTo(148.3, 0);
	});

	test('0.7V_T の力（原典 D 102.5 lb・R_av 2182.5 lb）', () => {
		expect(rollForce(inp, 0.7 * r.vt) / LBF_N).toBeCloseTo(2182.5, 0);
	});

	test('平均の見積もりは原典の 814.6 ft に 0.1 % で合う', () => {
		expect(Math.abs(r.average / FT_M - 814.6) / 814.6).toBeLessThan(0.001);
	});

	test('数値積分は原典の 814.6 ft に 1 % で合う（自分の計算では約 814 ft）', () => {
		expect(Math.abs(r.ground.distance / FT_M - 814.6) / 814.6).toBeLessThan(0.01);
	});

	test('数値積分は閉じた形と一致し、点は距離の順（自己整合）', () => {
		const A = inp.mu * inp.W;
		const B = 0.5 * inp.rho * inp.S * inp.cd0;
		const exact = inp.W / (2 * G0 * B) * Math.log((A + B * r.vt * r.vt) / A);
		expect(r.ground.distance / exact).toBeCloseTo(1, 9);
		const pts = r.ground.points;
		expect(pts[0].s).toBe(0);
		expect(pts[0].v).toBeCloseTo(r.vt, 9);
		expect(pts[pts.length - 1].v).toBe(0);
		expect(pts[pts.length - 1].s).toBeCloseTo(r.ground.distance, 9);
		for (let i = 1; i < pts.length; i++) expect(pts[i].s).toBeGreaterThanOrEqual(pts[i - 1].s);
	});

	test('逆噴射で短くなる', () => {
		expect(landing(`${EX2} rev=1000`).ground.distance).toBeLessThan(r.ground.distance);
	});
});

describe('$[takeoff] の解なし', () => {
	test('静止推力が転がりの抵抗以下（動き出せない）', () => {
		// μW = 0.02 × 6600 = 132 lb
		expect(errOf('units=us w=6600 t=130').code).toBe('noThrust');
		expect(errOf('t=0').code).toBe('noThrust');
	});

	test('浮揚速度の前に加速が止まる（そのときの速度を返す）', () => {
		const e = errOf('units=us w=6600 t=300 cd0=0.2 k=0.5');
		expect(e.code).toBe('noAccel');
		const v = Number(e.detail);
		expect(Number.isFinite(v) && v > 0).toBe(true);
		const inp = parseTakeoff('units=us w=6600 t=300 cd0=0.2 k=0.5');
		expect(Math.abs(rollForce(inp, v))).toBeLessThan(1e-6 * inp.W);
		// 推力が速度で減る場合も
		expect(errOf('units=us tk=0.05').code).toBe('noAccel');
	});

	test('引き起こしの速度で推力が抵抗以下（上昇できない）', () => {
		// 地上の抵抗は小さいが、上昇の C_L での誘導抗力が大きい
		expect(errOf('units=us w=6600 t=400 cl=0 k=0.3').code).toBe('noClimb');
	});

	test('着陸で μ も逆噴射も 0', () => {
		expect(errOf('mode=landing mu=0').code).toBe('noStop');
		expect(errOf('mode=landing mu=0 rev=1000').code).toBe('ok');
	});

	test('計算時間の上限', () => {
		let t = 0;
		const now = (): number => (t += 1000);
		expect(() => solveTakeoff(parseTakeoff(''), { now })).toThrow(TakeoffError);
	});

	test('平均の見積もりの式', () => {
		// F が一定なら s = V²W/(2gF)
		expect(averageEstimate(() => 100, 1000, 10)).toBeCloseTo(100 * 1000 / (2 * G0 * 100), 12);
		expect(stallSpeed(2, 1, 1, 1)).toBe(2);
	});
});

describe('$[takeoff] の滑走中の揚力（L < W）', () => {
	// 自己整合: L/W = (c_l/c_l,max)(V/V_s)² なので、滑走の終わり（vlo·V_s・1.3 V_s）で 1 未満を求める
	test('離陸の境は c_l·vlo² = c_l,max（ちょうどはエラー）', () => {
		// 依頼の例: clmax=1.6・vlo=1.2 で cl=1.6 は V_LO で L/W = 1.44
		expect(errOf('cl=1.6 clmax=1.6')).toEqual({ code: 'clLift', detail: '1.2' });
		// 境の cl = 1.6/1.44 ≈ 1.111
		expect(errOf('cl=1.11 clmax=1.6 t=20000').code).toBe('ok');
		expect(errOf('cl=1.12 clmax=1.6').code).toBe('clLift');
		// 境ちょうど（1 × 1.2² = 1.44）
		expect(errOf('cl=1 clmax=1.44 vlo=1.2').code).toBe('clLift');
		expect(errOf('cl=1 clmax=1.44 vlo=1.1').code).not.toBe('clLift');
		expect(errOf('cl=1 clmax=1.2 vlo=1.1')).toEqual({ code: 'clLift', detail: '1.1' });
	});

	test('エラーにモードが付く（離陸と着陸で文を分ける。vlo=1.3 の離陸と着陸は detail が同じ）', () => {
		const modeOf = (src: string): string => {
			try {
				parseTakeoff(src);
			} catch (err) {
				if (err instanceof TakeoffError) return `${err.code} ${err.detail} ${err.mode}`;
			}
			return 'ok';
		};
		// 審査の例: mode=landing cl=2.1（既定 clmax=2.1）
		expect(modeOf('mode=landing cl=2.1')).toBe('clLift 1.3 landing');
		expect(modeOf('cl=1.6 clmax=1.6 vlo=1.3')).toBe('clLift 1.3 takeoff');
	});

	test('cl を書かずに clmax だけ小さくしても clLift（既定の cl=0.4）', () => {
		// 0.4 × 1.2² = 0.576 > 0.5。文言は「cl が clmax に対して大きく…」なので clmax も見るよう伝わる
		expect(errOf('clmax=0.5')).toEqual({ code: 'clLift', detail: '1.2' });
		// 0.4 × 1.1² = 0.484 < 0.5 なら通る
		expect(errOf('clmax=0.5 vlo=1.1').code).not.toBe('clLift');
		// 着陸の既定は cl=0 なので clmax だけでは出ない
		expect(errOf('mode=landing clmax=0.5').code).not.toBe('clLift');
	});

	test('着陸の境は c_l·1.3² = c_l,max', () => {
		// clmax=2.1 → 境の cl = 2.1/1.69 ≈ 1.243
		expect(errOf('mode=landing cl=1.24').code).toBe('ok');
		expect(errOf('mode=landing cl=1.25')).toEqual({ code: 'clLift', detail: '1.3' });
		expect(errOf('mode=landing cl=1 clmax=1.69').code).toBe('clLift');
	});

	test('境の近くでも摩擦は終わりまで正で、閉じた形と一致する', () => {
		const src = 'cl=1.11 clmax=1.6 t=20000';
		const inp = parseTakeoff(src);
		const r = takeoff(src);
		const V = r.vlo;
		expect(0.5 * inp.rho * V * V * inp.S * inp.cl).toBeLessThan(inp.W);
		// F = A − BV²
		const qS1 = 0.5 * inp.rho * inp.S;
		const A = inp.T0 - inp.mu * inp.W;
		const B = qS1 * (inp.cd0 + inp.k * inp.cl * inp.cl - inp.mu * inp.cl);
		const exact = inp.W / (2 * G0 * B) * Math.log(A / (A - B * V * V));
		expect(r.ground.distance / exact).toBeCloseTo(1, 9);
	});
});

describe('$[takeoff] の上昇の式の外（(T − D)/W ≥ 1）', () => {
	test('空中の距離と合計を出さず、地上滑走は出す', () => {
		// 推力が重さより大きい（T/W ≈ 1.36）。審査で挙がった w=10 s=1000 t=2e6 は、いまは翼面荷重の範囲の外
		expect(errOf('w=10 s=1000 t=2e6').code).toBe('wingLoading');
		const r = takeoff('w=3000 s=15 t=40000');
		expect(r.air).toBeNull();
		expect(r.total).toBeNull();
		expect(Number.isFinite(r.ground.distance) && r.ground.distance > 0).toBe(true);
		expect(r.vtr).toBeCloseTo(TRANSITION_SPEED_RATIO * r.vs, 12);
		expect(airborne(parseTakeoff('w=3000 s=15 t=40000'))).toBeNull();
	});

	test('境: (T − D)/W がちょうど 1 なら null（steepDeg も null）、少し下は 30° を超えるので null で steepDeg を返す', () => {
		const inp = parseTakeoff('');
		const vtr = TRANSITION_SPEED_RATIO * stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
		const qS = 0.5 * inp.rho * vtr * vtr * inp.S;
		const cl = inp.W / qS;
		const D = qS * (inp.cd0 + inp.k * cl * cl);
		expect(airborne({ ...inp, T0: inp.W + D })).toBeNull();
		const r1 = solveTakeoff({ ...inp, T0: inp.W + D });
		if (r1.mode !== 'takeoff') throw new Error('mode');
		expect(r1.steepDeg).toBeNull();
		// 少し下は、障害物を円弧の 30° までに越えない軽い機体で見る（D/W は翼面荷重によらない）
		const light = parseTakeoff('w=100');
		const T0 = (0.999 + D / inp.W) * light.W;
		expect(airborne({ ...light, T0 })).toBeNull();
		const r2 = solveTakeoff({ ...light, T0 });
		if (r2.mode !== 'takeoff') throw new Error('mode');
		expect(r2.steepDeg ?? 0).toBeCloseTo(Math.asin(0.999) * 180 / Math.PI, 6);
	});
});

describe('$[takeoff] の上昇角の上限（30°）', () => {
	// 自己整合: sin θ = (T − D)/W を T0 で決め、30° の両側で空中の距離を出すかを見る
	// 障害物（50 ft）を円弧の 30° までに越えると上昇角によらず距離が出るので、越えない軽い機体（円弧の 30° で約 6 m）で見る
	const inp = parseTakeoff('w=100');
	const vtr = TRANSITION_SPEED_RATIO * stallSpeed(inp.W, inp.rho, inp.S, inp.clmax);
	const qS = 0.5 * inp.rho * vtr * vtr * inp.S;
	const clc = inp.W / qS;
	const D = qS * (inp.cd0 + inp.k * clc * clc);

	test('上限は 30°（1 − cos 30° ≈ 13 %）', () => {
		expect(CLIMB_ANGLE_MAX_DEG).toBe(30);
		expect(1 - Math.cos(30 * Math.PI / 180)).toBeCloseTo(0.134, 3);
	});

	test('境: 30° の少し下は出し、少し上は null', () => {
		const sin29 = Math.sin(29.99 * Math.PI / 180);
		const sin30 = Math.sin(30.01 * Math.PI / 180);
		const a = airborne({ ...inp, T0: sin29 * inp.W + D });
		if (a == null) throw new Error('air');
		expect(a.climbAngle * 180 / Math.PI).toBeCloseTo(29.99, 6);
		expect(airborne({ ...inp, T0: sin30 * inp.W + D })).toBeNull();
	});

	test('w=100 t=1000 は上昇角 約 68° で、地上滑走だけ出して角度を返す', () => {
		// D/W は翼面荷重によらず同じなので、T/W を w=3000 t=30000 と同じにすれば上昇角も同じ
		const r = takeoff('w=100 t=1000');
		expect(r.air).toBeNull();
		expect(r.total).toBeNull();
		expect(r.steepDeg).not.toBeNull();
		expect(r.steepDeg ?? 0).toBeGreaterThan(67);
		expect(r.steepDeg ?? 0).toBeLessThan(69);
		expect(Number.isFinite(r.ground.distance) && r.ground.distance > 0).toBe(true);
	});

	test('t=30000 も上昇角は約 68° だが、障害物を円弧の途中で越えるので合計を出す', () => {
		const r = takeoff('t=30000');
		if (r.air == null) throw new Error('air');
		expect(r.air.clearedInArc).toBe(true);
		expect(r.air.climbAngle * 180 / Math.PI).toBeCloseTo(takeoff('w=100 t=1000').steepDeg!, 9);
		expect(r.total).toBeCloseTo(r.ground.distance + r.air.transition, 9);
		expect(r.steepDeg).toBeNull();
	});

	test('(T − D)/W ≥ 1 は steepDeg が null（noSteady の文）、ふつうの離陸も null', () => {
		expect(takeoff('w=3000 s=15 t=40000').steepDeg).toBeNull();
		expect(takeoff('').steepDeg).toBeNull();
		expect(takeoff(EX1).steepDeg).toBeNull();
	});
});

describe('$[takeoff] の翼面荷重', () => {
	test('範囲の外はエラー（値は書いた単位）', () => {
		const e = errOf('w=600000 s=0.5');
		expect(e.code).toBe('wingLoading');
		expect(Number(e.detail)).toBeCloseTo(600000 * G0 / 0.5, 3);
		expect(errOf('w=10 s=1000').code).toBe('wingLoading');
		expect(errOf('units=us w=6600 s=5').code).toBe('wingLoading');
		expect(errOf('units=us w=20 s=10000').code).toBe('wingLoading');
		let units = '';
		try {
			parseTakeoff('units=us w=6600 s=5');
		} catch (err) {
			if (err instanceof TakeoffError) units = err.units;
		}
		expect(units).toBe('us');
	});

	test('境（SI 20〜10,000 N/m²、US はその換算で約 0.418〜208.9 lb/ft²）', () => {
		expect(WING_LOADING_SI).toEqual({ min: 20, max: 10000 });
		expect(WING_LOADING_RANGE.si).toEqual({ min: 20, max: 10000 });
		// 1 lb/ft² = 4.4482216152605 N / 0.09290304 m² ≈ 47.880259 N/m²（定義値からの自己整合）
		expect(PSF_PA).toBeCloseTo(47.880259, 5);
		expect(WING_LOADING_RANGE.us.min).toBeCloseTo(20 / 47.880259, 6);
		expect(WING_LOADING_RANGE.us.max).toBeCloseTo(10000 / 47.880259, 4);
		// SI: W/S = m·g₀/s（境ちょうどは丸めの誤差があるので、少し内側と少し外側で確かめる。w の下限 10 kg があるので下は s=5）
		expect(() => parseTakeoff(`w=${20.01 * 5 / G0} s=5`)).not.toThrow();
		expect(errOf(`w=${19.99 * 5 / G0} s=5`).code).toBe('wingLoading');
		expect(() => parseTakeoff(`w=${9999 / G0} s=1`)).not.toThrow();
		expect(errOf(`w=${10001 / G0} s=1`).code).toBe('wingLoading');
		// US: s=100 で W/S = w/100 lb/ft²。境は 0.4177・208.85 lb/ft²（SI と同じ境）
		expect(() => parseTakeoff('units=us w=41.8 s=100')).not.toThrow();
		expect(errOf('units=us w=41.7 s=100').code).toBe('wingLoading');
		expect(() => parseTakeoff('units=us w=20885 s=100')).not.toThrow();
		expect(errOf('units=us w=20886 s=100').code).toBe('wingLoading');
		// 以前の US の境（0.4・200 lb/ft²）の外側と内側: 0.41 lb/ft² ≈ 19.6 N/m² は外、205 lb/ft² ≈ 9,815 N/m² は中
		expect(errOf('units=us w=41 s=100').code).toBe('wingLoading');
		expect(() => parseTakeoff('units=us w=20500 s=100')).not.toThrow();
	});

	test('SI と US で同じ機体なら判定が同じ（境の両側）', () => {
		// 自己整合: SI で m = (W/S)·s/g₀ [kg]、US で w = (W/S)·s'/PSF_PA [lb]（s' = s/0.3048² ft²）
		for (const wl of [19.9, 20.1, 9990, 10010]) {
			const sSI = 10;
			const sUS = sSI / (FT_M * FT_M);
			const si = errOf(`w=${wl * sSI / G0} s=${sSI}`).code === 'wingLoading';
			const us = errOf(`units=us w=${wl * sUS / PSF_PA} s=${sUS}`).code === 'wingLoading';
			expect(us).toBe(si);
			expect(si).toBe(wl < 20 || wl > 10000);
		}
	});

	test('US のエラーの値は lb/ft²', () => {
		const e = errOf('units=us w=6600 s=5');
		expect(Number(e.detail)).toBeCloseTo(6600 / 5, 9);
	});

	test('Leishman の例 1・2 と工房の例は範囲の中（41.25・32.5 lb/ft²、約 1,961 N/m²）', () => {
		expect(errOf(EX1).code).toBe('ok');
		expect(errOf(EX2).code).toBe('ok');
		expect(errOf('w=3000 s=15 t=5300').code).toBe('ok');
		expect(errOf('mode=landing').code).toBe('ok');
		expect(errOf('units=us').code).toBe('ok');
	});
});

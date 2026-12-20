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
	TRANSITION_N,
	TRANSITION_SPEED_RATIO,
	TakeoffError,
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
		expect(si.total).toBeCloseTo(us.total, 6);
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
		for (const v of [t.vs, t.vlo, t.ground.distance, t.ground.time, t.air.transition, t.air.climb, t.total, t.average]) expect(Number.isFinite(v)).toBe(true);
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
		expect(errOf('cl=2 clmax=1.5').code).toBe('cl');
		expect(errOf('a'.repeat(TAKEOFF_MAX_LENGTH + 1)).code).toBe('tooLong');
	});

	test('範囲の境（SI と US の両方、全部の数の引数）', () => {
		for (const [units, ranges] of [['si', TAKEOFF_RANGES_SI], ['us', TAKEOFF_RANGES_US]] as const) {
			for (const key of TAKEOFF_NUM_KEYS) {
				const r = ranges[key];
				const mode = key === 'rev' ? 'mode=landing ' : '';
				// cl ≤ clmax の決まりがあるので、clmax の下限には cl=0 を、cl の上限には clmax=4 を添える
				const extra = key === 'clmax' ? ' cl=0' : key === 'cl' ? ' clmax=4' : '';
				expect(() => parseTakeoff(`${mode}units=${units} ${key}=${r.min}${extra}`)).not.toThrow();
				expect(() => parseTakeoff(`${mode}units=${units} ${key}=${r.max}${extra}`)).not.toThrow();
				expect(errOf(`${mode}units=${units} ${key}=${r.max * 1.01 + 0.01}${extra}`)).toEqual({ code: 'range', detail: key });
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
		expect(takeoff(`${EX1} obs=35`).total).toBeLessThan(r.total);
	});

	test('円弧の途中で越える場合（推力が大きい）', () => {
		const a = airborne({ ...inp, T0: inp.W * 0.9 });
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

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[reentry …]（再突入の減速と加熱）の試験

import { describe, expect, test } from 'vitest';
import { ATM_MAX_ALTITUDE, G0 } from '@/utility/aerospace.js';
import {
	REENTRY_EXT_SCALE,
	REENTRY_HEAT_K,
	REENTRY_RANGES,
	REENTRY_RHO0,
	REENTRY_SAMPLES,
	ReentryError,
	SUTTON_GRAVES_K,
	allenEggers,
	analyticPeakAbove,
	parseReentry,
	reentryDensity,
	reentryGravity,
	solveReentry,
	suttonGravesSI,
} from '@/utility/reentry.js';

const DEG = Math.PI / 180;

function errCode(src: string): string {
	try {
		parseReentry(src);
	} catch (err) {
		if (err instanceof ReentryError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('$[reentry] の読み方', () => {
	test('既定と単位', () => {
		const p = parseReentry('');
		expect(p.v).toBe(7800);
		expect(p.gammaDeg).toBe(5);
		expect(p.beta).toBe(300);
		expect(p.rn).toBe(1);
		expect(p.h0).toBe(120000);
		expect(p.ld).toBe(0);
		expect(p.H).toBe(7200);
		const q = parseReentry('v=7 gamma=30 beta=500 rn=0.5 h0=100 ld=0.3 H=7');
		expect(q.v).toBe(7000);
		expect(q.gamma).toBeCloseTo(30 * DEG, 12);
		expect(q.h0).toBe(100000);
		expect(q.H).toBe(7000);
	});

	test('m・cd・A の組から β', () => {
		const p = parseReentry('m=5000 cd=1.3 A=12');
		expect(p.beta).toBeCloseTo(5000 / (1.3 * 12), 10);
		expect(errCode('m=5000 cd=1.3')).toBe('mass');
		expect(errCode('m=5000 cd=1.3 A=12 beta=300')).toBe('mass');
		expect(errCode('m=1 cd=1 A=1')).toBe('betaRange');
	});

	test('範囲の外・知らない名前・読めない値は読めない', () => {
		expect(errCode('v=12.1')).toBe('range');
		expect(errCode('v=0')).toBe('range');
		expect(errCode('gamma=0.5')).toBe('range');
		expect(errCode('gamma=91')).toBe('range');
		expect(errCode('beta=9')).toBe('range');
		expect(errCode('beta=10001')).toBe('range');
		expect(errCode('rn=0')).toBe('range');
		expect(errCode('ld=-1')).toBe('range');
		expect(errCode('H=0')).toBe('range');
		expect(errCode('h0=300')).toBe('range');
		expect(errCode('foo=1')).toBe('option');
		expect(errCode('v=abc')).toBe('option');
		expect(errCode('v=7 v=8')).toBe('syntax');
		expect(errCode('7')).toBe('syntax');
		expect(errCode(`v=7 ${'x'.repeat(500)}`)).toBe('tooLong');
		// 境目は読める
		expect(errCode('v=12 gamma=1 beta=10')).toBe('ok');
		expect(errCode('gamma=90 beta=10000')).toBe('ok');
	});

	test('ノーズ半径 rn は 0.01 m 以上（閉区間）', () => {
		// 0 に近いと √(ρ/r_n) があふれて加熱率が Infinity になるので、範囲の外にする
		expect(errCode('rn=1e-320')).toBe('range');
		expect(errCode('rn=0.005')).toBe('range');
		expect(errCode('rn=0.01')).toBe('ok');
		expect(errCode('rn=100')).toBe('ok');
		expect(errCode('rn=100.1')).toBe('range');
		// 閉区間なので、文は rangeOpen ではなく range で出る
		const rn: { min: number; open?: boolean } = REENTRY_RANGES.rn;
		expect(rn.min).toBe(0.01);
		expect(rn.open).not.toBe(true);
		// 下限ちょうどで最大加熱率が有限
		const r = solveReentry(parseReentry('rn=0.01'), { timeLimitMs: 10000 });
		expect(Number.isFinite(r.maxHeat.q)).toBe(true);
		expect(r.maxHeat.q).toBeGreaterThan(0);
		const ae = allenEggers(7800, 5 * DEG, 300, 7200, 0.01);
		expect(Number.isFinite(ae.maxHeat)).toBe(true);
	});
});

describe('解析解（Allen–Eggers）', () => {
	test('最大減速度 V_E²sinθ/(2eH)', () => {
		const ae = allenEggers(7000, 30 * DEG, 500, 7200, 1);
		expect(ae.maxDecel / G0).toBeCloseTo(63.8, 1);
		expect(Math.abs(ae.maxDecel / G0 - 63.8)).toBeLessThanOrEqual(0.1);
		expect(ae.vMaxDecel).toBeCloseTo(7000 * Math.exp(-0.5), 6);
	});

	test('最大減速度の高度 y_m = H ln(ρ0 H/(β sinθ))', () => {
		expect(REENTRY_RHO0).toBe(1.225);
		const a = allenEggers(7000, 30 * DEG, 500, 7200, 1);
		expect(Math.abs(a.yMaxDecel / 1000 - 25.7)).toBeLessThanOrEqual(0.1);
		const b = allenEggers(7000, 30 * DEG, 100, 7200, 1);
		expect(Math.abs(b.yMaxDecel / 1000 - 37.2)).toBeLessThanOrEqual(0.1);
		// 最大の点で減速度の式と一致し、前後より大きい
		expect(a.at(a.yMaxDecel).a).toBeCloseTo(a.maxDecel, 6);
		expect(a.at(a.yMaxDecel + 500).a).toBeLessThan(a.maxDecel);
		expect(a.at(a.yMaxDecel - 500).a).toBeLessThan(a.maxDecel);
	});

	test('y_m ≤ 0 なら海面の値', () => {
		// ρ0 H/(β sinθ) = 8820/10000 < 1
		const ae = allenEggers(7000, 90 * DEG, 10000, 7200, 1);
		expect(ae.yMaxDecel).toBe(0);
		const v0 = 7000 * Math.exp(-0.441);
		expect(ae.vMaxDecel).toBeCloseTo(v0, 6);
		expect(ae.maxDecel).toBeCloseTo(1.225 * v0 * v0 / 20000, 6);
		// 式どおりの値（e を使う方）より小さい
		expect(ae.maxDecel).toBeLessThan(7000 ** 2 / (2 * Math.E * 7200));
	});

	test('最大加熱率は u = 1/3（速度 V_E e^(−1/6)）', () => {
		const ae = allenEggers(7000, 30 * DEG, 500, 7200, 1);
		expect(ae.vMaxHeat).toBeCloseTo(7000 * Math.exp(-1 / 6), 6);
		expect(ae.at(ae.yMaxHeat + 300).q).toBeLessThan(ae.maxHeat);
		expect(ae.at(ae.yMaxHeat - 300).q).toBeLessThan(ae.maxHeat);
	});

	test('最大点が入口の高度より上なら、その値は文に出さない', () => {
		// β が小さく H が大きいと y_m = 237 km・最大加熱の高度 259 km で、h0 = 120 km より上
		const p = parseReentry('v=7.8 gamma=1 beta=10 H=20');
		const ae = allenEggers(p.v, p.gamma, p.beta, p.H, p.rn);
		expect(Math.abs(ae.yMaxDecel / 1000 - 237)).toBeLessThanOrEqual(1);
		expect(Math.abs(ae.yMaxHeat / 1000 - 259)).toBeLessThanOrEqual(1);
		expect(analyticPeakAbove(ae, p.h0)).toEqual({ decel: true, heat: true });
		// 2 つは別々に判定する（最大加熱率の点だけが上なら、最大減速度は出す）
		expect(analyticPeakAbove({ yMaxDecel: 115000, yMaxHeat: 123000 }, 120000)).toEqual({ decel: false, heat: true });
		expect(analyticPeakAbove({ yMaxDecel: 130000, yMaxHeat: 50000 }, 120000)).toEqual({ decel: true, heat: false });
		// ちょうど h0 は出す
		expect(analyticPeakAbove({ yMaxDecel: 120000, yMaxHeat: 120000 }, 120000)).toEqual({ decel: false, heat: false });
		// 既定の入力は h0 より下
		const d = parseReentry('');
		expect(analyticPeakAbove(allenEggers(d.v, d.gamma, d.beta, d.H, d.rn), d.h0)).toEqual({ decel: false, heat: false });
		// y_m ≤ 0（海面で最大）のときも出す
		const sea = allenEggers(7000, 90 * DEG, 10000, 7200, 1);
		expect(sea.yMaxDecel).toBe(0);
		expect(analyticPeakAbove(sea, 120000).decel).toBe(false);
	});
});

describe('加熱の式の係数', () => {
	test('K（表の値 0.1112）からの換算が k = 1.747×10⁻⁴', () => {
		expect(SUTTON_GRAVES_K).toBe(0.1112);
		expect(Math.abs(suttonGravesSI(SUTTON_GRAVES_K) - REENTRY_HEAT_K)).toBeLessThanOrEqual(0.003e-4);
		// 式 (43) の 0.1117 からだと 1.7546×10⁻⁴（0.4 % 大きい）
		expect(Math.abs(suttonGravesSI(0.1117) - 1.7546e-4)).toBeLessThanOrEqual(0.0003e-4);
	});
});

describe('数値解の大気と重力', () => {
	test('86 km で密度が連続', () => {
		const below = reentryDensity(ATM_MAX_ALTITUDE - 1e-6);
		const at = reentryDensity(ATM_MAX_ALTITUDE);
		const above = reentryDensity(ATM_MAX_ALTITUDE + 1e-6);
		expect(Math.abs(above - below) / at).toBeLessThan(1e-6);
		// 延長の尺度高さは 6 km ほど
		expect(REENTRY_EXT_SCALE).toBeGreaterThan(5500);
		expect(REENTRY_EXT_SCALE).toBeLessThan(6500);
		// 1 km 上下の傾きもほぼ同じ（尺度高さの差が 2 % 以内）
		const hBelow = 1000 / Math.log(reentryDensity(ATM_MAX_ALTITUDE - 1000) / at);
		const hAbove = 1000 / Math.log(at / reentryDensity(ATM_MAX_ALTITUDE + 1000));
		expect(Math.abs(hBelow - hAbove) / hAbove).toBeLessThan(0.02);
	});

	test('海面と逆 2 乗の重力', () => {
		expect(reentryDensity(0)).toBeCloseTo(1.225, 3);
		expect(reentryDensity(-10)).toBe(reentryDensity(0));
		expect(reentryGravity(0)).toBe(G0);
		expect(reentryGravity(6371000)).toBeCloseTo(G0 / 4, 10);
	});
});

describe('数値解', () => {
	test('重力なし・指数大気・平らな地面・揚力なしなら解析解の V(y) に一致', () => {
		const H = 7200;
		const input = { v: 7000, gamma: 30 * DEG, beta: 500, rn: 1, h0: 120000, ld: 0 };
		const r = solveReentry(input, {
			density: h => REENTRY_RHO0 * Math.exp(-Math.max(h, 0) / H),
			gravity: () => 0,
			radius: Infinity,
			samples: 100000,
			timeLimitMs: 10000,
		});
		// 重力が無いので、海面に届く前（V(0) = 7000 e^(−17.64) ≈ 1.5×10⁻⁴ m/s）に速度がほぼ 0 になって止まる
		expect(r.stop).toBe('stopped');
		const ae = allenEggers(7000, 30 * DEG, 500, H, 1);
		let worst = 0;
		for (const p of r.points) {
			worst = Math.max(worst, Math.abs(p.v - ae.at(p.h).v) / ae.at(p.h).v);
			// 経路角は一定のまま
			expect(p.gamma).toBeCloseTo(30 * DEG, 10);
		}
		expect(worst).toBeLessThan(1e-4);
		expect(Math.abs(r.end.v - ae.at(r.end.h).v)).toBeLessThan(1e-3);
		expect(Math.abs(r.maxDecel.a - ae.maxDecel) / ae.maxDecel).toBeLessThan(1e-3);
		expect(Math.abs(r.maxDecel.h - ae.yMaxDecel)).toBeLessThan(100);
		expect(Math.abs(r.maxHeat.q - ae.maxHeat) / ae.maxHeat).toBeLessThan(1e-3);
	});

	test('同じ条件で地表に着く場合も、海面の速度が解析解に一致', () => {
		const H = 7200;
		const r = solveReentry({ v: 7000, gamma: 90 * DEG, beta: 5000, rn: 1, h0: 120000, ld: 0 }, {
			density: h => REENTRY_RHO0 * Math.exp(-Math.max(h, 0) / H),
			gravity: () => 0,
			radius: Infinity,
			timeLimitMs: 10000,
		});
		expect(r.stop).toBe('ground');
		const ae = allenEggers(7000, 90 * DEG, 5000, H, 1);
		// V(0) = 7000 e^(−0.882)
		expect(Math.abs(r.end.v - ae.at(0).v) / ae.at(0).v).toBeLessThan(1e-4);
		expect(Math.abs(r.end.v - 7000 * Math.exp(-0.882))).toBeLessThan(1);
		expect(r.end.s).toBeCloseTo(0, 6);
	});

	test('標準の設定で地表に着く。描く点は上限まで', () => {
		const r = solveReentry(parseReentry('v=7 gamma=30 beta=500'), { timeLimitMs: 10000 });
		expect(r.stop).toBe('ground');
		expect(r.end.h).toBe(0);
		expect(r.points.length).toBeLessThanOrEqual(REENTRY_SAMPLES);
		expect(r.points).toContain(r.maxDecel);
		expect(r.points).toContain(r.maxHeat);
		expect(r.points[r.points.length - 1]).toBe(r.end);
		// US76 は 20〜40 km で尺度高さが 7.2 km より短いので、最大減速度は解析解より大きい
		expect(r.maxDecel.a / G0).toBeGreaterThan(63.8);
		expect(r.maxDecel.a / G0).toBeLessThan(90);
	});

	test('揚力のある浅い突入はスキップアウトで打ち切る', () => {
		const a = solveReentry(parseReentry('v=11 gamma=1 ld=1'), { timeLimitMs: 10000 });
		expect(a.stop).toBe('skip');
		expect(a.end.h).toBeGreaterThan(120000);
		// 大気に入ってから出る例（減速してから出る）
		const b = solveReentry(parseReentry('v=11 gamma=6 ld=0.3 beta=400'), { timeLimitMs: 10000 });
		expect(b.stop).toBe('skip');
		expect(b.end.v).toBeLessThan(11000);
		expect(b.maxDecel.h).toBeLessThan(80000);
	});

	test('上限で止まる', () => {
		const input = parseReentry('v=7.8 gamma=1 ld=1');
		const s = solveReentry(input, { maxSteps: 50 });
		expect(s.stop).toBe('steps');
		expect(s.steps).toBe(50);
		let clock = 0;
		const t = solveReentry(input, { now: () => (clock += 10), timeLimitMs: 100 });
		expect(t.stop).toBe('time');
		expect(t.steps).toBeLessThan(2000);
	});

	test('速度がほぼ 0 になったら止める', () => {
		// 重力なし・平らな地面・浅い角度で β が小さいと、地表に着く前に抗力で止まる
		const r = solveReentry({ v: 500, gamma: 1 * DEG, beta: 10, rn: 1, h0: 30000, ld: 0 }, {
			gravity: () => 0,
			radius: Infinity,
			timeLimitMs: 10000,
		});
		expect(r.stop).toBe('stopped');
		expect(r.end.v).toBeLessThan(1);
		expect(r.end.h).toBeGreaterThan(0);
	});

	test('間引きの点の数は 6 より少なくしない（0 で割らない）', () => {
		const input = parseReentry('');
		for (const samples of [0, 2, 5, 6]) {
			const r = solveReentry(input, { timeLimitMs: 10000, samples });
			expect(r.points.length).toBeGreaterThanOrEqual(2);
			expect(r.points.length).toBeLessThanOrEqual(6);
			for (const p of r.points) {
				expect(Number.isFinite(p.h)).toBe(true);
				expect(Number.isFinite(p.v)).toBe(true);
			}
		}
	});

	test('間引いても最大値と終わりは全部の点から取る', () => {
		for (const src of ['', 'v=11 gamma=6 ld=0.3 beta=400', 'v=7 gamma=30 beta=500']) {
			const input = parseReentry(src);
			const r = solveReentry(input, { timeLimitMs: 10000 });
			// samples を刻みの数より大きくすると、全部の点が返る
			const all = solveReentry(input, { timeLimitMs: 10000, samples: 1e9 });
			expect(all.points.length).toBe(all.steps + 1);
			expect(r.points.length).toBeLessThanOrEqual(REENTRY_SAMPLES);
			let aMax = 0; let qMax = 0;
			for (const p of all.points) { aMax = Math.max(aMax, p.a); qMax = Math.max(qMax, p.q); }
			expect(r.maxDecel.a).toBe(aMax);
			expect(r.maxHeat.q).toBe(qMax);
			expect(r.maxDecel.h).toBe(all.maxDecel.h);
			expect(r.maxHeat.h).toBe(all.maxHeat.h);
			expect(r.end.t).toBe(all.end.t);
			expect(r.end.s).toBe(all.end.s);
			expect(r.points).toContain(r.maxDecel);
			expect(r.points).toContain(r.maxHeat);
			expect(r.points[r.points.length - 1]).toBe(r.end);
		}
	});

	test('既定の入力の値（間引きの持ち方を変える前の値と 0.01 % 以内）', () => {
		const r = solveReentry(parseReentry(''), { timeLimitMs: 10000 });
		const near = (x: number, ref: number): boolean => Math.abs(x - ref) / ref <= 1e-4;
		expect(r.stop).toBe('ground');
		expect(near(r.maxDecel.a / G0, 15.30081)).toBe(true);
		expect(near(r.maxHeat.q, 1736349.3)).toBe(true);
		expect(near(r.end.t, 354.58228)).toBe(true);
		expect(near(r.end.s, 993534.39)).toBe(true);
	});
});

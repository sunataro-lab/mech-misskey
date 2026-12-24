/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[attitude …]（宇宙機の姿勢制御）の試験。
// 値の出どころ: 「計画の値」はユーザーが決めた計画の例（J 10・ωn 0.1・ζ 0.7・90° で Kp·π/2 = 0.157 N·m）。
// それ以外は、2 次系のステップ応答の式・オイラーの方程式の保存量から自分で計算した値（自己整合）

import { describe, expect, test } from 'vitest';
import {
	ATTITUDE_DT,
	ATTITUDE_FREE_RANGES,
	ATTITUDE_LAMBDA_MAX,
	ATTITUDE_MAX_LENGTH,
	ATTITUDE_SAMPLES,
	ATTITUDE_SLEW_RANGES,
	ATTITUDE_T_MAX,
	ATTITUDE_AUTO_MIN_END,
	AttitudeError,
	autoDisplayEnd,
	autoEndTime,
	boxFaces,
	boxHalfSizes,
	fastestRate,
	inertialMomentum,
	intermediateAxis,
	linearPlot,
	linearResponse,
	minMaxPick,
	parseAttitude,
	quatMul,
	quatRotate,
	rotEnergy,
	slewInitialMomentum,
	slewTorque,
	solveFree as solveFreeTimed,
	solveSlew as solveSlewTimed,
	wheelCanStop,
} from '@/utility/attitude.js';
import type { AttitudeFreeInput, AttitudeOptions, AttitudeSlewInput, Quat, Vec3 } from '@/utility/attitude.js';

// 時計を止めて解く。端末が混んでいるときに、画面用の時間の上限（100 ms）に先に当たって結果が変わらないように。上限の試験は now を渡す
const solveSlew = (input: AttitudeSlewInput, opts: AttitudeOptions = {}) => solveSlewTimed(input, { now: () => 0, ...opts });
const solveFree = (input: AttitudeFreeInput, opts: AttitudeOptions = {}) => solveFreeTimed(input, { now: () => 0, ...opts });

const DEG = Math.PI / 180;

function err(src: string): { code: string; detail: string; mode: string } {
	try {
		parseAttitude(src);
	} catch (e) {
		if (e instanceof AttitudeError) return { code: e.code, detail: e.detail, mode: e.mode };
		throw e;
	}
	return { code: 'ok', detail: '', mode: '' };
}

function slew(src: string): AttitudeSlewInput {
	const p = parseAttitude(src);
	if (p.mode !== 'slew') throw new Error('slew ではない');
	return p;
}

function free(src: string): AttitudeFreeInput {
	const p = parseAttitude(src);
	if (p.mode !== 'free') throw new Error('free ではない');
	return p;
}

/** 数値解と、飽和なしの線形の解との角の差の最大 [rad] */
function deviation(p: AttitudeSlewInput): number {
	const r = solveSlew(p);
	const f = linearResponse(p.wn, p.zeta, p.th0 - p.th, p.w0);
	let d = 0;
	for (const q of r.points) d = Math.max(d, Math.abs(q.th - (p.th + f(q.t).e)));
	return d;
}

describe('$[attitude] の読み方', () => {
	test('既定は計画の例（J 10・ωn 0.1・ζ 0.7・90°）', () => {
		const p = slew('');
		expect(p.J).toBe(10);
		expect(p.thDeg).toBe(90);
		expect(p.th).toBeCloseTo(Math.PI / 2, 14);
		expect(p.th0).toBe(0);
		expect(p.w0).toBe(0);
		expect(p.wn).toBe(0.1);
		expect(p.zeta).toBe(0.7);
		// Kp = J ωn² = 0.1、Kd = 2ζωn J = 1.4
		expect(p.Kp).toBeCloseTo(0.1, 14);
		expect(p.Kd).toBeCloseTo(1.4, 14);
		expect(p.umax).toBe(0.2);
		expect(p.hmax).toBe(2);
		expect(p.tendAuto).toBe(true);
		// 1 行で書いても同じ
		const q = slew('J=10 th=90 wn=0.1 zeta=0.7');
		expect(q.Kp).toBe(p.Kp);
		expect(q.Kd).toBe(p.Kd);
	});

	test('Kp・Kd から ωn・ζ', () => {
		const p = slew('J=10 kp=0.1 kd=1.4');
		expect(p.byGains).toBe(true);
		expect(p.wn).toBeCloseTo(0.1, 14);
		expect(p.zeta).toBeCloseTo(0.7, 14);
		// kd=0 は減衰なし
		expect(slew('kp=1 kd=0').zeta).toBe(0);
	});

	test('単位（° と °/s を rad に）と終わりの時刻', () => {
		const p = slew('th=-45 th0=30 w0=2 tend=50');
		expect(p.th).toBeCloseTo(-45 * DEG, 14);
		expect(p.th0).toBeCloseTo(30 * DEG, 14);
		expect(p.w0).toBeCloseTo(2 * DEG, 14);
		expect(p.tend).toBe(50);
		expect(p.tendAuto).toBe(false);
		expect(slew('zeta=0').tend).toBe(ATTITUDE_T_MAX);
	});

	test('終わりの時刻を書かないときは 600 s まで解き、表示は整定時間の 1.5 倍（下限 20 s）', () => {
		expect(slew('').tend).toBe(ATTITUDE_T_MAX);
		expect(autoDisplayEnd(55.18)).toBeCloseTo(82.77, 9);
		expect(autoDisplayEnd(10)).toBe(ATTITUDE_AUTO_MIN_END);
		expect(autoDisplayEnd(0)).toBe(20);
	});

	test('整定しないときの表示の終わりの目安', () => {
		// 8/(ζωn) = 114.29 s に、トルクだけの移動の時間 2√((π/2)·10/0.2) = 17.72 s を足す（自己整合）
		const t = autoEndTime({ J: 10, wn: 0.1, zeta: 0.7, dth: Math.PI / 2, umax: 0.2, hmax: 2 });
		expect(t).toBeCloseTo(8 / 0.07 + 2 * Math.sqrt(Math.PI / 2 * 10 / 0.2), 9);
		// 過減衰は遅い根 ωn(ζ − √(ζ² − 1)) で決める
		const t2 = autoEndTime({ J: 10, wn: 0.1, zeta: 2, dth: 0, umax: 0.2, hmax: 2 });
		expect(t2).toBeCloseTo(8 / (0.1 * (2 - Math.sqrt(3))), 9);
		// ホイールの上限での移動の時間のほうが長いとき: |Δθ| J/h_max = (π/2)·10/0.3 = 52.36 s
		const t3 = autoEndTime({ J: 10, wn: 1, zeta: 1, dth: Math.PI / 2, umax: 1000, hmax: 0.3 });
		expect(t3).toBeCloseTo(8 + Math.PI / 2 * 10 / 0.3, 9);
		// 20〜600 s に収め、減衰しない（ζ = 0）なら 600 s
		expect(autoEndTime({ J: 1, wn: 10, zeta: 1, dth: 0, umax: 1, hmax: 1 })).toBe(ATTITUDE_AUTO_MIN_END);
		expect(autoEndTime({ J: 1, wn: 0.001, zeta: 0.5, dth: 1, umax: 1, hmax: 1 })).toBe(ATTITUDE_T_MAX);
		expect(autoEndTime({ J: 1, wn: 1, zeta: 0, dth: 1, umax: 1, hmax: 1 })).toBe(ATTITUDE_T_MAX);
	});

	test('初めの角運動量とホイールの上限', () => {
		// w0=90 th=0（J 10）: Jθ̇₀ = 10·π/2 = 15.71 N·m·s > h_max 2（自己整合）
		const p = slew('w0=90 th=0');
		expect(slewInitialMomentum(p)).toBeCloseTo(5 * Math.PI, 12);
		expect(wheelCanStop(p)).toBe(false);
		// 向きが逆でも大きさで見る
		expect(wheelCanStop(slew('w0=-90 th=0'))).toBe(false);
		// 既定（w0 0）と、ちょうど上限（J 10・w0 = 0.2 rad/s ≈ 11.459°/s で 2 N·m·s）は止められる
		expect(wheelCanStop(slew(''))).toBe(true);
		expect(wheelCanStop({ J: 10, w0: 0.2, hmax: 2 })).toBe(true);
		expect(wheelCanStop({ J: 10, w0: 0.2 + 1e-9, hmax: 2 })).toBe(false);
	});

	test('mode=free', () => {
		const p = free('mode=free');
		expect(p.J).toEqual([1, 2, 3]);
		expect(p.w[1]).toBeCloseTo(30 * DEG, 14);
		expect(p.tend).toBe(60);
		const q = free('mode=free J1=5 J2=4 J3=3 w1=10 w2=-1 w3=0 tend=10');
		expect(q.J).toEqual([5, 4, 3]);
		expect(q.w[1]).toBeCloseTo(-DEG, 14);
		// 平板（J3 = J1 + J2）はちょうど通る
		expect(err('mode=free J1=1 J2=2 J3=3').code).toBe('ok');
	});

	test('範囲の境', () => {
		for (const [key, s] of Object.entries(ATTITUDE_SLEW_RANGES) as [string, { min: number; max: number; open?: boolean }][]) {
			// kp と kd は組で書くので、相手を添える。wn と zeta は混ぜられないので添えない
			const pair = key === 'kp' ? ' kd=1' : key === 'kd' ? ' kp=1' : '';
			const at = (v: number): string => err(`${key}=${v}${pair}`).code;
			// 上の端の Kp・Kd は固い（stiff。別の試験で見る）ので、上の端ちょうどは kp・kd 以外で見る
			if (key !== 'kp' && key !== 'kd') expect(at(s.max)).toBe('ok');
			expect(at(s.max * 1.001)).toBe('range');
			expect(at(s.min)).toBe(s.open === true ? 'range' : 'ok');
			expect(at(s.min - 1)).toBe('range');
		}
		for (const [key, s] of Object.entries(ATTITUDE_FREE_RANGES) as [string, { min: number; max: number; open?: boolean }][]) {
			const at = (v: number): { code: string; mode: string } => err(`mode=free ${key}=${v}`);
			expect(at(s.max * 1.001).code).toBe('range');
			expect(at(s.max * 1.001).mode).toBe('free');
			expect(at(s.min - 1).code).toBe('range');
		}
		expect(err('mode=free w2=90').code).toBe('ok');
		expect(err('mode=free w2=-90').code).toBe('ok');
		expect(err('w0=90').code).toBe('ok');
		expect(err('w0=-90.01').code).toBe('range');
		expect(err('th=360').code).toBe('ok');
		expect(err('th=-360').code).toBe('ok');
		expect(err('tend=600').code).toBe('ok');
		expect(err('tend=0').code).toBe('range');
		expect(err('umax=0').code).toBe('range');
		expect(err('hmax=0').code).toBe('range');
	});

	test('知らない引数・重複・書き方のエラー', () => {
		expect(err('foo=1')).toEqual({ code: 'option', detail: 'foo', mode: 'slew' });
		// 1 軸の名前を mode=free で、3 軸の名前を 1 軸で使うと、知らない名前
		expect(err('mode=free th=90')).toEqual({ code: 'option', detail: 'th', mode: 'free' });
		expect(err('J1=1')).toEqual({ code: 'option', detail: 'J1', mode: 'slew' });
		expect(err('J=abc').code).toBe('option');
		expect(err('J=10 J=20').code).toBe('syntax');
		expect(err('J=10 hello').code).toBe('syntax');
		expect(err('mode=foo').code).toBe('mode');
		expect(err('mode=slew').code).toBe('ok');
		expect(err('x'.repeat(ATTITUDE_MAX_LENGTH + 1)).code).toBe('tooLong');
		// kp・kd は組で、wn・zeta と混ぜない
		expect(err('kp=1').code).toBe('gains');
		expect(err('kd=1').code).toBe('gains');
		expect(err('kp=1 kd=1 wn=0.1').code).toBe('gains');
		expect(err('kp=1 kd=1 zeta=0.5').code).toBe('gains');
		// 三角不等式（J3 > J1 + J2）
		expect(err('mode=free J1=1 J2=1 J3=2.5').code).toBe('triangle');
	});

	test('速すぎる固有値は解かずに理由を出す', () => {
		// ζ ≤ 1 なら |λ| = ωn、ζ > 1 なら ωn(ζ + √(ζ² − 1))
		expect(fastestRate(1, 4, 2)).toBeCloseTo(2, 14);
		expect(fastestRate(1, 1, 4)).toBeCloseTo(2 + Math.sqrt(3), 14);
		// wn・zeta の範囲の端（ωn 10・ζ 5 → 99.0 1/s）は通る
		expect(10 * (5 + Math.sqrt(24))).toBeLessThan(ATTITUDE_LAMBDA_MAX);
		expect(err('wn=10 zeta=5').code).toBe('ok');
		// Kd/J = 1000 1/s は固い
		const e = err('J=1 kp=1 kd=1000');
		expect(e.code).toBe('stiff');
		expect(Number(e.detail)).toBeGreaterThan(ATTITUDE_LAMBDA_MAX);
	});
});

describe('1 軸: 線形の解析解', () => {
	test('初めの値と微分方程式を満たす（3 つの減衰の場合）', () => {
		for (const zeta of [0, 0.3, 1, 2.5]) {
			const wn = 0.7;
			const f = linearResponse(wn, zeta, -1.2, 0.4);
			const a = f(0);
			expect(a.e).toBeCloseTo(-1.2, 12);
			expect(a.de).toBeCloseTo(0.4, 12);
			// 中心差分で ė と ë を確かめる
			for (const t of [0.5, 3, 7]) {
				const h = 1e-4;
				const de = (f(t + h).e - f(t - h).e) / (2 * h);
				const dde = (f(t + h).de - f(t - h).de) / (2 * h);
				expect(f(t).de).toBeCloseTo(de, 6);
				expect(f(t).dde).toBeCloseTo(dde, 6);
			}
		}
	});

	test('ステップ応答の行き過ぎ量 e^(−ζπ/√(1−ζ²))', () => {
		// ζ 0.7 → 4.60 %（2 次系の標準の式）
		const f = linearResponse(0.1, 0.7, -1, 0);
		let peak = -Infinity;
		for (let t = 0; t < 100; t += 0.01) peak = Math.max(peak, f(t).e);
		expect(peak).toBeCloseTo(Math.exp(-0.7 * Math.PI / Math.sqrt(1 - 0.49)), 6);
	});

	test('ζ がとても大きい過減衰でも数を返す（ζ² があふれる場合）', () => {
		// kp=1e-305・kd=1e6・J=1e5 に当たる ωn 1e-155・ζ 5e155。遅い根 −ωn/(2ζ) = −1e-311 なので e はほぼ動かない
		const f = linearResponse(1e-155, 5e155, 1, 0);
		for (const t of [0, 1, 100, 1e4]) {
			const r = f(t);
			expect(Number.isFinite(r.e) && Number.isFinite(r.de) && Number.isFinite(r.dde)).toBe(true);
			expect(r.e).toBeCloseTo(1, 9);
		}
		// ζ が無限大（kp が 0 にあふれた）ときも初めの角のまま
		const g = linearResponse(1e-160, Infinity, 1, 0);
		const gr = g(10);
		expect(gr.e).toBe(1);
		expect(gr.de).toBeCloseTo(0, 12);
		expect(gr.dde).toBeCloseTo(0, 12);
		// ふつうの過減衰は前と同じ: ζ 2・ωn 1 で e(1) = 1.07735 e^(−0.26795) − 0.07735 e^(−3.73205)
		const h = linearResponse(1, 2, 1, 0);
		const r1 = -(2 - Math.sqrt(3)), r2 = -(2 + Math.sqrt(3));
		const A = -r2 / (r1 - r2);
		expect(h(1).e).toBeCloseTo(A * Math.exp(r1) + (1 - A) * Math.exp(r2), 12);
	});
});

describe('1 軸: 数値解', () => {
	test('飽和なしで線形の解析解に一致する（差 1e-9 rad 以下）', () => {
		const cases = ['', 'zeta=1', 'zeta=2 w0=5', 'zeta=0 tend=200', 'th=-120 th0=30 w0=-3 wn=0.3 zeta=0.4 umax=100 hmax=1000'];
		for (const src of cases) {
			const p = slew(src);
			const r = solveSlew(p);
			expect(r.torqueSatAt).toBeNull();
			expect(r.wheelSatAt).toBeNull();
			expect(r.stop).toBe('end');
			expect(deviation(p)).toBeLessThan(1e-9);
		}
	});

	test('計画の例: 最大トルク 0.157 N·m（Kp·π/2 = Jωn²·π/2）', () => {
		const r = solveSlew(slew(''));
		expect(r.maxTorque).toBeCloseTo(10 * 0.01 * Math.PI / 2, 12);
		expect(r.maxTorque).toBeCloseTo(0.157, 3);
		expect(r.torqueSatAt).toBeNull();
		// 2 % 整定は 4/(ζωn) = 57 s の目安の近く（自己整合: 数値解で 59.79 s）
		expect(r.settle).not.toBeNull();
		expect(r.settle!).toBeGreaterThan(50);
		expect(r.settle!).toBeLessThan(65);
		// 終わりは目標に近い
		expect(Math.abs(r.end.th - Math.PI / 2)).toBeLessThan(0.02 * Math.PI / 2);
	});

	test('トルクの飽和: u_max 0.1 N·m で頭打ちになり、線形の解から離れる', () => {
		const p = slew('umax=0.1');
		const r = solveSlew(p);
		expect(r.torqueSatAt).toBe(0);
		expect(r.maxTorque).toBeCloseTo(0.1, 12);
		for (const q of r.points) expect(Math.abs(q.u)).toBeLessThanOrEqual(0.1 + 1e-12);
		expect(deviation(p)).toBeGreaterThan(0.01);
	});

	test('ホイールの飽和: |h_w| ≤ h_max、角速度が h_max/J で頭打ちになり、線形の解から大きく離れる', () => {
		// 線形の解のホイールの最大は約 0.72 N·m·s（自己整合）なので、0.3 で飽和する
		const p = slew('hmax=0.3');
		const r = solveSlew(p);
		expect(r.wheelSatAt).not.toBeNull();
		expect(r.torqueSatAt).toBeNull();
		expect(r.maxWheel).toBeCloseTo(0.3, 9);
		for (const q of r.points) {
			expect(Math.abs(q.hw)).toBeLessThanOrEqual(0.3 + 1e-12);
			// 角運動量の和 Jθ̇ + h_w は初めの値（0）のまま
			expect(p.J * q.w + q.hw).toBeCloseTo(0, 12);
			expect(Math.abs(q.w)).toBeLessThanOrEqual(0.3 / p.J + 1e-12);
		}
		expect(deviation(p)).toBeGreaterThan(0.3);
		// それでも目標には着く
		expect(Math.abs(r.end.th - p.th)).toBeLessThan(0.02 * p.th);
	});

	test('ホイールの向き: ḣ_w = −u', () => {
		const p = slew('');
		// 正のトルクを出す時刻 0 で、ホイールの角運動量は負に増える
		const r = solveSlew(p);
		expect(r.points[0].u).toBeGreaterThan(0);
		expect(r.points[1].hw).toBeLessThan(0);
		// 上限にいて、さらに同じ向き（h_w を負に増やす u > 0）のトルクは 0
		// （θ = −180°・θ̇ = 0.2 rad/s なら uc = 0.1·(3π/2) − 1.4·0.2 = 0.191 > 0）
		const s = slewTorque(p, -Math.PI, 2 / p.J);
		expect(s.hw).toBeCloseTo(-2, 12);
		expect(s.wheelSat).toBe(true);
		expect(s.u).toBe(0);
		// 戻す向き（uc = −0.1·π/2 − 0.28 < 0）は出せる
		const s2 = slewTorque(p, Math.PI, 2 / p.J);
		expect(s2.u).toBeLessThan(0);
		expect(s2.wheelSat).toBe(false);
	});

	test('点の数と刻み', () => {
		const r = solveSlew(slew('tend=600 wn=0.01'));
		expect(r.steps).toBe(600 / ATTITUDE_DT);
		expect(r.points.length).toBeLessThanOrEqual(ATTITUDE_SAMPLES + 1);
		expect(r.end.t).toBeCloseTo(600, 9);
		for (const q of r.points) for (const v of [q.t, q.th, q.w, q.u, q.hw]) expect(Number.isFinite(v)).toBe(true);
	});

	test('時間と刻みの数の上限で止まる', () => {
		let clock = 0;
		const r = solveSlew(slew('tend=600'), { now: () => (clock += 50) });
		expect(r.stop).toBe('time');
		const r2 = solveSlew(slew('tend=600'), { maxSteps: 1000 });
		expect(r2.stop).toBe('steps');
		expect(r2.end.t).toBeCloseTo(10, 9);
	});

	test('整定しないときは null', () => {
		expect(solveSlew(slew('zeta=0 tend=100')).settle).toBeNull();
		// 書かなければ 600 s まで解き、整定しないので解いた所まで出す
		const r = solveSlew(slew('zeta=0'));
		expect(r.settle).toBeNull();
		expect(r.stop).toBe('end');
		expect(r.end.t).toBeCloseTo(600, 9);
	});

	test('書かないときの終わり: wn=10 zeta=0.7 J=1 は大きく振れてから 55.18 s で整定し、82.77 s で切る', () => {
		// u_max 0.2 N·m に対して Kp = 100 N·m/rad なので、ほぼずっとトルクが飽和し、±80° ほど振れる（自己整合: 600 s まで解いた値）。
		// 前の目安（20 s）では「整定しない」と出ていた
		const p = slew('wn=10 zeta=0.7 J=1');
		expect(p.tendAuto).toBe(true);
		const r = solveSlew(p);
		expect(r.stop).toBe('end');
		expect(r.settle).not.toBeNull();
		expect(r.settle!).toBeCloseTo(55.18, 1);
		// 整定したと言い切れたので、表示の終わりまで解いて止める（600 s までは解かない）
		expect(r.steps).toBe(Math.ceil(1.5 * r.settle! / ATTITUDE_DT - 1e-9));
		expect(r.end.t).toBeCloseTo(r.steps * ATTITUDE_DT, 9);
		// 600 s まで解いたときと同じ整定時間
		expect(solveSlew(slew('wn=10 zeta=0.7 J=1 tend=600')).settle).toBe(r.settle);
		expect(r.end.t).toBeCloseTo(Math.ceil(1.5 * r.settle! / ATTITUDE_DT - 1e-9) * ATTITUDE_DT, 9);
		expect(r.points[r.points.length - 1].t).toBe(r.end.t);
		expect(r.points.length).toBeLessThanOrEqual(ATTITUDE_SAMPLES + 1);
		expect(r.torqueSatAt).toBe(0);
		// 振れの大きさ: 目標を 77.7° 行き過ぎ、10 s を過ぎても 66.4° ほど振れている（自己整合）
		const over = Math.max(...r.points.map(q => q.th - p.th)) / DEG;
		expect(over).toBeGreaterThan(70);
		const late = Math.max(...r.points.filter(q => q.t > 10).map(q => Math.abs(q.th - p.th))) / DEG;
		expect(late).toBeGreaterThan(60);
		// 終わりは 2 % の帯（誤差の最大 90° の 2 %）の中
		expect(Math.abs(r.end.th - p.th)).toBeLessThan(0.02 * 90 * DEG);
		// tend を書けば切らない
		const r2 = solveSlew(slew('wn=10 zeta=0.7 J=1 tend=300'));
		expect(r2.end.t).toBeCloseTo(300, 9);
	});

	test('整定がはやいときは 20 s まで出す', () => {
		// zeta=1 wn=1 J=1 th=1（u_max 0.2 で飽和はするが小さい角）: 整定は 20/1.5 s より短い（自己整合）
		const r = solveSlew(slew('J=1 wn=1 zeta=1 th=1'));
		expect(r.settle).not.toBeNull();
		expect(r.settle!).toBeLessThan(20 / 1.5);
		expect(r.end.t).toBeCloseTo(20, 9);
	});

	test('書かないときは、整定したと言い切れた所で止めても、600 s まで解いたのと同じ答え', () => {
		// 整定時間は 600 s まで解いたもの（tend=600）と同じ。表示する所（points・end・最大値・飽和の時刻）は、
		// 表示の終わりを tend に書いたものと同じ（自己整合。トルクとホイールの飽和・初めの角速度・過減衰を含める）
		const cases = ['', 'J=1 wn=10 zeta=0.7', 'umax=0.01', 'hmax=0.3', 'w0=10', 'w0=11.4', 'zeta=3', 'J=1 hmax=0.05 wn=1', 'th=-30 th0=20 w0=-5 wn=1 zeta=0.3', 'th=0 w0=3 wn=0.3 zeta=1 umax=0.05 hmax=0.6'];
		for (const src of cases) {
			const r = solveSlew(slew(src));
			const full = solveSlew(slew(`${src} tend=600`));
			expect(r.settle).not.toBeNull();
			expect(r.settle).toBe(full.settle);
			expect(r.stop).toBe('end');
			expect(r.steps).toBeLessThan(ATTITUDE_T_MAX / ATTITUDE_DT);
			const cut = solveSlew(slew(`${src} tend=${r.end.t}`));
			expect(r.end).toEqual(cut.end);
			expect(r.points).toEqual(cut.points);
			expect([r.maxTorque, r.maxWheel, r.torqueSatAt, r.wheelSatAt]).toEqual([cut.maxTorque, cut.maxWheel, cut.torqueSatAt, cut.wheelSatAt]);
		}
	});

	test('書かずに整定しないときは、600 s まで解いて、減衰率からの目安で表示を切る（振動の幅は図に残す）', () => {
		// wn=10 zeta=0.01（周期 0.63 s）と wn=2 zeta=0.05（ホイールが 10.01 s で飽和）。どちらも J 10・u_max 0.2 で
		// 目安は 8/0.1 + 2√((π/2)·10/0.2) = 97.72 s（自己整合）
		for (const src of ['wn=10 zeta=0.01', 'wn=2 zeta=0.05']) {
			const p = slew(src);
			const r = solveSlew(p);
			expect(r.settle).toBeNull();
			expect(r.stop).toBe('end');
			expect(r.steps).toBe(ATTITUDE_T_MAX / ATTITUDE_DT);
			const tEst = autoEndTime({ J: p.J, wn: p.wn, zeta: p.zeta, dth: p.th - p.th0, umax: p.umax, hmax: p.hmax });
			expect(tEst).toBeCloseTo(97.72, 2);
			expect(r.end.t).toBeCloseTo(Math.ceil(tEst / ATTITUDE_DT - 1e-9) * ATTITUDE_DT, 9);
			expect(r.points[r.points.length - 1].t).toBe(r.end.t);
			// 図の点: 上限の数に収まり、時刻の順で、最初と最後を含む
			for (const k of ['angle', 'rate', 'torque', 'wheel'] as const) {
				const s = r.plot[k];
				expect(s.length).toBeLessThanOrEqual(ATTITUDE_SAMPLES + 1);
				expect(s[0][0]).toBe(0);
				expect(s[s.length - 1][0]).toBe(r.end.t);
				for (let i = 1; i < s.length; i++) expect(s[i][0]).toBeGreaterThan(s[i - 1][0]);
				for (const [t, y] of s) expect(Number.isFinite(t) && Number.isFinite(y)).toBe(true);
			}
			// 振動の幅が図の点に残る: 同じ範囲を全部の刻みで解いたもの（tend に書き、点を間引かない）と比べ、
			// 5 s ごとの区切りの最大・最小が、図の点でも出ている（区切りの端の 0.5 s は、間引きの区間がまたぐので除く）
			const ref = solveSlew(slew(`${src} tend=${r.end.t}`), { samples: 100000 }).points;
			expect(ref.length).toBe(Math.round(r.end.t / ATTITUDE_DT) + 1);
			for (let a = 0; a + 5 <= r.end.t; a += 5) {
				const inRef = ref.filter(q => q.t >= a + 0.5 && q.t <= a + 4.5).map(q => q.th);
				const inPlot = r.plot.angle.filter(([t]) => t >= a && t <= a + 5).map(([, y]) => y);
				expect(Math.max(...inPlot)).toBeGreaterThanOrEqual(Math.max(...inRef));
				expect(Math.min(...inPlot)).toBeLessThanOrEqual(Math.min(...inRef));
			}
			// 全体の最大・最小は、ちょうど同じ値
			expect(Math.max(...r.plot.angle.map(([, y]) => y))).toBe(Math.max(...ref.map(q => q.th)));
			expect(Math.min(...r.plot.rate.map(([, y]) => y))).toBe(Math.min(...ref.map(q => q.w)));
		}
		// 減衰しない（ζ = 0）なら目安も 600 s
		expect(solveSlew(slew('zeta=0')).end.t).toBeCloseTo(600, 9);
	});

	test('時間の上限で止まっても、整定して表示の終わりまで解けていれば切り、止まった知らせは出さない', () => {
		// J=10 wn=3 zeta=0.05 umax=0.2 hmax=0.3: 52.07 s で整定（表示の終わり 78.11 s）、整定したと言い切れるのは 93.68 s（自己整合）。
		// now の呼び出しは、始めと、刻みの数が 256 の倍数のとき。33 回目（8192 刻み = 81.92 s）で上限を超えたことにする
		const src = 'J=10 wn=3 zeta=0.05 umax=0.2 hmax=0.3';
		const full = solveSlew(slew(`${src} tend=600`));
		expect(full.settle!).toBeCloseTo(52.07, 9);
		const clockAt = (k: number): (() => number) => { let n = 0; return () => (n++ >= k ? 1e9 : 0); };
		const r = solveSlew(slew(src), { now: clockAt(33) });
		expect(r.steps).toBe(8192);
		expect(r.stop).toBe('end');
		expect(r.settle).toBe(full.settle);
		expect(r.end.t).toBeCloseTo(78.11, 9);
		// 表示の終わりより前で止まったら、解いた所まで出して知らせる
		const r2 = solveSlew(slew(src), { now: clockAt(25) });
		expect(r2.stop).toBe('time');
		expect(r2.end.t).toBeCloseTo(6144 * ATTITUDE_DT, 9);
		// 刻みの数の上限でも同じ
		const r3 = solveSlew(slew(src), { maxSteps: 8000 });
		expect(r3.stop).toBe('end');
		expect(r3.end.t).toBeCloseTo(78.11, 9);
		const r4 = solveSlew(slew(src), { maxSteps: 7000 });
		expect(r4.stop).toBe('steps');
		expect(r4.end.t).toBeCloseTo(70, 9);
		// 途中で止まらなければ、言い切れる 93.68 s まで解いて 78.11 s で切る
		const r5 = solveSlew(slew(src));
		expect(r5.steps).toBe(9368);
		expect(r5.end.t).toBeCloseTo(78.11, 9);
	});

	test('終わりの時刻を書いたときは、早く止めず、表示も切らない（等しい間隔の点）', () => {
		for (const src of ['tend=600', 'wn=10 zeta=0.7 J=1 tend=600', 'wn=2 zeta=0.05 tend=600', 'zeta=0 tend=100', 'tend=7.5']) {
			const p = slew(src);
			// 遅い端末でも時間の上限で切れないよう、時計を止めて解く
			const r = solveSlew(p, { now: () => 0 });
			const n = Math.ceil(p.tend / ATTITUDE_DT - 1e-9);
			expect(r.steps).toBe(n);
			expect(r.stop).toBe('end');
			expect(r.end.t).toBeCloseTo(p.tend, 9);
			const every = Math.max(1, Math.ceil(n / (ATTITUDE_SAMPLES - 1)));
			for (let i = 0; i + 1 < r.points.length - 1; i++) expect(r.points[i + 1].t - r.points[i].t).toBeCloseTo(every * ATTITUDE_DT, 9);
		}
	});

	test('初めの角運動量がホイールの上限を超えると、止められず整定しない', () => {
		const p = slew('w0=90 th=0');
		const r = solveSlew(p);
		expect(r.settle).toBeNull();
		// 機体の角速度は θ̇₀ − h_max/J より下がらない（角運動量の和は一定）
		for (const q of r.points) expect(q.w).toBeGreaterThanOrEqual(p.w0 - p.hmax / p.J - 1e-12);
		for (const q of r.points) for (const v of [q.t, q.th, q.w, q.u, q.hw]) expect(Number.isFinite(v)).toBe(true);
	});
});

describe('図の点の間引き', () => {
	test('区間ごとの最小と最大を残す', () => {
		// 少なければ全部
		expect(minMaxPick(5, 3, i => i)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(minMaxPick(0, 3, i => i)).toEqual([0]);
		// 周期 7 刻みの振動を 1000 刻み・区間 10 で: どの区間も山と谷を含む
		const v = (i: number): number => Math.sin(2 * Math.PI * i / 7);
		const idx = minMaxPick(1000, 10, v);
		expect(idx.length).toBeLessThanOrEqual(2 * 10 + 2);
		expect(idx[0]).toBe(0);
		expect(idx[idx.length - 1]).toBe(1000);
		for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
		const vals = idx.slice(1, -1).map(v);
		expect(vals.filter(x => x > 0.97).length).toBe(10);
		expect(vals.filter(x => x < -0.97).length).toBe(10);
		// 単調なら区間ごとに両端
		expect(minMaxPick(9, 2, i => i)).toEqual([0, 1, 4, 5, 8, 9]);
	});

	test('線形の解の図: 全部の刻みの最大・最小が残る', () => {
		// wn=10 zeta=0.01（周期 0.63 s）を 97.73 s まで
		const p = slew('wn=10 zeta=0.01');
		const lp = linearPlot(p, 97.73);
		const f = linearResponse(p.wn, p.zeta, p.th0 - p.th, p.w0);
		let max = -Infinity; let min = Infinity;
		for (let i = 0; i <= 9773; i++) {
			const e = f(i * ATTITUDE_DT).e;
			max = Math.max(max, p.th + e); min = Math.min(min, p.th + e);
		}
		expect(lp.angle.length).toBeLessThanOrEqual(ATTITUDE_SAMPLES + 1);
		expect(Math.max(...lp.angle.map(([, y]) => y))).toBe(max);
		expect(Math.min(...lp.angle.map(([, y]) => y))).toBe(min);
		expect(lp.angle[lp.angle.length - 1][0]).toBeCloseTo(97.73, 9);
		// 50 s あたりでも、包絡線 e^(−ζωn t)·(π/2) の幅で振れている（自己整合）
		const late = lp.angle.filter(([t]) => t > 49 && t < 51).map(([, y]) => Math.abs(y - p.th));
		expect(Math.max(...late)).toBeGreaterThan(0.95 * Math.exp(-0.1 * 51) * Math.PI / 2);
	});
});

describe('3 軸: トルクのかからない回転', () => {
	test('クォータニオンの積と回転', () => {
		// z 軸の回りに 90° 回すと x が y へ
		const q: Quat = [Math.cos(Math.PI / 4), 0, 0, Math.sin(Math.PI / 4)];
		const v = quatRotate(q, [1, 0, 0]);
		expect(v[0]).toBeCloseTo(0, 14);
		expect(v[1]).toBeCloseTo(1, 14);
		// 2 回で 180°
		const q2 = quatMul(q, q);
		const w = quatRotate(q2, [1, 0, 0]);
		expect(w[0]).toBeCloseTo(-1, 14);
	});

	test('エネルギーと角運動量（大きさと慣性の座標での向き）が保たれる（相対誤差 1e-8 以下）', () => {
		for (const src of ['mode=free', 'mode=free tend=600 w1=1 w2=90 w3=1', 'mode=free J1=4 J2=3 J3=2 w1=20 w2=-40 w3=60 tend=300']) {
			const p = free(src);
			const r = solveFree(p);
			expect(r.stop).toBe('end');
			expect(r.energyDrift).toBeLessThan(1e-8);
			expect(r.momentumDrift).toBeLessThan(1e-8);
			// 終わりのエネルギーと、慣性の座標の角運動量のベクトル（初めは向きが単位なので J ω0）
			const e0 = rotEnergy(p.J, p.w);
			expect(Math.abs(rotEnergy(p.J, r.wEnd) - e0) / e0).toBeLessThan(1e-8);
			const L0 = inertialMomentum(p.J, p.w, [1, 0, 0, 0]);
			const L1 = inertialMomentum(p.J, r.wEnd, r.qEnd);
			const n0 = Math.hypot(...L0);
			for (let i = 0; i < 3; i++) expect(Math.abs(L1[i] - L0[i]) / n0).toBeLessThan(1e-7);
			// クォータニオンは単位の長さ
			expect(Math.hypot(...r.qEnd)).toBeCloseTo(1, 12);
		}
	});

	test('中間軸の回りは不安定（ω2 が向きを変える）、最大・最小軸の回りは安定', () => {
		const ratioMin = (src: string, axis: number): number => {
			const p = free(src);
			const r = solveFree(p);
			let m = Infinity;
			for (const q of r.points) m = Math.min(m, q.w[axis] / p.w[axis]);
			return m;
		};
		// 中間軸（J2 = 2）: ω2 がほぼ −ω2(0) まで裏返る（自己整合: 最小 −1.000）
		expect(ratioMin('mode=free', 1)).toBeLessThan(-0.9);
		// 最小軸（J1 = 1）・最大軸（J3 = 3）: 主の成分はほぼそのまま（自己整合: 0.9996 と 0.99995）
		expect(ratioMin('mode=free w1=30 w2=0.5 w3=0.5', 0)).toBeGreaterThan(0.99);
		expect(ratioMin('mode=free w1=0.5 w2=0.5 w3=30', 2)).toBeGreaterThan(0.99);
		expect(intermediateAxis([1, 2, 3])).toBe(1);
		expect(intermediateAxis([5, 3, 4])).toBe(2);
		expect(intermediateAxis([1, 1, 2])).toBeNull();
	});

	test('不安定の伸びの速さは ω2·√((J2−J1)(J3−J2)/(J1J3))（線形化の標準の式）', () => {
		// J (1, 2, 3)・ω2 30°/s なら λ = 0.5236·√(1/3) = 0.3023 1/s。
		// 線形化すると ω̇1 = −Ω ω3、ω̇3 = −(Ω/3) ω1 なので、伸びるほうの固有ベクトルは ω3 = −ω1/√3。
		// その向きに小さく乱すと、始めのうち e^(λt) で伸びる（縮むほうの成分が混ざらない）
		const p = free(`mode=free w1=0.001 w2=30 w3=${-0.001 / Math.sqrt(3)} tend=15`);
		const r = solveFree(p);
		const lam = 30 * DEG * Math.sqrt(1 / 3);
		const at = (t: number): number => {
			let best = r.points[0];
			for (const q of r.points) if (Math.abs(q.t - t) < Math.abs(best.t - t)) best = q;
			return Math.hypot(best.w[0], best.w[2]);
		};
		// 5 s から 10 s の伸び（どちらもまだ小さい）
		const growth = Math.log(at(10) / at(5)) / 5;
		expect(growth).toBeCloseTo(lam, 2);
	});

	test('時間の上限で止まり、数は有限', () => {
		let clock = 0;
		const r = solveFree(free('mode=free tend=600'), { now: () => (clock += 50) });
		expect(r.stop).toBe('time');
		for (const q of r.points) for (const v of q.w) expect(Number.isFinite(v)).toBe(true);
		const r2 = solveFree(free('mode=free tend=600'));
		expect(r2.frames.length).toBeLessThanOrEqual(2000);
		// 再生の点は frameDt ごとで、最後の点だけは終わりの時刻（間隔が短くなることがある）
		expect(r2.frameDt * (r2.frames.length - 2)).toBeLessThan(600);
		expect(r2.frameDt * (r2.frames.length - 1)).toBeGreaterThanOrEqual(600);
	});

	test('箱の寸法と見える面', () => {
		// 一様な直方体: J1 = m(b²+c²)/12 などから a² ∝ J2 + J3 − J1
		const h = boxHalfSizes([1, 2, 3]);
		expect(h[0]).toBeCloseTo(1, 12);
		expect(h[1]).toBeCloseTo(Math.sqrt(2 / 4), 12);
		expect(h[2]).toBeCloseTo(0.04, 12);
		// 凸の箱は、どの向きでも見える面が 1〜3 枚
		const qs: Quat[] = [[1, 0, 0, 0], [Math.cos(0.4), Math.sin(0.4), 0, 0], [0.5, 0.5, 0.5, 0.5]];
		for (const q of qs) {
			const f = boxFaces(q, [1, 0.5, 0.3] as Vec3);
			expect(f.length).toBeGreaterThanOrEqual(1);
			expect(f.length).toBeLessThanOrEqual(3);
			for (const face of f) {
				expect(face.shade).toBeGreaterThan(0);
				expect(face.pts.length).toBe(4);
			}
		}
	});
});

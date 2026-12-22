/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[stepper …]（ステッピングモーター）の試験。
// 値は定義の式（ステップ角 = 360°/steps、回転数 = pps·θμ/6 など）から手で計算した値（自己整合）

import { describe, expect, test } from 'vitest';
import {
	STEPPER_MAX_LENGTH,
	StepperError,
	electricalCycle,
	equivalentInertia,
	excitation,
	parseStepper,
	ppsFromRpm,
	rotorAngle,
	rpmFromPps,
	solveStepper,
} from '@/utility/stepper.js';
import type { StepperMode } from '@/utility/stepper.js';

function errOf(src: string): { code: string; detail: string } {
	try {
		parseStepper(src);
	} catch (err) {
		if (err instanceof StepperError) return { code: err.code, detail: err.detail };
		throw err;
	}
	throw new Error(`読めてしまった: ${src}`);
}

describe('読み方', () => {
	test('既定はフルステップ 200', () => {
		const i = parseStepper('');
		expect(i.steps).toBe(200);
		expect(i.mode).toBe('full');
		expect(i.div).toBe(1);
		expect(i.pps).toBeNull();
		expect(i.gear).toBe(1);
		expect(i.lead).toBeNull();
		expect(i.J).toBeNull();
	});
	test('micro だけならマイクロステップ、1 ならフル', () => {
		expect(parseStepper('micro=16')).toMatchObject({ mode: 'micro', div: 16 });
		expect(parseStepper('micro=1')).toMatchObject({ mode: 'full', div: 1 });
	});
	test('mode と micro', () => {
		expect(parseStepper('mode=half')).toMatchObject({ mode: 'half', div: 2 });
		expect(parseStepper('mode=half micro=2')).toMatchObject({ mode: 'half', div: 2 });
		expect(parseStepper('mode=full micro=1')).toMatchObject({ mode: 'full', div: 1 });
		expect(parseStepper('mode=micro micro=8')).toMatchObject({ mode: 'micro', div: 8 });
		expect(errOf('mode=full micro=4').code).toBe('modeMicro');
		expect(errOf('mode=half micro=4').code).toBe('modeMicro');
		expect(errOf('mode=micro').code).toBe('modeMicro');
		expect(errOf('mode=micro micro=1').code).toBe('modeMicro');
		expect(errOf('mode=wave').code).toBe('mode');
	});
	test('例の 3 つが読める', () => {
		expect(() => parseStepper('steps=200 micro=16 pps=3200')).not.toThrow();
		expect(() => parseStepper('steps=200 micro=8 pps=4000 lead=8 gear=1')).not.toThrow();
		expect(() => parseStepper('steps=200 pps=1000 J=5e-5 JL=2e-4 acc=200 mode=half')).not.toThrow();
	});
});

describe('範囲外・不正な入力', () => {
	test('steps は 4 の倍数の整数', () => {
		expect(errOf('steps=201').code).toBe('steps');
		expect(errOf('steps=200.5').code).toBe('steps');
		expect(errOf('steps=2')).toEqual({ code: 'range', detail: 'steps' });
		expect(errOf('steps=2000')).toEqual({ code: 'range', detail: 'steps' });
	});
	test('micro は 1〜256 の整数', () => {
		expect(errOf('micro=2.5').code).toBe('micro');
		expect(errOf('micro=0')).toEqual({ code: 'range', detail: 'micro' });
		expect(errOf('micro=512')).toEqual({ code: 'range', detail: 'micro' });
	});
	test('数でない・NaN・Infinity・知らない名前', () => {
		expect(errOf('pps=abc')).toEqual({ code: 'option', detail: 'pps' });
		expect(errOf('pps=NaN')).toEqual({ code: 'option', detail: 'pps' });
		expect(errOf('pps=Infinity')).toEqual({ code: 'option', detail: 'pps' });
		expect(errOf('pps=1e400')).toEqual({ code: 'option', detail: 'pps' });
		expect(errOf('rpm=60')).toEqual({ code: 'option', detail: 'rpm' });
		expect(errOf('pps=')).toEqual({ code: 'option', detail: 'pps' });
	});
	test('範囲', () => {
		expect(errOf('pps=-1')).toEqual({ code: 'range', detail: 'pps' });
		expect(errOf('pps=2e6')).toEqual({ code: 'range', detail: 'pps' });
		expect(errOf('gear=0')).toEqual({ code: 'range', detail: 'gear' });
		expect(errOf('lead=0')).toEqual({ code: 'range', detail: 'lead' });
		expect(errOf('J=0')).toEqual({ code: 'range', detail: 'J' });
		expect(errOf('J=1e-5 JL=-1')).toEqual({ code: 'range', detail: 'JL' });
		expect(errOf('J=1e-5 pps=100 acc=0')).toEqual({ code: 'range', detail: 'acc' });
	});
	test('書き方', () => {
		expect(errOf('200').code).toBe('syntax');
		expect(errOf('pps=1 pps=2').code).toBe('syntax');
		expect(errOf('x'.repeat(STEPPER_MAX_LENGTH + 1)).code).toBe('tooLong');
	});
	test('足りない引数', () => {
		expect(errOf('JL=1e-4').code).toBe('needJ');
		expect(errOf('pps=100 acc=100').code).toBe('needJ');
		expect(errOf('J=1e-5 acc=100').code).toBe('needPps');
	});
});

describe('角度と回転数', () => {
	test('200 ステップ・16 分割で 0.1125°', () => {
		const r = solveStepper(parseStepper('steps=200 micro=16 pps=3200'));
		expect(r.stepAngle).toBeCloseTo(1.8, 12);
		expect(r.pulseAngle).toBeCloseTo(0.1125, 12);
		expect(r.pulsesPerRev).toBe(3200);
		// 3200 パルスで 1 回転、3200 pulse/s なら 1 rev/s = 60 rpm
		expect(r.rpm).toBeCloseTo(60, 10);
		expect(r.radps).toBeCloseTo(2 * Math.PI, 10);
		expect(r.feed).toBeNull();
		expect(r.inertia).toBeNull();
	});
	test('ハーフステップは 0.9°', () => {
		const r = solveStepper(parseStepper('mode=half pps=400'));
		expect(r.pulseAngle).toBeCloseTo(0.9, 12);
		expect(r.rpm).toBeCloseTo(60, 10);
	});
	test('pps が無ければ回転数は出さない', () => {
		const r = solveStepper(parseStepper('micro=4'));
		expect(r.rpm).toBeNull();
		expect(r.outRpm).toBeNull();
	});
	test('回転数とパルスの速さの往復', () => {
		for (const [pps, ang] of [[3200, 0.1125], [1000, 1.8], [12345.6, 0.0140625], [0, 0.9]]) {
			const rpm = rpmFromPps(pps, ang);
			expect(ppsFromRpm(rpm, ang)).toBeCloseTo(pps, 8);
		}
		expect(ppsFromRpm(60, 0.1125)).toBeCloseTo(3200, 10);
	});
	test('減速比', () => {
		const r = solveStepper(parseStepper('steps=200 micro=8 pps=4000 gear=5'));
		// 0.225° / 5 = 0.045°、モーター 150 rpm → 出力 30 rpm
		expect(r.outAngle).toBeCloseTo(0.045, 12);
		expect(r.rpm).toBeCloseTo(150, 10);
		expect(r.outRpm).toBeCloseTo(30, 10);
		expect(r.pulsesPerOutRev).toBeCloseTo(8000, 9);
	});
	test('リードからの送りの速さ', () => {
		const r = solveStepper(parseStepper('steps=200 micro=8 pps=4000 lead=8 gear=1'));
		// 1600 パルス/回転、4000 pps → 2.5 rev/s = 150 rpm → 20 mm/s = 1200 mm/min、1 パルス 8/1600 mm = 5 µm
		expect(r.feed?.mmps).toBeCloseTo(20, 10);
		expect(r.feed?.mmpmin).toBeCloseTo(1200, 9);
		expect(r.feed?.umPerPulse).toBeCloseTo(5, 10);
		const r2 = solveStepper(parseStepper('steps=200 micro=8 pps=4000 lead=8 gear=2'));
		expect(r2.feed?.mmps).toBeCloseTo(10, 10);
		expect(r2.feed?.umPerPulse).toBeCloseTo(2.5, 10);
		const r3 = solveStepper(parseStepper('lead=5'));
		// pps が無いときは 1 パルスの送りだけ（200 パルスで 5 mm → 25 µm）
		expect(r3.feed?.umPerPulse).toBeCloseTo(25, 10);
		expect(r3.feed?.mmps).toBeNull();
	});
});

describe('慣性と加速のトルク', () => {
	test('J_eq の換算', () => {
		expect(equivalentInertia(5e-5, 2e-4, 1)).toBeCloseTo(2.5e-4, 15);
		expect(equivalentInertia(5e-5, 2e-4, 2)).toBeCloseTo(1e-4, 15);
		expect(equivalentInertia(5e-5, 0, 3)).toBe(5e-5);
	});
	test('例 3: ハーフステップ 1000 pps を 200 ms で', () => {
		const r = solveStepper(parseStepper('steps=200 pps=1000 J=5e-5 JL=2e-4 acc=200 mode=half'));
		// 0.9° × 1000 / 6 = 150 rpm → ω = 5π rad/s、α = 5π / 0.2 = 25π rad/s²、T = 2.5e-4 × 25π
		expect(r.rpm).toBeCloseTo(150, 10);
		const inr = r.inertia;
		expect(inr).not.toBeNull();
		expect(inr?.Jeq).toBeCloseTo(2.5e-4, 15);
		expect(inr?.ratio).toBeCloseTo(4, 12);
		expect(inr?.accel?.alpha).toBeCloseTo(25 * Math.PI, 9);
		expect(inr?.accel?.torque).toBeCloseTo(2.5e-4 * 25 * Math.PI, 12);
	});
	test('減速比の先の慣性は 1/gear² で効く', () => {
		const a = solveStepper(parseStepper('pps=1000 J=1e-5 JL=1e-3 gear=10 acc=100'));
		// J_eq = 1e-5 + 1e-3/100 = 2e-5、モーター 300 rpm → ω = 10π rad/s、α = 100π rad/s²
		expect(a.inertia?.Jeq).toBeCloseTo(2e-5, 15);
		expect(a.inertia?.ratio).toBeCloseTo(1, 12);
		expect(a.inertia?.accel?.torque).toBeCloseTo(2e-5 * 100 * Math.PI, 12);
	});
	test('acc が無ければトルクは出さない', () => {
		const r = solveStepper(parseStepper('pps=1000 J=1e-5'));
		expect(r.inertia?.Jeq).toBe(1e-5);
		expect(r.inertia?.ratio).toBe(0);
		expect(r.inertia?.accel).toBeNull();
	});
	test('極端な値でも有限', () => {
		const r = solveStepper(parseStepper('steps=4 pps=1e6 J=10 JL=1000 gear=0.01 acc=0.1 lead=1000'));
		expect(Number.isFinite(r.inertia?.accel?.torque)).toBe(true);
		expect(Number.isFinite(r.feed?.mmps)).toBe(true);
	});
});

describe('励磁の順番', () => {
	const cases: [StepperMode, number][] = [['full', 1], ['half', 2], ['micro', 4], ['micro', 16], ['micro', 256], ['micro', 5]];

	test('フルは 2 相励磁（どちらの相も ±1）', () => {
		const seq = [0, 1, 2, 3].map(k => excitation('full', 1, k));
		expect(seq.map(e => [e.a, e.b])).toEqual([[1, 1], [-1, 1], [-1, -1], [1, -1]]);
		expect(seq.map(e => e.phase)).toEqual([45, 135, 225, 315]);
	});
	test('ハーフは 1-2 相励磁', () => {
		const seq = [0, 1, 2, 3, 4, 5, 6, 7].map(k => excitation('half', 2, k));
		expect(seq.map(e => [e.a, e.b])).toEqual([[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]);
	});
	test('マイクロは正弦の段で、合成の大きさが 1', () => {
		for (let k = 0; k < 64; k++) {
			const e = excitation('micro', 16, k);
			expect(Math.hypot(e.a, e.b)).toBeCloseTo(1, 12);
			expect(e.phase).toBeCloseTo(90 * k / 16, 12);
		}
		expect(excitation('micro', 16, 16)).toEqual({ a: 0, b: 1, phase: 90 });
	});
	test('電流の合成の向きが電気角', () => {
		for (const [mode, div] of cases) {
			for (let k = 0; k < electricalCycle(div); k++) {
				const e = excitation(mode, div, k);
				const ang = (Math.atan2(e.b, e.a) * 180 / Math.PI + 360) % 360;
				expect(ang).toBeCloseTo(e.phase, 9);
			}
		}
	});
	test('1 周（steps·div パルス）でロータが 360° 回り、励磁が初めに戻る', () => {
		for (const steps of [4, 24, 48, 200, 400, 1000]) {
			for (const [mode, div] of cases) {
				const n = steps * div;
				expect(rotorAngle({ steps, div }, n)).toBeCloseTo(360, 9);
				expect(excitation(mode, div, n)).toEqual(excitation(mode, div, 0));
				// 1 周の途中では、ロータの角度はまだ 360° に届かない
				expect(rotorAngle({ steps, div }, n - 1)).toBeLessThan(360);
			}
		}
	});
	test('電気角 360° は 4 ステップ分', () => {
		for (const [mode, div] of cases) {
			const c = electricalCycle(div);
			expect(rotorAngle({ steps: 200, div }, c)).toBeCloseTo(7.2, 10);
			expect(excitation(mode, div, c)).toEqual(excitation(mode, div, 0));
			expect(excitation(mode, div, -1)).toEqual(excitation(mode, div, c - 1));
		}
	});
});

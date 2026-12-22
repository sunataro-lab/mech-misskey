/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[dcmotor]（直流モーターの特性と応答）の計算の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import type { DcmotorInput, DcmotorResult } from '@/utility/dcmotor.js';
import { DCMOTOR_RANGES, DCMOTOR_STEPS, maxEfficiency, parseDcmotor, solveDcmotor, steadyAt, toRpm } from '@/utility/dcmotor.js';

function inputOf(source: string): DcmotorInput {
	const p = parseDcmotor(source);
	if (p.kind !== 'ok') throw new Error(`読めない: ${source} (${p.code} ${p.key ?? ''})`);
	return p.input;
}

function solveOk(source: string): DcmotorResult {
	const r = solveDcmotor(inputOf(source));
	if (r == null) throw new Error(`解けない: ${source}`);
	return r;
}

function expectRel(actual: number, expected: number, tol = 1e-9) {
	expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol * Math.max(Math.abs(expected), 1e-300));
}

describe('読み方', () => {
	test('書かない引数は既定の値（Control Tutorials の例）', () => {
		const i = inputOf('');
		expect(i).toEqual({ V: 1, R: 1, L: 0.5, Kt: 0.01, J: 0.01, b: 0.1, TL: 0 });
	});

	test('書き方の例が読める', () => {
		expect(inputOf('V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1')).toEqual({ V: 12, R: 1, L: 0.5, Kt: 0.01, J: 0.01, b: 0.1, TL: 0 });
		expect(inputOf('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-6 TL=0.05').J).toBe(2e-5);
	});

	test('範囲の外は range と名前', () => {
		for (const [src, key] of [['V=0', 'V'], ['V=-5', 'V'], ['V=2000', 'V'], ['R=0', 'R'], ['L=0', 'L'], ['Kt=0', 'Kt'], ['J=0', 'J'], ['b=-1', 'b'], ['TL=-0.1', 'TL'], ['J=1e9', 'J']] as const) {
			const p = parseDcmotor(src);
			expect(p.kind).toBe('error');
			if (p.kind === 'error') {
				expect(p.code).toBe('range');
				expect(p.key).toBe(key);
			}
		}
	});

	test('不正な入力', () => {
		const code = (s: string) => {
			const p = parseDcmotor(s);
			return p.kind === 'error' ? p.code : 'ok';
		};
		expect(code('V=abc')).toBe('option');
		expect(code('V=NaN')).toBe('option');
		expect(code('V=Infinity')).toBe('option');
		expect(code('V=1e999')).toBe('option');
		expect(code('K=0.01')).toBe('option');
		expect(code('v=12')).toBe('option');
		expect(code('V=12 V=24')).toBe('syntax');
		expect(code('12 R=1')).toBe('syntax');
		expect(code('V=1 '.repeat(200))).toBe('tooLong');
		expect(code(undefined as unknown as string)).toBe('tooLong');
	});

	test('範囲の端は読める（b = 0、TL = 0）', () => {
		expect(parseDcmotor('b=0 TL=0').kind).toBe('ok');
		expect(parseDcmotor(`R=${DCMOTOR_RANGES.R.min} J=${DCMOTOR_RANGES.J.max}`).kind).toBe('ok');
	});
});

describe('定常の特性', () => {
	test('b = 0: 無負荷回転数 V/Kt、停動トルク Kt V/R、最大出力は停動トルクの半分・無負荷回転数の半分で出る', () => {
		const r = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=0');
		expectRel(r.noLoad.omega, 24 / 0.05);
		expectRel(r.stall.torque, 0.05 * 24 / 0.8);
		expectRel(r.stall.current, 24 / 0.8);
		expectRel(r.maxPower.omega, r.noLoad.omega / 2);
		expectRel(r.maxPower.torque, r.stall.torque / 2);
		expectRel(r.maxPower.power, r.stall.torque * r.noLoad.omega / 4);
		// 曲線の点のどれよりも大きい
		for (const p of r.curve) expect(p.power).toBeLessThanOrEqual(r.maxPower.power * (1 + 1e-12));
		// b = 0 では最大効率の点を出さない（無負荷に向かって 1 に近づく）
		expect(r.maxEff).toBeNull();
	});

	test('b > 0: 無負荷回転数 Kt V/(Kt² + R b)、無負荷でトルク 0', () => {
		const i = inputOf('V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1');
		const r = solveOk('V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1');
		expectRel(r.noLoad.omega, 0.01 * 12 / (1e-4 + 0.1));
		expect(Math.abs(steadyAt(i, r.noLoad.omega).torque)).toBeLessThan(1e-15);
		// 出力が最大の点でトルクは停動トルクの半分（b があっても直線なので同じ）
		expectRel(r.maxPower.torque, r.stall.torque / 2, 1e-9);
	});

	test('最大効率の式が曲線の最大と合う', () => {
		const i = inputOf('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-5');
		const m = maxEfficiency(i);
		const at = steadyAt(i, m.omega);
		expectRel(at.efficiency!, m.efficiency, 1e-9);
		// 両隣より大きい
		for (const d of [-1e-3, 1e-3]) {
			expect(steadyAt(i, m.omega * (1 + d)).efficiency!).toBeLessThan(m.efficiency);
		}
		// 細かく刻んだ最大とも合う
		const r = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-5');
		const best = Math.max(...r.curve.map(p => p.efficiency ?? 0));
		expect(best).toBeLessThanOrEqual(m.efficiency + 1e-12);
		expect(best).toBeGreaterThan(m.efficiency - 1e-3);
	});

	test('負荷トルクと釣り合う運転点', () => {
		const r = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-6 TL=0.05');
		const w = (0.05 * 24 - 0.8 * 0.05) / (0.05 ** 2 + 0.8 * 1e-6);
		expect(r.load).not.toBeNull();
		expect(r.load!.running).toBe(true);
		expectRel(r.load!.point.omega, w);
		// Kt i = b ω + TL
		expectRel(0.05 * r.load!.point.current, 1e-6 * w + 0.05, 1e-9);
		expectRel(r.load!.point.efficiency!, 0.05 * w / (24 * r.load!.point.current), 1e-9);
	});

	test('負荷トルクが停動トルク以上なら回らない', () => {
		// 停動トルク 0.05 × 24 / 0.8 = 1.5 N·m
		const r = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-6 TL=1.5');
		expect(r.load!.running).toBe(false);
		expect(Math.abs(r.load!.point.omega)).toBeLessThan(1e-9);
		const r2 = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-6 TL=3');
		expect(r2.load!.running).toBe(false);
		expect(r2.load!.point.omega).toBeLessThan(0);
		expect(r2.load!.point.efficiency).toBeNull();
	});

	test('rpm', () => {
		expectRel(toRpm(2 * Math.PI), 60);
	});
});

describe('伝達関数と時定数', () => {
	test('Control Tutorials の例: 分母 0.005s² + 0.06s + 0.1001', () => {
		const r = solveOk('J=0.01 b=0.1 Kt=0.01 R=1 L=0.5');
		expectRel(r.den[2], 0.005);
		expectRel(r.den[1], 0.06);
		expectRel(r.den[0], 0.1001);
		// 極は −2.0025 と −9.9975（分母の根）
		expectRel(r.poles[0].re, (-0.06 + Math.sqrt(0.06 ** 2 - 4 * 0.005 * 0.1001)) / 0.01, 1e-9);
		expectRel(r.poles[1].re, (-0.06 - Math.sqrt(0.06 ** 2 - 4 * 0.005 * 0.1001)) / 0.01, 1e-9);
		expectRel(r.tauE, 0.5);
		expectRel(r.tauM, 0.01 * 1 / (1e-4 + 0.1));
	});

	test('振動する極は共役の対', () => {
		const r = solveOk('V=24 R=0.8 L=0.002 Kt=0.05 J=2e-5 b=1e-6');
		expect(r.poles[0].im).toBeGreaterThan(0);
		expectRel(r.poles[1].im, -r.poles[0].im);
		expectRel(r.poles[0].re * 2, -r.den[1] / r.den[2]);
	});
});

describe('時間の応答', () => {
	test('Control Tutorials の例: 最終値が定常の値（V = 1 で 0.0999 rad/s）に一致', () => {
		const r = solveOk('');
		const tr = r.transient!;
		expect(tr.t.length).toBe(DCMOTOR_STEPS + 1);
		expect(tr.settled).toBe(true);
		// 最も遅い極 −2.0025 の 7 倍の時定数を見るので、残りは e^{−7} 程度
		expectRel(tr.omega.at(-1)!, r.noLoad.omega, 2e-3);
		expectRel(r.noLoad.omega, 0.01 / 0.1001);
		expectRel(tr.current.at(-1)!, r.noLoad.current, 2e-3);
		// 止まった状態から始まる
		expect(tr.omega[0]).toBe(0);
		expect(tr.current[0]).toBe(0);
	});

	test('負荷トルクがあるときの最終値が運転点に一致', () => {
		const r = solveOk('V=12 R=1 L=0.5 Kt=0.5 J=0.01 b=0.1 TL=1');
		const tr = r.transient!;
		expect(tr.settled).toBe(true);
		expectRel(tr.omega.at(-1)!, r.load!.point.omega, 2e-3);
		expectRel(tr.current.at(-1)!, r.load!.point.current, 2e-3);
	});

	test('刻みの値が解析解と合う（1 次の極が 2 つ）', () => {
		const r = solveOk('');
		const tr = r.transient!;
		const [p1, p2] = r.poles.map(p => p.re);
		const wss = r.noLoad.omega;
		// ω(t) = wss (1 + (p2 e^{p1 t} − p1 e^{p2 t}) / (p1 − p2))
		tr.t.forEach((t, k) => {
			const w = wss * (1 + (p2 * Math.exp(p1 * t) - p1 * Math.exp(p2 * t)) / (p1 - p2));
			expect(Math.abs(tr.omega[k] - w)).toBeLessThan(1e-10 * wss);
		});
	});

	test('振動するとき、見る時間は周期で切る', () => {
		const r = solveOk('V=1000 R=1e-4 L=100 Kt=100 J=1e-10 b=0');
		expect(r.transient).not.toBeNull();
		expect(r.transient!.settled).toBe(false);
		expect(r.transient!.omega.every(Number.isFinite)).toBe(true);
		// 減衰がほとんど無いので、ω は 0 と 2ω₀ のあいだを振れる（半周期ごとの点が刻みに乗る）
		const max = Math.max(...r.transient!.omega);
		expectRel(max, 2 * r.noLoad.omega, 1e-3);
	});

	test('速い極と遅い極の差が大きすぎるときは描かない', () => {
		const r = solveOk('V=1 R=1e4 L=1e-7 Kt=1e-5 J=1e-6 b=0');
		expect(r.transient).toBeNull();
		expect(r.transientNone).toBe('stiff');
	});

	test('範囲の端の組み合わせでも例外を投げず、数を返す', () => {
		const keys = Object.keys(DCMOTOR_RANGES) as (keyof typeof DCMOTOR_RANGES)[];
		const ends = (k: keyof typeof DCMOTOR_RANGES) => {
			const s = DCMOTOR_RANGES[k];
			return [s.min === 0 && 'open' in s ? s.def : s.min, s.max];
		};
		// 各引数を端に振った 2^7 通り
		for (let mask = 0; mask < 1 << keys.length; mask++) {
			const src = keys.map((k, i) => `${k}=${ends(k)[(mask >> i) & 1]}`).join(' ');
			const r = solveOk(src);
			expect(Number.isFinite(r.noLoad.omega)).toBe(true);
			expect(r.curve.every(p => Number.isFinite(p.torque) && Number.isFinite(p.power))).toBe(true);
			if (r.transient != null) {
				expect(r.transient.omega.every(Number.isFinite)).toBe(true);
				expect(r.transient.current.every(Number.isFinite)).toBe(true);
			} else {
				expect(r.transientNone).not.toBeNull();
			}
		}
	});
});

describe('最大効率の桁落ち', () => {
	test('Kt² ≪ R b でも最大効率の回転数は Kt² V/(2 R b Kt) に近い（1 − k を直接引かない）', () => {
		const i: DcmotorInput = { V: 1, R: 1e4, L: 1e-7, Kt: 1e-5, J: 1e-6, b: 1e3, TL: 0 };
		const m = maxEfficiency(i);
		// k は浮動小数点で 1 ちょうどになるが、1 − k = Kt²/((Kt² + R b)(1 + k)) ≈ Kt²/(2 R b) = 5e-18
		const approx = (i.Kt * i.Kt / (2 * i.R * i.b)) * i.V / i.Kt;
		expect(Math.abs(m.omega / approx - 1)).toBeLessThan(1e-12);
		expect(m.efficiency).toBeGreaterThan(0);
	});
});

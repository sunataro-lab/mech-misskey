/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケットの、圧力中心・重さ・抗力係数の試験。公表されている計算例と比べる

import { describe, expect, test } from 'vitest';
import type { RocketBuild, RocketDesign } from '@/utility/model-rocket.js';
import {
	CD_RANGE, DEFAULT_ROCKET, ENGINES, ENGINE_CLASSES, ENGINE_ASSUMPTION, NOSE_CN, NOSE_SHAPES, ROCKET_MATERIAL, ROCKET_PARAMS, ROCKET_PARAM_KEYS,
	buildRocket, combine, estimateDrag, finCentroid, finCp, finNormalForce, frictionCoefficient, noseCp, noseRadius, noseVolume, rocketStability, snapRocket, snapValue,
} from '@/utility/model-rocket.js';
import { impulseAt } from '@/utility/model-rocket-flight.js';

function build(p: Partial<RocketDesign> = {}): RocketBuild {
	const b = buildRocket({ ...DEFAULT_ROCKET, ...p });
	if (typeof b === 'string') throw new Error(b);
	return b;
}

describe('圧力中心: 公表されている例', () => {
	// 例 1: OpenRocket の試験にある Estes Alpha III の寸法と、先端・フィン・全体の値。
	// 出典: OpenRocket, BarrowmanCalculatorTest.java（testCPSimpleDry・testFinCountEffect）と TestRockets.java（makeEstesAlphaIII）、
	// https://github.com/openrocket/openrocket の unstable ブランチ（2027-01-02 に確認）。
	// 先端はオジャイブ、長さ 70 mm・半径 12 mm。胴は 200 mm。フィンは付け根 50・端 30・後退 20・半翼幅 50 mm。
	// あちらの値は (1) マッハ 0.3 の圧縮性の補正、(2) 胴の干渉の係数の 2 乗（フィンが胴に生む分も足す）を含む。
	// このゲームは低速の極限で、係数は 1 乗（フィンに働く分だけ。Barrowman の方法の広く使われている形）なので、そこをそろえて比べる
	const R = 12;
	const alpha = (count: number) => ({ count, root: 50, tip: 30, span: 50, sweep: 20 });
	const interference = 1 + R / (50 + R);

	test('先端の位置 32.356 mm、CNα 2', () => {
		expect(NOSE_CN).toBe(2);
		expect(noseCp('ogive', 70 / R) * 70).toBeCloseTo(32.356, 2);
	});

	test('フィンの CNα: 3 枚で 28.82053、4 枚で 40.42738 − 2', () => {
		expect(finNormalForce(alpha(3), R, 0.3) * interference).toBeCloseTo(28.82053382, 3);
		expect(finNormalForce(alpha(4), R, 0.3) * interference).toBeCloseTo(40.42737843 - 2, 3);
	});

	test('全体の位置 225.1 mm（3 枚）と 228.3 mm（4 枚）に、上の差を残したままでも 1% の内で合う', () => {
		for (const [count, expected] of [[3, 225.1455], [4, 228.3247]]) {
			const cn = finNormalForce(alpha(count), R);
			const x = (NOSE_CN * noseCp('ogive', 70 / R) * 70 + cn * (220 + finCp(alpha(count)))) / (NOSE_CN + cn);
			expect(Math.abs(x / expected - 1)).toBeLessThan(0.01);
			// 手計算の値（3 枚: 2·32.35 と 23.726·239.375 の重みつきの平均）
			if (count === 3) expect(x).toBeCloseTo(223.3, 1);
		}
	});

	// 例 2: ハワイ大学コミュニティカレッジの Project Imua（Mission 6）の資料。先端はオジャイブ 20 in（位置 9.32 in）、胴の直径 4 in、
	// フィン 4 枚（付け根 13・端 2・後退 10.5・半翼幅 4.75 in、付け根の前縁まで 103 in）で、計算 96.3 in、RocSim 96.22 in。
	// 出典: https://aerospace.windward.hawaii.edu/documents/imua/mission-6/EditedStability.pdf（2027-01-02 に確認。題名と著者の記載なし）。
	// 資料は中央の線の長さ Lf を半翼幅と同じ 4.75 in としている（図形から出すと 6.90 in）
	test('大きい機体で 96.3 in', () => {
		const imua = { count: 4, root: 13, tip: 2, span: 4.75, sweep: 10.5 };
		const total = (cn: number) => (2 * 9.32 + cn * (103 + finCp(imua))) / (2 + cn);
		expect(0.466 * 20).toBeCloseTo(9.32, 9);
		// 後退の無い Lf = 4.75 in にすると（端の中央を付け根の中央の真横に置いた形の CNα）、資料の値になる
		const straight = finNormalForce({ ...imua, sweep: (13 - 2) / 2 }, 2);
		expect(Math.abs(total(straight) - 96.3)).toBeLessThan(0.15);
		expect(Math.abs(total(finNormalForce(imua, 2)) / 96.22 - 1)).toBeLessThan(0.01);
	});
});

describe('先端とフィンの形', () => {
	test('円すい 2/3、放物面 1/2、細いオジャイブ 0.466', () => {
		expect(noseCp('cone', 5)).toBeCloseTo(2 / 3, 12);
		expect(noseCp('parabola', 5)).toBeCloseTo(1 / 2, 12);
		expect(noseCp('ogive', 12)).toBeCloseTo(0.466, 2);
		// 長さが半径と同じオジャイブは半球: 1 − 2/3
		expect(noseCp('ogive', 1)).toBeCloseTo(1 / 3, 5);
	});

	test('体積とその中心は、輪郭の数値積分と合う', () => {
		for (const s of NOSE_SHAPES) {
			const n = 20000;
			let v = 0;
			let m = 0;
			for (let i = 0; i < n; i++) {
				const x = (i + 0.5) / n;
				const a = noseRadius(s, x, 6) ** 2 / n;
				v += a;
				m += a * x;
			}
			expect(noseVolume(s, 6).volume).toBeCloseTo(v, 6);
			expect(noseVolume(s, 6).centroid).toBeCloseTo(m / v, 6);
			expect(noseRadius(s, 0, 6)).toBeCloseTo(0, 9);
			expect(noseRadius(s, 1, 6)).toBeCloseTo(1, 9);
		}
	});

	test('フィンの位置: 後退の無い長方形は前縁から 1/4、三角形（デルタ）は 2/3 · 後退 の線の 1/4 翼弦。面積の中心は 1/2 と 2/3', () => {
		expect(finCp({ count: 3, root: 40, tip: 40, span: 30, sweep: 0 })).toBeCloseTo(10, 9);
		expect(finCentroid({ count: 3, root: 40, tip: 40, span: 30, sweep: 0 })).toBeCloseTo(20, 9);
		// 平均空力翼弦は 2/3 · 60 = 40、その前縁は後退の 1/3 の 20、1/4 翼弦は 20 + 10
		expect(finCp({ count: 3, root: 60, tip: 0, span: 30, sweep: 60 })).toBeCloseTo(30, 9);
		expect(finCentroid({ count: 3, root: 60, tip: 0, span: 30, sweep: 60 })).toBeCloseTo(40, 9);
	});

	test('フィンが無ければ CNα は 0 で、圧力中心は先端だけになり、重心より前（不安定）', () => {
		expect(finNormalForce({ count: 0, root: 50, tip: 30, span: 50, sweep: 0 }, 12)).toBe(0);
		expect(finNormalForce({ count: 3, root: 50, tip: 30, span: 0, sweep: 0 }, 12)).toBe(0);
		expect(finNormalForce({ count: 3, root: 0, tip: 0, span: 50, sweep: 0 }, 12)).toBe(0);
		expect(finCp({ count: 3, root: 0, tip: 0, span: 50, sweep: 0 })).toBe(0);
		// 設計の値には下限があるので、いちばん小さいフィンで確かめる
		const b = build({ finRoot: 20, finTip: 0, finSpan: 10, finSweep: 0 });
		expect(b.cp).toBeLessThan(b.launch.x);
		expect(rocketStability(b.margin)).toBe('unstable');
	});
});

describe('重さ', () => {
	test('重心は質量の重みつきの平均', () => {
		expect(combine([{ mass: 1, x: 0 }, { mass: 3, x: 4 }])).toEqual({ mass: 4, x: 3 });
		expect(combine([])).toEqual({ mass: 0, x: 0 });
		const b = build({ ballast: 10 });
		const parts = Object.values(b.parts);
		expect(b.launch.mass).toBeCloseTo(parts.reduce((s, p) => s + p.mass, 0), 12);
		expect(b.launch.x * b.launch.mass).toBeCloseTo(parts.reduce((s, p) => s + p.mass * p.x, 0), 12);
		expect(b.launch.mass - b.burnout.mass).toBeCloseTo(ENGINES.B.propellant, 12);
	});

	test('胴と先端の重さの手計算（24.8 × 300 mm、円すい 70 mm）', () => {
		const b = build({ nose: 'cone' });
		// 0.3 kg/m² × π × 0.0248 × 0.3 m
		expect(b.parts.body.mass).toBeCloseTo(0.0070121, 6);
		// 円すい 160 × π/4 × 0.0248² × 0.07 / 3 と、差し込み 160 × π/4 × 0.02414² × 0.01984
		expect(b.parts.nose.mass).toBeCloseTo(0.0018034 + 0.0014529, 6);
	});

	test('エンジンは後ろにあるので、燃え尽きると重心が前に動き、余裕が増える。おもりでも増える', () => {
		for (const engine of ENGINE_CLASSES) {
			const b = build({ engine });
			expect(b.burnout.x).toBeLessThan(b.launch.x);
			expect(b.marginBurnout).toBeGreaterThan(b.margin);
			expect(build({ engine, ballast: 10 }).margin).toBeGreaterThan(b.margin);
		}
	});
});

describe('エンジン', () => {
	test('力積は級の上限。推進薬の量は 20 g の基準に収まる', () => {
		for (const [k, impulse] of [['A', 2.5], ['B', 5], ['C', 10]] as const) {
			const e = ENGINES[k];
			expect(impulseAt(e.curve, e.burnTime)).toBeCloseTo(impulse, 9);
			expect(e.impulse).toBe(impulse);
			expect(e.curve.every(([, f], i) => f >= 0 && (i === 0 || e.curve[i][0] > e.curve[i - 1][0]))).toBe(true);
			expect(Math.max(...e.curve.map(p => p[1]))).toBe(ENGINE_ASSUMPTION.peak);
			expect(e.propellant).toBeCloseTo(impulse / 784.532, 6);
			expect(e.propellant).toBeLessThan(0.02);
		}
		// C の平らな所の長さ: (10 − 1.2 − 0.825 − 0.1125) / 4.5
		expect(ENGINES.C.burnTime).toBeCloseTo(0.3 + 7.8625 / 4.5 + 0.05, 9);
	});
});

describe('抗力係数', () => {
	test('摩擦係数: 粗さで決まる範囲と、なめらかな乱流・遅い流れ', () => {
		// 60 µm ÷ 0.37 m: 0.032 × (1.6216e-4)^0.2
		expect(frictionCoefficient(1.5e6, 60e-6 / 0.37)).toBeCloseTo(0.032 * Math.exp(Math.log(60e-6 / 0.37) / 5), 12);
		// Re = 1e5、とてもなめらか: 1.5 ln(1e5) − 5.6 = 11.669
		expect(frictionCoefficient(1e5, 1e-7)).toBeCloseTo(1 / 11.669 ** 2, 5);
		expect(frictionCoefficient(5000, 1e-3)).toBe(0.0148);
	});

	test('太さ 24.8 mm のふつうの形で 0.45〜0.75。フィンを大きく、胴を長くすると増える', () => {
		const b = build();
		expect(b.cd).toBe(b.cdEstimate);
		expect(b.cd).toBeGreaterThan(0.45);
		expect(b.cd).toBeLessThan(0.75);
		expect(build({ finSpan: 70 }).cd).toBeGreaterThan(b.cd);
		expect(build({ bodyLength: 500 }).cd).toBeGreaterThan(b.cd);
		expect(build({ finCount: 4 }).cd).toBeGreaterThan(b.cd);
		expect(build({ cd: 0.5 })).toMatchObject({ cd: 0.5, cdEstimate: b.cdEstimate });
	});

	test('先端のつなぎ目: 円すいは 0.8 sin²φ、オジャイブは 0', () => {
		const at = (shape: typeof NOSE_SHAPES[number]) => estimateDrag({ shape, diameter: 0.03, bodyLength: 0.3, noseLength: 0.06, fin: { count: 3, root: 0.05, tip: 0.03, span: 0.04, sweep: 0.02 } });
		// tan φ = 15/60: sin² = 1/17
		expect(at('cone').nose).toBeCloseTo(0.8 / 17, 9);
		expect(at('ogive').nose).toBe(0);
		// 放物面の端の傾き R/(2L) = 1/8: sin² = 1/65
		expect(at('parabola').nose).toBeCloseTo(0.8 / 65, 9);
		// フィンの後縁: 0.06 × 3 × 40 × 2 mm² ÷ (π/4 × 30²)
		expect(at('ogive').fins).toBeCloseTo(0.06 * 240 / 706.858, 6);
	});
});

describe('おかしな入力', () => {
	test('数でない値・範囲の外・知らない種類は、理由を返す', () => {
		const at = (p: object) => buildRocket({ ...DEFAULT_ROCKET, ...p });
		for (const k of ROCKET_PARAM_KEYS) {
			expect(at({ [k]: NaN }), k).toBe('invalid');
			expect(at({ [k]: Infinity }), k).toBe('invalid');
			expect(at({ [k]: '24' as unknown as number }), k).toBe('invalid');
			expect(at({ [k]: ROCKET_PARAMS[k].max + ROCKET_PARAMS[k].step }), k).toBe('range');
			expect(at({ [k]: ROCKET_PARAMS[k].min - ROCKET_PARAMS[k].step }), k).toBe('range');
		}
		expect(at({ nose: 'box' })).toBe('invalid');
		expect(at({ finCount: 0 })).toBe('invalid');
		expect(at({ engine: 'D' })).toBe('invalid');
		expect(at({ cd: NaN })).toBe('invalid');
		expect(at({ cd: CD_RANGE.max + 1 })).toBe('range');
	});

	test('範囲の両端の組み合わせで、どの値も有限', () => {
		const numbers = (v: unknown): number[] => typeof v === 'number' ? [v] : v != null && typeof v === 'object' ? Object.values(v).flatMap(numbers) : [];
		for (let bits = 0; bits < 2 ** 8; bits++) {
			const ends = Object.fromEntries(ROCKET_PARAM_KEYS.map((k, i) => [k, ROCKET_PARAMS[k][(bits >> (i % 8)) & 1 ? 'max' : 'min']]));
			const b = buildRocket({ ...DEFAULT_ROCKET, ...ends });
			expect(typeof b).not.toBe('string');
			expect(numbers(b).every(Number.isFinite)).toBe(true);
		}
	});

	test('刻みにそろえる', () => {
		expect(snapRocket(DEFAULT_ROCKET)).toEqual(DEFAULT_ROCKET);
		expect(snapValue(24.91, ROCKET_PARAMS.diameter)).toBe(25);
		expect(snapValue(NaN, ROCKET_PARAMS.diameter)).toBe(20);
		expect(snapRocket({ ...DEFAULT_ROCKET, ballast: -5, tilt: 99, cd: 9 })).toMatchObject({ ballast: 0, tilt: 30, cd: 1.5 });
	});

	test('安定の段階は、画面の 2 桁と同じ丸めで分ける', () => {
		expect([-1, 0, 0.004, 0.01, 0.99, 0.996, 1, 2, 2.004, 2.01].map(rocketStability))
			.toEqual(['unstable', 'unstable', 'unstable', 'low', 'low', 'good', 'good', 'good', 'good', 'high']);
	});

	test('材料の値は正', () => {
		expect(Object.values(ROCKET_MATERIAL).every(v => v > 0)).toBe(true);
	});
});

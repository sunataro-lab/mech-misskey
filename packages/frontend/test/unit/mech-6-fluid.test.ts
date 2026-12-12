/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した流体の MFM（mech.6: flow・pipe・pump）の試験。教科書の式と比べる

import { describe, expect, test } from 'vitest';
import { FLOW_MAX_ELEMENTS, complexVelocity, frictionFactor, operatingPoint, parseFlow, parsePipe, parsePump, solvePipe, stagnationPoints, streamlines } from '@/utility/fluid.js';

describe('ポテンシャル流れ', () => {
	test('一様流の中の円柱: よどみ点は (±R, 0)、表面の速さは最大 2U', () => {
		const f = parseFlow('cylinder U=1 R=2')!;
		const pts = stagnationPoints(f).sort((a, b) => a[0] - b[0]);
		expect(pts).toHaveLength(2);
		expect(pts[0][0]).toBeCloseTo(-2, 3);
		expect(pts[1][0]).toBeCloseTo(2, 3);
		expect(pts[0][1]).toBeCloseTo(0, 3);
		const top = complexVelocity(f, 0, 2)!;
		expect(Math.hypot(top.u, top.v)).toBeCloseTo(2, 6);
		expect(streamlines(f).length).toBeGreaterThan(0);
	});

	test('円柱に反時計回りの循環があると、よどみ点は上に動く（Γ < 4πUR）', () => {
		const f = parseFlow('cylinder U=1 R=1 G=4')!;
		for (const [x, y] of stagnationPoints(f)) {
			expect(Math.hypot(x, y)).toBeCloseTo(1, 3);
			// 循環は反時計回りが正（w = −iΓ/(2π) ln z）。sin θ = Γ/(4πUR)
			expect(y).toBeCloseTo(4 / (4 * Math.PI), 3);
		}
	});

	test('要素の数に上限がある・読めない書き方は null', () => {
		const many = Array.from({ length: FLOW_MAX_ELEMENTS + 1 }, (_, i) => `${i},0,1`).join(';');
		expect(parseFlow(`source=${many}`)).toBeNull();
		expect(parseFlow('cylinder alpha=10')).toBeNull();
		expect(parseFlow('vortexstreet')).toBeNull();
		expect(parseFlow('U=0')).toBeNull();
	});
});

describe('管の摩擦と損失', () => {
	test('層流は 64/Re、乱流はコールブルックの式（Re = 1e5、e/D = 1e-4 で f ≈ 0.0185）', () => {
		expect(frictionFactor(1000, 0)).toBeCloseTo(0.064, 9);
		const f = frictionFactor(1e5, 1e-4);
		expect(f).toBeCloseTo(0.01853, 4);
		// コールブルックの式を満たす
		expect(1 / Math.sqrt(f)).toBeCloseTo(-2 * Math.log10(1e-4 / 3.7 + 2.51 / (1e5 * Math.sqrt(f))), 9);
	});

	test('ダルシー・ワイスバッハの式で損失水頭を出す', () => {
		const p = parsePipe('D=50 L=10 V=2 e=0.045')!;
		const r = solvePipe(p);
		expect(r.regime).toBe('turbulent');
		expect(r.hf).toBeCloseTo(r.f * (10 / 0.05) * 4 / (2 * 9.80665), 9);
		expect(parsePipe('D=50 e=60')).toBeNull();
		expect(parsePipe('V=1 Q=0.01')).toBeNull();
	});
});

describe('ポンプの作動点', () => {
	test('H0(1 − (Q/Q0)²) = Hs + K Q² の交点', () => {
		const p = parsePump('H0=30 Q0=0.02 Hs=5 K=20000')!;
		const op = operatingPoint(p)!;
		expect(op.Q).toBeCloseTo(Math.sqrt(25 / (30 / 0.02 ** 2 + 20000)), 6);
		expect(op.H).toBeCloseTo(5 + 20000 * op.Q ** 2, 6);
	});

	test('締切揚程が実揚程に届かなければ流れない', () => {
		const p = parsePump('H0=30 Q0=0.02 Hs=40 K=20000')!;
		expect(operatingPoint(p)).toBeNull();
		// 回転数を上げると届く（締切揚程は回転数の 2 乗）
		expect(operatingPoint(p, 1.3)).not.toBeNull();
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey: 翼型の渦パネル法（$[windtunnel] と /mech-glider の芯）の試験

import { assert, describe, test } from 'vitest';
import { naca4Params } from '@/utility/naca4.js';
import {
	flowField, insideAirfoil, panelNodes, sampleField, simpleAero, solveAirfoil, stallAngle, surfaceAt, velocityAt,
} from '@/utility/panel.js';

const DEG = Math.PI / 180;
const solve = (code: string) => {
	const params = naca4Params(code);
	if (params == null) throw new Error(code);
	return solveAirfoil(params);
};

const n0012 = solve('0012');
const n2412 = solve('2412');

describe('パネルの並び', () => {
	test('後縁から時計回りに一周して閉じる', () => {
		const nodes = panelNodes(naca4Params('2412')!);
		assert.equal(nodes.length, 81);
		assert.deepEqual(nodes[0], nodes[80]);
		assert.closeTo(nodes[0][0], 1, 1e-12);
		// 前半は下面（y < キャンバー線）、後半は上面
		assert.isBelow(nodes[20][1], 0.02);
		assert.isAbove(nodes[60][1], 0.04);
		assert.closeTo(nodes[40][0], 0, 1e-12);
	});
});

describe('対称翼', () => {
	test('迎角 0 で揚力とモーメントが 0', () => {
		const r = surfaceAt(n0012, 0);
		assert.closeTo(r.cl, 0, 1e-9);
		assert.closeTo(r.cm, 0, 1e-9);
		assert.closeTo(n0012.alphaZeroLift, 0, 1e-9);
	});

	test('迎角の正負で揚力が反転する', () => {
		assert.closeTo(surfaceAt(n0012, 5 * DEG).cl, -surfaceAt(n0012, -5 * DEG).cl, 1e-9);
	});

	test('揚力の傾きは薄翼理論の 2π より少し大きい（厚みの分。おおよそ 1 + 0.77 t/c 倍）', () => {
		const cl = surfaceAt(n0012, 5 * DEG).cl;
		const thin = 2 * Math.PI * 5 * DEG;
		assert.isAbove(cl, thin);
		assert.closeTo(cl / thin, 1 + 0.77 * 0.12, 0.03);
		const n0006 = solve('0006');
		assert.closeTo(surfaceAt(n0006, 5 * DEG).cl / thin, 1 + 0.77 * 0.06, 0.03);
	});

	test('よどみ点の Cp はほぼ 1（よどみ点はパネルの中点に乗らないので、少し下がる）', () => {
		for (const a of [0, 4]) {
			const max = Math.max(...surfaceAt(n0012, a * DEG).cp);
			assert.isAbove(max, 0.9);
			assert.isAtMost(max, 1 + 1e-9);
		}
	});

	test('パネルを増やしても揚力はほとんど変わらない（80 枚で収束している）', () => {
		const fine = solveAirfoil(naca4Params('0012')!, 320);
		const clFine = surfaceAt(fine, 4 * DEG).cl;
		assert.closeTo(surfaceAt(n0012, 4 * DEG).cl, clFine, 0.01 * clFine);
	});
});

describe('キャンバーのある翼', () => {
	test('揚力 0 の迎角は薄翼理論（2412 で約 −2.08°）に近い', () => {
		assert.closeTo(n2412.alphaZeroLift / DEG, -2.08, 0.25);
		// 揚力 0 の迎角は循環から出すので、圧力を積んだ揚力はわずかにずれる
		assert.closeTo(surfaceAt(n2412, n2412.alphaZeroLift).cl, 0, 1e-3);
	});

	test('1/4 翼弦まわりのモーメントは薄翼理論（2412 で約 −0.053）に近く、空力中心は 1/4 翼弦の近く', () => {
		const r0 = surfaceAt(n2412, 0);
		const r8 = surfaceAt(n2412, 8 * DEG);
		assert.closeTo(r0.cm, -0.053, 0.01);
		// 空力中心と 1/4 翼弦の差 = −dCm/dCl。非粘性の厚い翼では少し後ろ（翼弦の 0.1 × 厚みの比 くらい）
		const shift = -(r8.cm - r0.cm) / (r8.cl - r0.cl);
		assert.isAbove(shift, 0);
		assert.isBelow(shift, 0.025);
	});

	test('圧力を積んだ揚力と、循環から出した揚力がそろう', () => {
		for (const a of [-4, 0, 4, 8]) {
			const r = surfaceAt(n2412, a * DEG);
			assert.closeTo(r.cl, r.clCirculation, Math.max(0.02 * Math.abs(r.cl), 0.005));
		}
	});

	test('上面の Cp は下面より低い（迎角 4°）', () => {
		const r = surfaceAt(n2412, 4 * DEG);
		const at = (pts: [number, number][], x: number) => pts.reduce((best, p) => Math.abs(p[0] - x) < Math.abs(best[0] - x) ? p : best)[1];
		assert.isBelow(at(r.upper, 0.3), at(r.lower, 0.3));
		// 前縁 → 後縁の順
		assert.isBelow(r.upper[0][0], r.upper[r.upper.length - 1][0]);
		assert.isBelow(r.lower[0][0], r.lower[r.lower.length - 1][0]);
	});
});

describe('翼のまわりの流れ', () => {
	test('遠くでは一様流に戻る', () => {
		for (const a of [0, 6 * DEG]) {
			const [u, v] = velocityAt(n2412, a, -30, 5);
			assert.closeTo(u, Math.cos(a), 0.01);
			assert.closeTo(v, Math.sin(a), 0.01);
		}
	});

	test('面のすぐ外では、流れが面に沿い、速さは面の上の値に近い', () => {
		const a = 4 * DEG;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		for (const i of [10, 25, 55, 70]) {
			const [mx, my] = n2412.mid[i];
			const t = n2412.theta[i];
			const nx = -Math.sin(t);
			const ny = Math.cos(t);
			const [u, v] = velocityAt(n2412, a, mx + nx * 2e-3, my + ny * 2e-3);
			const tangential = u * Math.cos(t) + v * Math.sin(t);
			const normal = u * nx + v * ny;
			const vt = ca * n2412.vtCos[i] + sa * n2412.vtSin[i];
			assert.closeTo(normal, 0, 0.05 * Math.abs(vt) + 0.01);
			assert.closeTo(tangential, vt, 0.05 * Math.abs(vt) + 0.01);
		}
	});

	test('翼の中かどうか', () => {
		assert.isTrue(insideAirfoil(n0012, 0.3, 0));
		assert.isFalse(insideAirfoil(n0012, 0.3, 0.1));
		assert.isFalse(insideAirfoil(n0012, -0.1, 0));
		assert.isFalse(insideAirfoil(n0012, 1.1, 0));
	});

	test('格子から読んだ速さは、その場で出した値に近い', () => {
		const field = flowField(n2412, -1, 2, -1, 1, 0.05);
		const a = 5 * DEG;
		for (const [x, y] of [[-0.5, 0.3], [0.5, 0.2], [1.5, -0.4], [0.5, -0.3]] as const) {
			const s = sampleField(field, Math.cos(a), Math.sin(a), x, y);
			assert.isNotNull(s);
			const [u, v] = velocityAt(n2412, a, x, y);
			assert.closeTo(s![0], u, 0.03);
			assert.closeTo(s![1], v, 0.03);
		}
		// 翼の中と範囲の外は読まない
		assert.isNull(sampleField(field, 1, 0, 0.3, 0.01));
		assert.isNull(sampleField(field, 1, 0, 3, 0));
	});
});

describe('簡易のモデル（失速と抗力）', () => {
	test('失速の手前はパネル法の揚力のまま', () => {
		const a = 6 * DEG;
		const s = simpleAero(n2412, a);
		assert.isFalse(s.stalled);
		assert.closeTo(s.cl, surfaceAt(n2412, a).cl, 1e-12);
		assert.isAbove(s.cd, 0.005);
		assert.isBelow(s.cd, 0.03);
	});

	test('失速の先では揚力が落ち、抗力が増える', () => {
		const as = stallAngle(n2412.params) + n2412.alphaZeroLift;
		const before = simpleAero(n2412, as - 0.5 * DEG);
		const after = simpleAero(n2412, as + 5 * DEG);
		assert.isTrue(after.stalled);
		assert.isBelow(after.cl, before.cl);
		assert.isAbove(after.cd, before.cd * 2);
		// 負の側でも失速する
		assert.isTrue(simpleAero(n2412, -30 * DEG).stalled);
		assert.isBelow(simpleAero(n2412, -30 * DEG).cl, 0);
	});

	test('失速の角度は 8°〜18° に収まる', () => {
		assert.closeTo(stallAngle(naca4Params('0012')!) / DEG, 14.4, 1e-9);
		assert.equal(stallAngle(naca4Params('0001')!) / DEG, 8);
		assert.equal(stallAngle(naca4Params('9940')!) / DEG, 18);
	});
});

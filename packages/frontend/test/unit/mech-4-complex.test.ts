/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[nyquist …]（ナイキスト線図）・$[pzmap …]（極・零点の配置）の試験

import { assert, describe, test } from 'vitest';
import { parseTransferFunction } from '@/utility/control.js';
import { formatRoot, groupRoots, nyquist, nyquistBounds, poleZero } from '@/utility/control-complex.js';

function close(actual: number, expected: number, tol = 1e-6) {
	assert.isTrue(Math.abs(actual - expected) <= tol, `${actual} ≠ ${expected}`);
}

const ny = (src: string) => nyquist(parseTransferFunction(src), [-3, 3]);

describe('ナイキストの安定判別', () => {
	test('安定な 3 次遅れ', () => {
		// 閉ループの分母 s^3 + 6s^2 + 11s + 16。ラウスの条件 6·11 > 16 で安定
		const r = ny('10/((s+1)(s+2)(s+3))');
		assert.equal(r.openRight, 0);
		assert.equal(r.closedRight, 0);
		assert.equal(r.encirclements, 0);
		// ω → 0 で G(0) = 10/6
		close(r.points[0][0], 10 / 6, 1e-2);
	});

	test('ゲインを上げると −1 を 2 回囲む', () => {
		// 6·11 < 106 で不安定。右半面の極が 2 つ
		const r = ny('100/((s+1)(s+2)(s+3))');
		assert.equal(r.closedRight, 2);
		assert.equal(r.encirclements, 2);
	});

	test('開ループが不安定でも、反時計回りに囲めば閉ループは安定', () => {
		const r = ny('2/(s-1)');
		assert.equal(r.openRight, 1);
		assert.equal(r.closedRight, 0);
		assert.equal(r.encirclements, -1);
	});

	test('虚軸の上の極', () => {
		const r = ny('1/(s(s+1))');
		assert.equal(r.openAxis, 1);
		assert.equal(r.openRight, 0);
		assert.equal(r.closedRight, 0);
		const m = ny('1/(s^2+1)');
		assert.equal(m.openAxis, 2);
		assert.equal(m.closedAxis, 2);
	});

	test('見る範囲は原点と −1 を入れ、発散する分は切る', () => {
		const b = nyquistBounds(ny('1/(s(s+1))').points);
		assert.isTrue(b.x[0] < -1 && b.x[1] > 0);
		// 積分があるので ω → 0 で |G| → ∞ になるが、範囲は有限
		assert.isTrue(b.y[1] - b.y[0] < 50);
		const s = nyquistBounds(ny('0.1/(s+1)').points);
		assert.isTrue(s.x[0] < -1);
	});
});

describe('極・零点', () => {
	test('共役の組と、減衰係数・固有角周波数', () => {
		const r = poleZero(parseTransferFunction('(s+1)/(s^2+2s+10)'));
		assert.equal(r.poleGroups.length, 1);
		const p = r.poleGroups[0];
		close(p.re, -1);
		close(p.im, 3);
		assert.equal(p.count, 2);
		close(p.zeta!, 1 / Math.sqrt(10));
		close(p.wn!, Math.sqrt(10));
		assert.equal(formatRoot(p), '-1 ± 3j');
		assert.equal(r.zeroGroups.length, 1);
		assert.equal(formatRoot(r.zeroGroups[0]), '-1');
		assert.equal(r.stability, 'stable');
	});

	test('重根はまとめて数える', () => {
		const g = groupRoots(poleZero(parseTransferFunction('1/(s+2)^3')).poles);
		assert.equal(g.length, 1);
		assert.equal(g[0].count, 3);
		close(g[0].re, -2, 1e-3);
	});

	test('安定性', () => {
		assert.equal(poleZero(parseTransferFunction('1/(s(s+1))')).stability, 'marginal');
		assert.equal(poleZero(parseTransferFunction('1/(s^2+4)')).stability, 'marginal');
		assert.equal(poleZero(parseTransferFunction('1/(s-1)')).stability, 'unstable');
		assert.equal(formatRoot(poleZero(parseTransferFunction('1/(s^2+4)')).poleGroups[0]), '± 2j');
	});

	test('範囲は極と零点と原点を入れる', () => {
		const r = poleZero(parseTransferFunction('(s-5)/((s+10)(s+1))'));
		assert.isTrue(r.bounds.x[0] < -10 && r.bounds.x[1] > 5);
		assert.isTrue(r.bounds.y[0] < 0 && r.bounds.y[1] > 0);
	});
});

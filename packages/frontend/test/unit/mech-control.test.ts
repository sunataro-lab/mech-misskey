/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey: 制御の図（$[bode] / $[step] / $[pid]）の芯の試験

import { assert, describe, test } from 'vitest';
import {
	ControlError, autoTimeSpan, mulPoly, bode, closedLoopPid, formatPoly, isStable, parseTransferFunction, polyRoots, splitControlSource, stepResponse,
} from '@/utility/control.js';
import type { Complex } from '@/utility/control.js';
import { formatTf } from '@/utility/control-view.js';

function assertCode(fn: () => unknown, code: string) {
	try {
		fn();
	} catch (err) {
		assert.instanceOf(err, ControlError);
		assert.equal((err as ControlError).code, code);
		return;
	}
	assert.fail(`${code} が出なかった`);
}

const sortRoots = (rs: Complex[]) => [...rs].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

describe('伝達関数の式', () => {
	test('基本の形', () => {
		assert.deepEqual(parseTransferFunction('(s+1)/(s^2+2s+10)'), { num: [1, 1], den: [10, 2, 1] });
		assert.deepEqual(parseTransferFunction('10/(s+1)^2'), { num: [10], den: [1, 2, 1] });
		assert.deepEqual(parseTransferFunction('2s'), { num: [0, 2], den: [1] });
		assert.deepEqual(parseTransferFunction('s^-1'), { num: [1], den: [0, 1] });
		assert.deepEqual(parseTransferFunction('s^(2)'), { num: [0, 0, 1], den: [1] });
		assert.deepEqual(parseTransferFunction('(s + 1) * (s - 1)'), { num: [-1, 0, 1], den: [1] });
		assert.deepEqual(parseTransferFunction('1/(s+1) + 1/(s+2)'), { num: [3, 2], den: [2, 3, 1] });
		assert.deepEqual(parseTransferFunction('1.5e1/(0.5s+1)'), { num: [30], den: [2, 1] });
	});

	test('掛け算の省略は / より強い（1/s(s+1) は 1/(s(s+1))）', () => {
		assert.deepEqual(parseTransferFunction('1/s(s+1)'), { num: [1], den: [0, 1, 1] });
		assert.deepEqual(parseTransferFunction('1/(s(s+1)(s+2))'), { num: [1], den: [0, 2, 3, 1] });
		assert.deepEqual(parseTransferFunction('-s(s+1)'), { num: [0, -1, -1], den: [1] });
	});

	test('分母の最高次を 1 にそろえ、共通の s^k を外す', () => {
		assert.deepEqual(parseTransferFunction('2/(2s+4)'), { num: [1], den: [2, 1] });
		assert.deepEqual(parseTransferFunction('s/(s(s+1))'), { num: [1], den: [1, 1] });
		// s 以外の共通の因子は外さない（極と零点が重なったまま描く）
		assert.deepEqual(parseTransferFunction('(s+2)/(s+2)'), { num: [2, 1], den: [2, 1] });
	});

	test('読めないもの', () => {
		for (const src of ['', 's+', '2 3', 'x', '(s+1', 's^1.5', 's^', ')(', 'exp(s)', '1/s/']) {
			assertCode(() => parseTransferFunction(src), 'syntax');
		}
		assertCode(() => parseTransferFunction('1'.repeat(301)), 'syntax');
		assertCode(() => parseTransferFunction('1/0'), 'zeroDenominator');
		assertCode(() => parseTransferFunction('1/(s-s)'), 'zeroDenominator');
		assertCode(() => parseTransferFunction('1/s^11'), 'degree');
		assertCode(() => parseTransferFunction('(s+1)^15'), 'degree');
		// 指数そのものが大きすぎるものは、展開する前に断る
		assertCode(() => parseTransferFunction('(s+1)^30'), 'syntax');
	});
});

describe('根', () => {
	test('実数の根と複素数の根', () => {
		const r1 = sortRoots(polyRoots([2, 3, 1]));
		assert.closeTo(r1[0][0], -2, 1e-9);
		assert.closeTo(r1[1][0], -1, 1e-9);
		const r2 = sortRoots(polyRoots([10, 2, 1]));
		assert.closeTo(r2[0][0], -1, 1e-9);
		assert.closeTo(Math.abs(r2[0][1]), 3, 1e-9);
		assert.deepEqual(polyRoots([0, 0, 1]), [[0, 0], [0, 0]]);
	});

	test('10 次でも根が式を満たす', () => {
		// (s+1)(s+2)…(s+10)
		let p = [1];
		for (let k = 1; k <= 10; k++) p = mulPoly(p, [k, 1]);
		const roots = sortRoots(polyRoots(p)).map(([re]) => re);
		roots.forEach((re, i) => assert.closeTo(re, -10 + i, 1e-4));
	});

	test('安定の判定', () => {
		assert.isTrue(isStable([10, 2, 1]));
		assert.isFalse(isStable([-1, 1]));
		// 原点の極は安定に入れない
		assert.isFalse(isStable([0, 1, 1]));
	});
});

describe('ボード線図', () => {
	test('一次遅れの ω = 1 で −3 dB・−45°', () => {
		const r = bode(parseTransferFunction('1/(s+1)'), [0, 0], 2);
		assert.closeTo(r.points[0].gainDb, -3.0103, 1e-3);
		assert.closeTo(r.points[0].phaseDeg, -45, 1e-6);
	});

	test('非最小位相 (1 − s)/(1 + s) は 0° から −180°', () => {
		const r = bode(parseTransferFunction('(1-s)/(1+s)'), [-3, 3]);
		assert.closeTo(r.points[0].phaseDeg, 0, 0.5);
		assert.closeTo(r.points.at(-1)!.phaseDeg, -180, 0.5);
		assert.closeTo(r.points[200].gainDb, 0, 1e-9);
	});

	test('1/(s(s+1)(s+2)) のゲイン余裕は 20log10(6) dB（ω = √2）、位相余裕は約 53.4°', () => {
		const r = bode(parseTransferFunction('1/(s(s+1)(s+2))'), [-2, 2], 2000);
		assert.isNotNull(r.gainMargin);
		assert.closeTo(r.gainMargin!.db, 20 * Math.log10(6), 0.01);
		assert.closeTo(r.gainMargin!.w, Math.SQRT2, 0.005);
		assert.isNotNull(r.phaseMargin);
		assert.closeTo(r.phaseMargin!.deg, 53.4, 0.1);
		assert.closeTo(r.phaseMargin!.w, 0.446, 0.002);
	});

	test('交差しなければ null', () => {
		const r = bode(parseTransferFunction('1/(s+1)'), [-2, 2]);
		assert.isNull(r.gainMargin);
		assert.isNull(r.phaseMargin);
	});
});

describe('ステップ応答', () => {
	test('一次遅れ 1/(s+1)', () => {
		const r = stepResponse(parseTransferFunction('1/(s+1)'), 10);
		const at1 = r.points.find(([t]) => t >= 1 - 1e-9)!;
		assert.closeTo(at1[1], 1 - Math.exp(-at1[0]), 1e-6);
		assert.isTrue(r.stable);
		assert.equal(r.finalValue, 1);
		assert.closeTo(r.riseTime!, Math.log(9), 0.02);
		assert.closeTo(r.overshoot!, 0, 1e-6);
		assert.closeTo(r.settlingTime!, Math.log(50), 0.05);
	});

	test('二次系 10/(s^2+2s+10) のオーバーシュート', () => {
		const zeta = 1 / Math.sqrt(10);
		const expected = Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta ** 2)) * 100;
		const r = stepResponse(parseTransferFunction('10/(s^2+2s+10)'), 8);
		assert.closeTo(r.overshoot!, expected, 0.2);
	});

	test('分子と分母の次数が同じなら、t = 0 で飛ぶ', () => {
		const r = stepResponse(parseTransferFunction('(s+2)/(s+1)'), 10);
		assert.closeTo(r.points[0][1], 1, 1e-12);
		assert.equal(r.finalValue, 2);
		assert.closeTo(r.points.at(-1)![1], 2, 1e-3);
	});

	test('定数', () => {
		const r = stepResponse(parseTransferFunction('3'), 1);
		assert.isTrue(r.points.every(([, y]) => y === 3));
	});

	test('不安定なものは最終値を出さない', () => {
		const r = stepResponse(parseTransferFunction('1/(s-1)'), 5);
		assert.isFalse(r.stable);
		assert.isNull(r.finalValue);
		assert.closeTo(r.points.at(-1)![1], Math.exp(5) - 1, 0.01 * Math.exp(5));
	});

	test('発散したら打ち切る', () => {
		const r = stepResponse(parseTransferFunction('1/(s-10)'), 10);
		assert.isTrue(r.diverged);
	});

	test('プロパーでないもの、重すぎるもの', () => {
		assertCode(() => stepResponse(parseTransferFunction('s^2/(s+1)'), 1), 'improper');
		const stiff = parseTransferFunction('1/((s+1000)(s+0.001))');
		// 時間を書けば重すぎるときは止める。自動の時間は上限に収まるよう縮め、整定していないと出す
		assertCode(() => stepResponse(stiff, 6000), 'tooHeavy');
		const r = stepResponse(stiff, autoTimeSpan(stiff));
		assert.isNull(r.settlingTime);
	});

	test('見る時間の長さ', () => {
		assert.closeTo(autoTimeSpan(parseTransferFunction('1/(s+1)')), 6, 1e-9);
		assert.closeTo(autoTimeSpan(parseTransferFunction('1/(s+0.5)(s+10)')), 12, 1e-6);
	});
});

describe('PID の閉ループ', () => {
	test('P だけ', () => {
		assert.deepEqual(closedLoopPid(parseTransferFunction('1/(s+1)'), 1, 0, 0), { num: [1], den: [2, 1] });
	});

	test('PI', () => {
		// C = (2s + 1)/s、T = (2s + 1)/(s^2 + 3s + 1)
		assert.deepEqual(closedLoopPid(parseTransferFunction('1/(s+1)'), 2, 1, 0), { num: [1, 2], den: [1, 3, 1] });
	});

	test('I があれば定常偏差が 0', () => {
		const r = stepResponse(closedLoopPid(parseTransferFunction('1/(s(s+1))'), 2, 0.5, 1), 40);
		assert.isTrue(r.stable);
		assert.closeTo(r.finalValue!, 1, 1e-12);
	});

	test('つまみが全部 0 なら出力は 0', () => {
		const r = stepResponse(closedLoopPid(parseTransferFunction('1/(s+1)'), 0, 0, 0), 5);
		assert.isTrue(r.points.every(([, y]) => y === 0));
	});
});

describe('中身の分け方と表示', () => {
	test('式とつまみ', () => {
		assert.deepEqual(splitControlSource('1/(s(s+1)) kp=2 ki=0.5', ['kp', 'ki', 'kd']), { expr: '1/(s(s+1))', options: { kp: 2, ki: 0.5 } });
		assert.deepEqual(splitControlSource('(s + 1) / (s^2 + 1)', []), { expr: '(s + 1) / (s^2 + 1)', options: {} });
		assert.isNull(splitControlSource('1/s kp=1 kp=2', ['kp']));
		assert.isNull(splitControlSource('1/s foo=1', ['kp']));
		assert.isNull(splitControlSource('1/s kp=a', ['kp']));
		assert.isNull(splitControlSource('kp=1', ['kp']));
	});

	test('式の表示', () => {
		assert.equal(formatPoly([10, 2, 1]), 's^2 + 2s + 10');
		assert.equal(formatPoly([1, -1]), '-s + 1');
		assert.equal(formatPoly([0, 1]), 's');
		assert.equal(formatPoly([0]), '0');
		assert.equal(formatTf(parseTransferFunction('(s+1)/(s^2+2s+10)')), '(s + 1) / (s^2 + 2s + 10)');
		assert.equal(formatTf(parseTransferFunction('10/(s+1)')), '10 / (s + 1)');
		assert.equal(formatTf(parseTransferFunction('2s')), '2s');
	});
});

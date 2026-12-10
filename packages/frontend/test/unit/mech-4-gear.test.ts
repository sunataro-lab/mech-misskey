/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[gear …]（インボリュート平歯車）の試験

import { assert, describe, test } from 'vitest';
import { gearDims, gearOutlinePath, inv, invInverse, parseGear } from '@/utility/gear.js';

function close(actual: number, expected: number, tol = 1e-9) {
	assert.isTrue(Math.abs(actual - expected) <= tol, `${actual} ≠ ${expected}`);
}

describe('$[gear …] の中身', () => {
	test('書き方', () => {
		assert.deepEqual(parseGear('m2 z20'), { module: 2, teeth: [20], pressureAngle: 20, shift: [0] });
		assert.deepEqual(parseGear('m=2.5 z=20 z=40 pa=14.5'), { module: 2.5, teeth: [20, 40], pressureAngle: 14.5, shift: [0, 0] });
		assert.deepEqual(parseGear('m1 z12 z30 x=0.5,-0.2'), { module: 1, teeth: [12, 30], pressureAngle: 20, shift: [0.5, -0.2] });
		// 転位係数を 1 つだけ書くと、歯車 1 の分
		assert.deepEqual(parseGear('m1 z12 z30 x=0.5')?.shift, [0.5, 0]);
	});

	test('読めないもの', () => {
		assert.isNull(parseGear(''));
		assert.isNull(parseGear('z20'));
		assert.isNull(parseGear('m2'));
		assert.isNull(parseGear('m2 z20 z30 z40'));
		assert.isNull(parseGear('m2 z5'));
		assert.isNull(parseGear('m2 z20.5'));
		assert.isNull(parseGear('m0 z20'));
		assert.isNull(parseGear('m2 z20 pa=45'));
		assert.isNull(parseGear('m2 z20 x=0.1,0.2'));
		assert.isNull(parseGear('m2 z20 foo=1'));
		assert.isNull(parseGear('m2 m3 z20'));
	});
});

describe('寸法', () => {
	test('インボリュート関数', () => {
		const a = 20 * Math.PI / 180;
		close(inv(a), 0.014904383867336446, 1e-15);
		close(invInverse(inv(a)), a, 1e-12);
		close(invInverse(inv(0.5)), 0.5, 1e-12);
	});

	test('標準の 1 枚（m2 z20）', () => {
		const r = gearDims(parseGear('m2 z20')!);
		const g = r.gears[0];
		close(g.d, 40);
		close(g.da, 44);
		close(g.df, 35);
		close(g.db, 40 * Math.cos(20 * Math.PI / 180));
		close(g.s, Math.PI);
		close(r.pitch, 2 * Math.PI);
		assert.isFalse(g.undercut);
		assert.isTrue(g.sa > 0);
		assert.isNull(r.pair);
	});

	test('標準のかみ合い（m2 z20 z40）', () => {
		const r = gearDims(parseGear('m2 z20 z40')!);
		close(r.pair!.a, 60, 1e-9);
		close(r.pair!.ratio, 2);
		close(r.pair!.operatingAngle, 20, 1e-9);
		// かみ合い率（手計算で約 1.635）
		close(r.pair!.contactRatio, 1.635, 2e-3);
	});

	test('転位したかみ合いは中心距離が広がる', () => {
		const r = gearDims(parseGear('m2 z12 z30 x=0.5,0')!);
		assert.isTrue(r.pair!.a > 42);
		assert.isTrue(r.pair!.operatingAngle > 20);
		// 転位の和が正なら、中心距離の増え方は (x1 + x2)m より少し小さい
		assert.isTrue(r.pair!.a - 42 < 0.5 * 2);
		assert.isTrue(r.pair!.a - 42 > 0.8 * 0.5 * 2);
	});

	test('切り下げと、歯先のとがり', () => {
		assert.isTrue(gearDims(parseGear('m2 z12')!).gears[0].undercut);
		assert.isFalse(gearDims(parseGear('m2 z18')!).gears[0].undercut);
		// 転位で切り下げを避ける（z12 なら x ≥ 1 − 12 sin²20° / 2 ≈ 0.30）
		assert.isFalse(gearDims(parseGear('m2 z12 x=0.35')!).gears[0].undercut);
		assert.isTrue(gearDims(parseGear('m2 z8 x=1.2')!).gears[0].sa <= 0);
	});
});

describe('歯形', () => {
	test('歯の数だけ歯先の円弧がある', () => {
		const path = gearOutlinePath(20, 2, 20, 0);
		// 歯 1 枚に歯先と歯底の円弧が 1 つずつ
		assert.equal(path.match(/A /g)?.length, 40);
		assert.isTrue(path.startsWith('M '));
		assert.isTrue(path.endsWith('Z'));
	});

	test('点は歯底円と歯先円の間にある', () => {
		const path = gearOutlinePath(15, 1, 20, 0.2);
		// M・L は 2 つの数、A は最後の 2 つの数が点
		const nums = path.split(/(?=[MLAZ])/).filter(c => c[0] !== 'Z').map(c => c.slice(1).trim().split(/\s+/).map(Number).slice(-2));
		const rf = (15 - 2.5 + 0.4) / 2;
		const ra = (15 + 2 + 0.4) / 2;
		for (const [x, y] of nums) {
			const r = Math.hypot(x, y);
			assert.isTrue(r >= rf - 1e-3 && r <= ra + 1e-3, `r = ${r}`);
		}
	});
});

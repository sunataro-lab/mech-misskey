/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey 2026.11.1-mech.2 で足したもの（リンク機構 $[linkage]・STL の 3D 表示）の試験

import { assert, describe, test } from 'vitest';
import * as mfm from 'mfm-js';
import { fnChildText, parseLinkage } from '@@/js/mfm-extra.js';
import type { LinkageParams } from '@@/js/mfm-extra.js';
import { advanceMotion, classifyLinkage, crankRange, initialMotion, sampleCycle, solveLinkage } from '@/utility/linkage.js';
import { formatDimensions, isStlFile } from '@/utility/stl.js';

function firstFn(input: string): mfm.MfmFn {
	const node = mfm.parse(input)[0];
	if (node.type !== 'fn') throw new Error(`fn でない: ${node.type}`);
	return node;
}

function lengths(ground: number, crank: number, coupler: number, rocker: number, point: LinkageParams['point'] = null): LinkageParams {
	return { ground, crank, coupler, rocker, point };
}

const dist = ([x1, y1]: [number, number], [x2, y2]: [number, number]) => Math.hypot(x2 - x1, y2 - y1);

describe('$[linkage …] の中身', () => {
	test('名前つきで書く', () => {
		const text = fnChildText(firstFn('$[linkage ground=100 crank=40 coupler=120 rocker=80]'));
		assert.deepEqual(parseLinkage(text), lengths(100, 40, 120, 80));
	});

	test('先頭の 4bar、短い名前、順番の入れ替え', () => {
		assert.deepEqual(parseLinkage('4bar c=80 b=120 a=40 d=100'), lengths(100, 40, 120, 80));
	});

	test('4 つの数を位置で書く', () => {
		assert.deepEqual(parseLinkage('100 40 120 80'), lengths(100, 40, 120, 80));
		assert.deepEqual(parseLinkage('100 40.5 120 80'), lengths(100, 40.5, 120, 80));
	});

	test('中間節の上の点', () => {
		assert.deepEqual(parseLinkage('100 40 120 80 point=60,20'), lengths(100, 40, 120, 80, { along: 60, offset: 20 }));
		assert.deepEqual(parseLinkage('100 40 120 80 p=60'), lengths(100, 40, 120, 80, { along: 60, offset: 0 }));
		assert.deepEqual(parseLinkage('100 40 120 80 point=-10,-5'), lengths(100, 40, 120, 80, { along: -10, offset: -5 }));
	});

	test('読めないものは null', () => {
		// 足りない
		assert.isNull(parseLinkage('ground=100 crank=40 coupler=120'));
		assert.isNull(parseLinkage('100 40 120'));
		assert.isNull(parseLinkage(''));
		// 同じ名前が 2 回
		assert.isNull(parseLinkage('ground=100 ground=90 crank=40 coupler=120 rocker=80'));
		// 位置と名前を混ぜる
		assert.isNull(parseLinkage('100 crank=40 coupler=120 rocker=80'));
		// 知らない名前
		assert.isNull(parseLinkage('ground=100 crank=40 coupler=120 slider=80'));
		// 0・負の長さ、桁が多すぎる、上限を超える、数でない
		assert.isNull(parseLinkage('0 40 120 80'));
		assert.isNull(parseLinkage('-100 40 120 80'));
		assert.isNull(parseLinkage('100 40.1234 120 80'));
		assert.isNull(parseLinkage('100000 40 120 80'));
		assert.isNull(parseLinkage('10001 40 120 80'));
		assert.isNull(parseLinkage('1e3 40 120 80'));
		assert.isNull(parseLinkage('Infinity 40 120 80'));
		// 長さの比が大きすぎる
		assert.isNull(parseLinkage('10000 1 120 80'));
		// 点の書き方
		assert.isNull(parseLinkage('100 40 120 80 point=1,2,3'));
		assert.isNull(parseLinkage('100 40 120 80 point=a'));
		assert.isNull(parseLinkage('100 40 120 80 point=1 point=2'));
	});
});

describe('4 節リンク機構の種類（グラスホフの条件）', () => {
	test('クランクロッカー: 最短が原動節', () => {
		assert.equal(classifyLinkage(lengths(100, 40, 120, 80)), 'crankRocker');
		assert.deepEqual(crankRange(lengths(100, 40, 120, 80)), { full: true });
	});

	test('両クランク: 最短が固定節', () => {
		assert.equal(classifyLinkage(lengths(40, 100, 120, 80)), 'doubleCrank');
		assert.deepEqual(crankRange(lengths(40, 100, 120, 80)), { full: true });
	});

	test('ロッカークランク: 最短が従動節（原動節は往復）', () => {
		assert.equal(classifyLinkage(lengths(100, 80, 120, 40)), 'rockerCrank');
		assert.isFalse(crankRange(lengths(100, 80, 120, 40))?.full);
	});

	test('グラスホフの両てこ: 最短が中間節', () => {
		assert.equal(classifyLinkage(lengths(100, 80, 40, 120)), 'doubleRocker');
		assert.isFalse(crankRange(lengths(100, 80, 40, 120))?.full);
	});

	test('非グラスホフ', () => {
		assert.equal(classifyLinkage(lengths(100, 75, 85, 70)), 'tripleRocker');
		assert.isFalse(crankRange(lengths(100, 75, 85, 70))?.full);
	});

	test('変化点の機構（平行四辺形）は 1 回転として扱う', () => {
		assert.equal(classifyLinkage(lengths(100, 40, 100, 40)), 'changePoint');
		assert.deepEqual(crankRange(lengths(100, 40, 100, 40)), { full: true });
	});

	test('組み立てられない', () => {
		assert.equal(classifyLinkage(lengths(100, 10, 10, 10)), 'unassemblable');
		assert.isNull(crankRange(lengths(100, 10, 10, 10)));
		// 一直線に伸びきった 1 つの姿勢でしか組めない（100 = 40 + 30 + 30）
		assert.isNull(crankRange(lengths(100, 40, 30, 30)));
	});
});

describe('4 節リンク機構の位置', () => {
	const cases: [string, LinkageParams][] = [
		['クランクロッカー', lengths(100, 40, 120, 80, { along: 60, offset: 20 })],
		['両クランク', lengths(40, 100, 120, 80)],
		['ロッカークランク', lengths(100, 80, 120, 40)],
		['両てこ', lengths(100, 80, 40, 120)],
		['非グラスホフ', lengths(100, 75, 85, 70)],
	];

	for (const [name, params] of cases) {
		test(`${name}: 一巡りのどの姿勢でも節の長さが保たれる`, () => {
			const range = crankRange(params);
			assert.isNotNull(range);
			if (range == null) return;
			const poses = sampleCycle(params, range, 120);
			assert.isAtLeast(poses.length, 100);
			for (const pose of poses) {
				assert.closeTo(dist(pose.o2, pose.a), params.crank, 1e-6);
				assert.closeTo(dist(pose.a, pose.b), params.coupler, 1e-6);
				assert.closeTo(dist(pose.o4, pose.b), params.rocker, 1e-6);
				if (params.point != null) {
					assert.isNotNull(pose.p);
					if (pose.p == null) continue;
					assert.closeTo(dist(pose.a, pose.p), Math.hypot(params.point.along, params.point.offset), 1e-6);
				}
			}
		});
	}

	test('往復の範囲の端でも組み立てられる', () => {
		const params = lengths(100, 75, 85, 70);
		const range = crankRange(params);
		if (range == null || range.full) throw new Error('往復の範囲でない');
		assert.isNotNull(solveLinkage(params, range.min, 1));
		assert.isNotNull(solveLinkage(params, range.max, -1));
		// 範囲の外では組み立てられない
		assert.isNull(solveLinkage(params, range.max + 0.05, 1));
	});

	test('往復では端で向きと組み立ての向きが入れ替わり、範囲の外に出ない', () => {
		const params = lengths(100, 80, 120, 40);
		const range = crankRange(params);
		if (range == null || range.full) throw new Error('往復の範囲でない');
		let motion = initialMotion(range);
		let flips = 0;
		for (let i = 0; i < 500; i++) {
			const next = advanceMotion(range, motion, 0.05);
			if (next.branch !== motion.branch) flips++;
			assert.isAtLeast(next.theta, range.min - 1e-12);
			assert.isAtMost(next.theta, range.max + 1e-12);
			assert.isNotNull(solveLinkage(params, next.theta, next.branch));
			motion = next;
		}
		assert.isAtLeast(flips, 2);
	});

	test('1 回転では角度が 0〜2π に収まり、組み立ての向きは変わらない', () => {
		const range = crankRange(lengths(100, 40, 120, 80));
		if (range == null) throw new Error('組み立てられない');
		let motion = initialMotion(range);
		for (let i = 0; i < 300; i++) {
			motion = advanceMotion(range, motion, 0.1);
			assert.isAtLeast(motion.theta, 0);
			assert.isBelow(motion.theta, 2 * Math.PI);
			assert.equal(motion.branch, 1);
		}
	});
});

describe('STL の判定', () => {
	test('型が model/stl', () => {
		assert.isTrue(isStlFile({ type: 'model/stl', name: 'part' }));
		assert.isTrue(isStlFile({ type: 'model/x.stl-binary', name: 'part.bin' }));
	});

	test('octet-stream は拡張子で見る（ほかのサーバーや、前に上げたファイル）', () => {
		assert.isTrue(isStlFile({ type: 'application/octet-stream', name: 'bracket.stl' }));
		assert.isTrue(isStlFile({ type: 'application/octet-stream', name: 'Bracket.STL' }));
		assert.isFalse(isStlFile({ type: 'application/octet-stream', name: 'bracket.step' }));
		assert.isFalse(isStlFile({ type: 'application/octet-stream', name: 'stl' }));
	});

	test('ほかの型なら拡張子が .stl でも STL にしない', () => {
		assert.isFalse(isStlFile({ type: 'image/png', name: 'fake.stl' }));
		assert.isFalse(isStlFile({ type: 'application/zip', name: 'parts.stl' }));
	});

	test('寸法の表示は有効数字 3 桁', () => {
		assert.equal(formatDimensions([123.456, 10, 0.012345]), '123 × 10 × 0.0123');
		assert.equal(formatDimensions([0, 1.5, 2000]), '0 × 1.5 × 2000');
	});
});

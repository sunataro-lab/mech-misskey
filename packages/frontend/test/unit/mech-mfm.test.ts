/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM（翼型・カウントダウン）の試験

import { assert, describe, test } from 'vitest';
import * as mfm from 'mfm-js';
import { fnChildText, parseCountdownTime, parseNacaCode } from '@@/js/mfm-extra.js';
import { naca4Camber, naca4Params, naca4Shape, naca4Thickness } from '@/utility/naca4.js';
import { formatCountdown } from '@/utility/countdown.js';

function firstFn(input: string): mfm.MfmFn {
	const node = mfm.parse(input)[0];
	if (node.type !== 'fn') throw new Error(`fn でない: ${node.type}`);
	return node;
}

describe('$[naca …] の中身', () => {
	test('4 桁の番号を受ける', () => {
		assert.equal(parseNacaCode(fnChildText(firstFn('$[naca 2412]'))), '2412');
		assert.equal(parseNacaCode('0012'), '0012');
		assert.equal(parseNacaCode('NACA 4415'), '4415');
	});

	test('読めないものは null', () => {
		assert.isNull(parseNacaCode('241'));
		assert.isNull(parseNacaCode('23012'));
		assert.isNull(parseNacaCode('2412x'));
		// キャンバーがあるのに位置が 0
		assert.isNull(parseNacaCode('2012'));
		// 厚み 0
		assert.isNull(parseNacaCode('2400'));
	});
});

describe('NACA 4 桁の式', () => {
	test('2412 の値', () => {
		assert.deepEqual(naca4Params('2412'), { m: 0.02, p: 0.4, t: 0.12 });
	});

	test('厚みの分布の最大は t（x ≒ 0.3）', () => {
		let max = 0;
		for (let i = 0; i <= 1000; i++) {
			max = Math.max(max, 2 * naca4Thickness(i / 1000, 0.12));
		}
		assert.approximately(max, 0.12, 0.0005);
	});

	test('後縁で閉じる', () => {
		assert.approximately(naca4Thickness(1, 0.12), 0, 1e-12);
	});

	test('キャンバー線の最大は m、位置は p', () => {
		assert.approximately(naca4Camber(0.4, 0.02, 0.4).yc, 0.02, 1e-12);
		assert.approximately(naca4Camber(0.4, 0.02, 0.4).slope, 0, 1e-12);
		assert.approximately(naca4Camber(0, 0.02, 0.4).yc, 0, 1e-12);
		assert.approximately(naca4Camber(1, 0.02, 0.4).yc, 0, 1e-12);
	});

	test('0012 は上下が対称', () => {
		const params = naca4Params('0012');
		assert.isNotNull(params);
		const { upper, lower } = naca4Shape(params!, 40);
		for (let i = 0; i < upper.length; i++) {
			assert.approximately(upper[i][0], lower[i][0], 1e-12);
			assert.approximately(upper[i][1], -lower[i][1], 1e-12);
		}
	});

	test('前縁から後縁まで（余弦の間隔）', () => {
		const { camber } = naca4Shape(naca4Params('2412')!, 80);
		assert.equal(camber.length, 80);
		assert.approximately(camber[0][0], 0, 1e-12);
		assert.approximately(camber[79][0], 1, 1e-12);
		// 前縁の近くの間隔は中ほどより細かい
		assert.isBelow(camber[1][0] - camber[0][0], camber[40][0] - camber[39][0]);
	});
});

describe('$[countdown …] の中身', () => {
	test('時差つきの ISO 8601', () => {
		assert.equal(parseCountdownTime(fnChildText(firstFn('$[countdown 2026-12-10T12:00:00Z]'))), Date.UTC(2026, 11, 10, 12, 0, 0));
		assert.equal(parseCountdownTime('2026-12-10T21:00+09:00'), Date.UTC(2026, 11, 10, 12, 0, 0));
		assert.equal(parseCountdownTime('2026-12-10 12:00:30.5Z'), Date.UTC(2026, 11, 10, 12, 0, 30, 500));
	});

	test('UNIX 時刻の秒', () => {
		assert.equal(parseCountdownTime('1796904000'), 1796904000 * 1000);
	});

	test('時差の無い日時と、ありえない日時は null', () => {
		assert.isNull(parseCountdownTime('2026-12-10T12:00:00'));
		assert.isNull(parseCountdownTime('2026-12-10'));
		assert.isNull(parseCountdownTime('2026-13-10T12:00Z'));
		assert.isNull(parseCountdownTime('2026-12-10T25:00Z'));
		assert.isNull(parseCountdownTime('あした'));
	});
});

describe('カウントダウンの表示', () => {
	test('残りがあるときは T−', () => {
		assert.equal(formatCountdown(((3 * 24 + 4) * 3600 + 5 * 60 + 6) * 1000), 'T−3d 04:05:06');
		assert.equal(formatCountdown(59 * 1000), 'T−00:00:59');
	});

	test('過ぎたら T+', () => {
		assert.equal(formatCountdown(0), 'T+00:00:00');
		assert.equal(formatCountdown(-12 * 1000), 'T+00:00:12');
		assert.equal(formatCountdown(-(26 * 3600) * 1000), 'T+1d 02:00:00');
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[wbal …]（航空機の重量と重心）の試験

import { describe, expect, test } from 'vitest';
import {
	IN_M,
	LB_KG,
	WBAL_ENV_MAX,
	WBAL_ERROR_NAME_MAX,
	WBAL_MAX_ITEMS,
	WBAL_MAX_LENGTH,
	WBAL_PATH_SAMPLES,
	WbalError,
	clipName,
	computeWbal,
	convertInput,
	convertLength,
	convertMoment,
	convertWeight,
	envelopeIsSimple,
	insideEnvelope,
	parseWbal,
} from '@/utility/wbal.js';
import type { WbalPoint } from '@/utility/wbal.js';

function errCode(src: string): string {
	try {
		parseWbal(src);
	} catch (err) {
		if (err instanceof WbalError) return err.code;
		throw err;
	}
	return 'ok';
}

function errDetail(src: string): string {
	try {
		parseWbal(src);
	} catch (err) {
		if (err instanceof WbalError) return err.detail;
		throw err;
	}
	return '';
}

// 原典の数: FAA, Pilot's Handbook of Aeronautical Knowledge, FAA-H-8083-25C (2023), Chapter 10,
// Figure 10-5 "Example of weight and balance computations"。
// 項目（lb・in・in-lb）: 空虚重量 2,100 @ 78.3（164,430）、前席 340 @ 85.0（28,900）、後席 350 @ 121.0（42,350）、
// 燃料 450 @ 75.0（33,750）、手荷物 1 80 @ 150.0（12,000）。合計 3,320 lb・281,430 in-lb・重心 84.8 in。
// 限界: 最大全備重量 3,400 lb、重心の範囲 78〜86 in（包絡線はこの長方形として書く。重さの下限 0 は自分で置いた）
const PHAK_ITEMS = 'empty=2100@78.3 front=340@85 rear=350@121 fuel=450@75 bag1=80@150';
const PHAK_ENV = 'env=78,0;78,3400;86,3400;86,0';
const PHAK = `${PHAK_ITEMS} ${PHAK_ENV} units=us`;

describe('$[wbal] の読み方', () => {
	test('項目・単位・包絡線・燃料', () => {
		const a = parseWbal(`${PHAK} burn=150`);
		expect(a.units).toBe('us');
		expect(a.items.map(it => it.name)).toEqual(['empty', 'front', 'rear', 'fuel', 'bag1']);
		expect(a.items[0]).toEqual({ name: 'empty', weight: 2100, arm: 78.3 });
		expect(a.env).toEqual([{ x: 78, w: 0 }, { x: 78, w: 3400 }, { x: 86, w: 3400 }, { x: 86, w: 0 }]);
		expect(a.burn).toBe(150);
	});

	test('既定は SI で、包絡線と燃料は無し', () => {
		const a = parseWbal('empty=600@2.1 pilot=80@2.0');
		expect(a.units).toBe('si');
		expect(a.env).toBeNull();
		expect(a.burn).toBeNull();
		// 大文字は通さない（takeoff・attitude とそろえる）
		expect(errCode('a=1@1 units=SI')).toBe('option');
		expect(errDetail('a=1@1 units=US')).toBe('units');
	});

	test('負の腕・重さ 0 の項目・負号（−）', () => {
		const a = parseWbal('oil=5@−0.8 empty=600@2.1 pax=0@3');
		expect(a.items[0].arm).toBe(-0.8);
		expect(a.items[2].weight).toBe(0);
	});

	test('長すぎる・形が違う・重複', () => {
		expect(errCode('a=1@1 ' + 'x'.repeat(WBAL_MAX_LENGTH))).toBe('tooLong');
		expect(errCode('a=1@1 b')).toBe('syntax');
		expect(errCode('a=1@1 a=2@2')).toBe('syntax');
		expect(errCode('a=1@1 units=us units=si')).toBe('syntax');
	});

	test('知らない引数・読めない値', () => {
		expect(errCode('a=1@1 unit=us')).toBe('option');
		expect(errDetail('a=1@1 unit=us')).toBe('unit');
		expect(errCode('a=1@1 units=metric')).toBe('option');
		expect(errCode('a=x@1')).toBe('option');
		expect(errCode('a=1@')).toBe('option');
		expect(errCode('a=1@2@3')).toBe('option');
		expect(errCode('a=1@1 fuel=10@1 burn=abc')).toBe('option');
		expect(errDetail('a=1@1 fuel=10@1 burn=abc')).toBe('burn');
	});

	test('名前の形が違う項目は、名前を挙げて断る', () => {
		// 英字で始まらない名前（以前は syntax で汎用の文しか出なかった）
		expect(errCode('燃料=110@2.4')).toBe('option');
		expect(errDetail('燃料=110@2.4')).toBe('燃料');
		expect(errDetail('empty=600@2.1 1st=80@3')).toBe('1st');
		expect(errDetail('empty=600@2.1 a-b=80@3')).toBe('a-b');
		expect(errDetail('empty=600@2.1 _x=80@3')).toBe('_x');
		// _ の連続は通さない（原文の中で __ が対になると mfm-js が太字として読む）
		expect(errCode('empty=600@2.1 seat__1__=80@3')).toBe('option');
		expect(errDetail('empty=600@2.1 seat__1__=80@3')).toBe('seat__1__');
		expect(errDetail('empty=600@2.1 seat__1=80@3')).toBe('seat__1');
		// _ が 1 つずつなら通る
		expect(errCode('empty=600@2.1 seat_1_r=80@3 bag_=1@1')).toBe('ok');
		// = の前に名前が無い・= が無い語は今までどおり syntax
		expect(errCode('a=1@1 =1@1')).toBe('syntax');
		expect(errCode('a=1@1 燃料')).toBe('syntax');
	});

	test('範囲の境', () => {
		expect(errCode('a=0@1 b=2000000@10000')).toBe('ok');
		expect(errCode('a=1@-10000')).toBe('ok');
		expect(errCode('a=-1@1 b=1@1')).toBe('weightRange');
		expect(errDetail('a=-1@1 b=1@1')).toBe('a');
		expect(errCode('a=2000001@1')).toBe('weightRange');
		expect(errCode('a=1@10001')).toBe('armRange');
		expect(errCode('a=1@-10001')).toBe('armRange');
	});

	test('項目の数と名前の長さ', () => {
		expect(errCode('units=us')).toBe('items');
		const many = (n: number) => Array.from({ length: n }, (_, i) => `i${i}=1@1`).join(' ');
		expect(errCode(many(WBAL_MAX_ITEMS))).toBe('ok');
		expect(errCode(many(WBAL_MAX_ITEMS + 1))).toBe('items');
		expect(errCode(`${'n'.repeat(16)}=1@1`)).toBe('ok');
		expect(errCode(`${'n'.repeat(17)}=1@1`)).toBe('name');
	});

	test('エラーの文に入る名前は 16 文字で切って「…」を付ける', () => {
		expect(WBAL_ERROR_NAME_MAX).toBe(16);
		// 長すぎる名前（17 文字）
		expect(errDetail(`${'n'.repeat(17)}=1@1`)).toBe(`${'n'.repeat(16)}…`);
		// 16 文字ちょうどはそのまま（範囲の外の重さで名前を出させる）
		expect(errDetail(`${'m'.repeat(16)}=-1@1`)).toBe('m'.repeat(16));
		// = の前が長い名前の形でない語（原文の上限近くまで）
		const long = `${'燃'.repeat(500)}=1@1`;
		expect(long.length).toBeLessThanOrEqual(WBAL_MAX_LENGTH);
		expect(errDetail(long)).toBe(`${'燃'.repeat(16)}…`);
		// サロゲートペアを割らない
		expect(clipName('🛩'.repeat(20))).toBe(`${'🛩'.repeat(16)}…`);
		expect(clipName('')).toBe('');
		expect(clipName('fuel')).toBe('fuel');
	});

	test('総重量 0', () => {
		expect(errCode('a=0@1 b=0@2')).toBe('zero');
		// 燃料を使い切ると何も残らない
		expect(errCode('fuel=100@2 pax=0@1 burn=100')).toBe('zero');
	});

	test('burn=', () => {
		expect(errCode('a=1@1 burn=1')).toBe('noFuel');
		expect(errCode('a=1@1 fuel=10@1 burn=0')).toBe('burnRange');
		expect(errCode('a=1@1 fuel=10@1 burn=-1')).toBe('burnRange');
		expect(errCode('a=1@1 fuel=10@1 burn=10')).toBe('ok');
		expect(errCode('a=1@1 fuel=10@1 burn=10.001')).toBe('burnRange');
	});

	test('env= の点の数と値', () => {
		expect(errCode('a=1@1 env=0,0;1,0')).toBe('envelope');
		expect(errCode('a=1@1 env=0,0;1,0;1,1')).toBe('ok');
		const ring = (n: number) => Array.from({ length: n }, (_, i) => {
			const t = 2 * Math.PI * i / n;
			return `${(10 + Math.cos(t)).toFixed(6)},${(100 + 10 * Math.sin(t)).toFixed(6)}`;
		}).join(';');
		expect(errCode(`a=1@1 env=${ring(WBAL_ENV_MAX)}`)).toBe('ok');
		expect(errCode(`a=1@1 env=${ring(WBAL_ENV_MAX + 1)}`)).toBe('envelope');
		expect(errCode('a=1@1 env=0,0;1;1,1')).toBe('envelope');
		expect(errCode('a=1@1 env=0,0;1,0,3;1,1')).toBe('envelope');
		expect(errCode('a=1@1 env=0,0;1,x;1,1')).toBe('envelope');
		expect(errCode('a=1@1 env=0,-1;1,0;1,1')).toBe('envelope');
	});

	test('env= の形（自分と交わる・面積 0・同じ点が続く・折り返し）', () => {
		// 蝶ネクタイ形
		expect(errCode('a=1@1 env=0,0;1,1;1,0;0,1')).toBe('envShape');
		// 一直線
		expect(errCode('a=1@1 env=0,0;1,1;2,2')).toBe('envShape');
		// 同じ点が続く
		expect(errCode('a=1@1 env=0,0;1,0;1,0;1,1')).toBe('envShape');
		// 辺が折り返す（0,0 → 2,0 → 1,0 …）
		expect(errCode('a=1@1 env=0,0;2,0;1,0;1,1')).toBe('envShape');
		// 頂点が別の辺に触れる
		expect(errCode('a=1@1 env=0,0;2,0;2,2;1,0;0,2')).toBe('envShape');
	});
});

describe('$[wbal] の計算', () => {
	test('FAA PHAK 第 10 章の例（原典の数）', () => {
		const r = computeWbal(parseWbal(PHAK));
		[164430, 28900, 42350, 33750, 12000].forEach((m, i) => expect(r.rows[i].moment).toBeCloseTo(m, 6));
		expect(r.takeoff.weight).toBe(3320);
		expect(r.takeoff.moment).toBeCloseTo(281430, 6);
		// 原典は小数 1 桁で 84.8 in
		expect(Math.round(r.takeoff.cg * 10) / 10).toBe(84.8);
		// 自分で計算した値: 281430 / 3320 = 84.768072…
		expect(r.takeoff.cg).toBeCloseTo(281430 / 3320, 12);
		// 3,400 lb 以下で 78〜86 in の中
		expect(r.takeoff.inside).toBe(true);
		expect(r.burned).toBeNull();
		expect(r.path).toEqual([]);
		expect(r.pathOut).toBeNull();
	});

	test('包絡線が無ければ判定しない', () => {
		const r = computeWbal(parseWbal(`${PHAK_ITEMS} units=us`));
		expect(r.takeoff.inside).toBeNull();
	});

	test('包絡線の外（重すぎる・後ろすぎる）', () => {
		// 前席を 100 lb 増やすと 3,420 lb で最大全備重量を超える（自己整合）
		const heavy = computeWbal(parseWbal(`empty=2100@78.3 front=440@85 rear=350@121 fuel=450@75 bag1=80@150 ${PHAK_ENV} units=us`));
		expect(heavy.takeoff.weight).toBe(3420);
		expect(heavy.takeoff.inside).toBe(false);
		// 手荷物を 200 lb にすると重心が 86 in より後ろ: (281430 + 120·150)/3440 = 87.04…（自己整合）
		const aft = computeWbal(parseWbal(`empty=2100@78.3 front=340@85 rear=350@121 fuel=450@75 bag1=200@150 ${PHAK_ENV} units=us`));
		expect(aft.takeoff.weight).toBe(3440);
		expect(aft.takeoff.cg).toBeCloseTo((281430 + 120 * 150) / 3440, 10);
		expect(aft.takeoff.inside).toBe(false);
	});

	test('燃料を使った後（自己整合）', () => {
		const r = computeWbal(parseWbal(`${PHAK} burn=150`));
		expect(r.burned).not.toBeNull();
		expect(r.burned!.weight).toBe(3170);
		expect(r.burned!.moment).toBeCloseTo(281430 - 150 * 75, 6);
		expect(r.burned!.cg).toBeCloseTo(270180 / 3170, 12);
		expect(r.burned!.inside).toBe(true);
		expect(r.path.length).toBe(WBAL_PATH_SAMPLES + 1);
		expect(r.path[0].x).toBeCloseTo(r.takeoff.cg, 12);
		expect(r.path[0].w).toBe(3320);
		expect(r.path[WBAL_PATH_SAMPLES].x).toBeCloseTo(r.burned!.cg, 12);
		expect(r.path[WBAL_PATH_SAMPLES].w).toBeCloseTo(3170, 9);
		expect(r.pathOut).toBe(false);
	});

	test('燃料を使う途中の重心は双曲線で、途中で外に出るのを見つける（自己整合）', () => {
		// empty 1000 @ 0、fuel 1000 @ 10。M = 10000 なので、燃料を 2000 − W 使ったとき x_cg(W) = 10 − 10000/W。
		// 離陸時 (5, 2000)、burn=1000 で使い切った後 (0, 1000)。2 点を結ぶ直線は x = (W − 1000)/200 で、
		// 包絡線はその直線の左右 0.5 の平行四辺形にする
		const src = 'empty=1000@0 fuel=1000@10 burn=1000 env=-1,900;0,900;6,2100;5,2100';
		const r = computeWbal(parseWbal(src));
		expect(r.takeoff.cg).toBeCloseTo(5, 12);
		expect(r.burned!.cg).toBeCloseTo(0, 12);
		for (const p of r.path) expect(p.x).toBeCloseTo(10 - 10000 / p.w, 9);
		// 2 つの点は中、途中（W = 1500 で x = 3.33…）は平行四辺形の外（その重さでの幅は 2〜3）
		expect(r.takeoff.inside).toBe(true);
		expect(r.burned!.inside).toBe(true);
		expect(r.pathOut).toBe(true);
	});

	test('NaN を出さない', () => {
		const r = computeWbal(parseWbal('a=0@5 b=1@-3 fuel=2@4 burn=2'));
		for (const v of [r.takeoff.weight, r.takeoff.moment, r.takeoff.cg, r.burned!.weight, r.burned!.moment, r.burned!.cg]) {
			expect(Number.isFinite(v)).toBe(true);
		}
		expect(r.burned!.cg).toBe(-3);
	});
});

describe('包絡線の中と外', () => {
	const rect: WbalPoint[] = [{ x: 78, w: 0 }, { x: 78, w: 3400 }, { x: 86, w: 3400 }, { x: 86, w: 0 }];

	test('長方形: 中・外・辺の上・角', () => {
		expect(insideEnvelope(rect, { x: 82, w: 2000 })).toBe(true);
		expect(insideEnvelope(rect, { x: 77.99, w: 2000 })).toBe(false);
		expect(insideEnvelope(rect, { x: 82, w: 3400.01 })).toBe(false);
		// 辺の上は中
		expect(insideEnvelope(rect, { x: 78, w: 2000 })).toBe(true);
		expect(insideEnvelope(rect, { x: 86, w: 2000 })).toBe(true);
		expect(insideEnvelope(rect, { x: 82, w: 3400 })).toBe(true);
		expect(insideEnvelope(rect, { x: 82, w: 0 })).toBe(true);
		// 角も中
		expect(insideEnvelope(rect, { x: 86, w: 3400 })).toBe(true);
		expect(insideEnvelope(rect, { x: 78, w: 0 })).toBe(true);
		// 辺の延長の上は外
		expect(insideEnvelope(rect, { x: 78, w: 3500 })).toBe(false);
		expect(insideEnvelope(rect, { x: NaN, w: 1 })).toBe(false);
	});

	test('点の向き（時計回り・反時計回り）で変わらない', () => {
		const rev = [...rect].reverse();
		for (const p of [{ x: 82, w: 2000 }, { x: 90, w: 2000 }, { x: 78, w: 100 }]) {
			expect(insideEnvelope(rev, p)).toBe(insideEnvelope(rect, p));
		}
	});

	test('凹んだ包絡線（L 字）', () => {
		const L: WbalPoint[] = [{ x: 0, w: 0 }, { x: 2, w: 0 }, { x: 2, w: 1 }, { x: 1, w: 1 }, { x: 1, w: 2 }, { x: 0, w: 2 }];
		expect(envelopeIsSimple(L)).toBe(true);
		expect(insideEnvelope(L, { x: 0.5, w: 1.5 })).toBe(true);
		expect(insideEnvelope(L, { x: 1.5, w: 0.5 })).toBe(true);
		// 凹みの中は外
		expect(insideEnvelope(L, { x: 1.5, w: 1.5 })).toBe(false);
		// 凹みの辺の上と凹みの角は中
		expect(insideEnvelope(L, { x: 1, w: 1.5 })).toBe(true);
		expect(insideEnvelope(L, { x: 1.5, w: 1 })).toBe(true);
		expect(insideEnvelope(L, { x: 1, w: 1 })).toBe(true);
		// 頂点と同じ高さを右へ伸ばす半直線（交差数の数え落とし・数えすぎ）
		expect(insideEnvelope(L, { x: 0.5, w: 1 })).toBe(true);
		expect(insideEnvelope(L, { x: -0.5, w: 1 })).toBe(false);
		expect(insideEnvelope(L, { x: -0.5, w: 2 })).toBe(false);
	});

	test('よくある形（前の限界が斜めの 5 角形）', () => {
		// 重さ 880 から 1100 で前の限界が 2.00 m から 2.15 m へ動く（SI の例。自己整合）
		const env: WbalPoint[] = [{ x: 2.0, w: 500 }, { x: 2.0, w: 880 }, { x: 2.15, w: 1100 }, { x: 2.4, w: 1100 }, { x: 2.4, w: 500 }];
		// 重さ 990 での前の限界は 2.075 m
		expect(insideEnvelope(env, { x: 2.075, w: 990 })).toBe(true);
		expect(insideEnvelope(env, { x: 2.07, w: 990 })).toBe(false);
		expect(insideEnvelope(env, { x: 2.08, w: 990 })).toBe(true);
	});
});

describe('単位の換算', () => {
	test('定義値', () => {
		expect(LB_KG).toBe(0.45359237);
		expect(IN_M).toBe(0.0254);
		expect(convertWeight(1, 'us', 'si')).toBe(0.45359237);
		expect(convertLength(1, 'us', 'si')).toBe(0.0254);
		expect(convertMoment(1, 'us', 'si')).toBeCloseTo(0.45359237 * 0.0254, 15);
		expect(convertWeight(5, 'si', 'si')).toBe(5);
	});

	test('PHAK の例を SI に直して計算し、US に戻す（往復）', () => {
		const us = parseWbal(`${PHAK} burn=150`);
		const si = convertInput(us, 'si');
		expect(si.units).toBe('si');
		const rs = computeWbal(si);
		const ru = computeWbal(us);
		// 自己整合: 3320 lb = 1505.9267 kg、84.768 in = 2.15311 m
		expect(rs.takeoff.weight).toBeCloseTo(3320 * LB_KG, 9);
		expect(rs.takeoff.moment).toBeCloseTo(281430 * LB_KG * IN_M, 9);
		expect(rs.takeoff.cg).toBeCloseTo(ru.takeoff.cg * IN_M, 12);
		expect(rs.takeoff.inside).toBe(true);
		expect(rs.burned!.cg).toBeCloseTo(ru.burned!.cg * IN_M, 12);
		expect(convertMoment(rs.takeoff.moment, 'si', 'us')).toBeCloseTo(ru.takeoff.moment, 6);
		const back = convertInput(si, 'us');
		expect(back.units).toBe('us');
		back.items.forEach((it, i) => {
			expect(it.name).toBe(us.items[i].name);
			expect(it.weight).toBeCloseTo(us.items[i].weight, 9);
			expect(it.arm).toBeCloseTo(us.items[i].arm, 9);
		});
		back.env!.forEach((p, i) => {
			expect(p.x).toBeCloseTo(us.env![i].x, 9);
			expect(p.w).toBeCloseTo(us.env![i].w, 9);
		});
		expect(back.burn!).toBeCloseTo(150, 9);
	});
});

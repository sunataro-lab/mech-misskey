/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[windtri …]（風の三角形）の試験。
// 値はすべて自分で計算した値（自己整合）。式は三角法からの導出で、公的な原典の数値例とは照らし合わせていない

import { describe, expect, test } from 'vitest';
import {
	WINDTRI_MAX_LENGTH,
	WINDTRI_RANGES,
	WindtriError,
	fixed,
	headingText,
	parseWindtri,
	solveWindtri,
	vec,
	windtriFigure,
	wrap360,
} from '@/utility/windtri.js';
import type { WindtriInput, WindtriResult } from '@/utility/windtri.js';

function errOf(src: string): { code: string; detail: string } {
	try {
		parseWindtri(src);
	} catch (err) {
		if (err instanceof WindtriError) return { code: err.code, detail: err.detail };
		throw err;
	}
	return { code: 'ok', detail: '' };
}

function ok(r: WindtriResult) {
	if (r.kind !== 'ok') throw new Error(`解けるはずが ${r.kind}`);
	return r;
}

/** 解いた結果を、ベクトルの和（対気 + 風 = 対地）で確かめる */
function checkTriangle(inp: WindtriInput): void {
	const r = ok(solveWindtri(inp));
	const air = vec(r.hdg, inp.tas);
	const wind = vec(inp.wd + 180, inp.ws);
	const ground = vec(inp.tc, r.gs);
	expect(air[0] + wind[0]).toBeCloseTo(ground[0], 9);
	expect(air[1] + wind[1]).toBeCloseTo(ground[1], 9);
}

describe('$[windtri] の読み方', () => {
	test('既定', () => {
		expect(parseWindtri('')).toEqual({ tas: 120, tc: 0, wd: 0, ws: 0 });
		expect(parseWindtri('tas=120 tc=90 wd=30 ws=20')).toEqual({ tas: 120, tc: 90, wd: 30, ws: 20 });
		// 全角でないマイナス記号（−）も数として読む（範囲の外なので range）
		expect(errOf('tc=−10').code).toBe('range');
	});

	test('範囲の境', () => {
		// tas は 0 を含まない
		expect(errOf('tas=0')).toEqual({ code: 'range', detail: 'tas' });
		expect(parseWindtri('tas=0.001').tas).toBe(0.001);
		expect(parseWindtri('tas=2000').tas).toBe(2000);
		expect(errOf('tas=2000.1')).toEqual({ code: 'range', detail: 'tas' });
		// 方位は 0 と 360 を含む
		expect(parseWindtri('tc=0 wd=360').tc).toBe(0);
		expect(parseWindtri('tc=360').tc).toBe(360);
		expect(errOf('tc=360.5')).toEqual({ code: 'range', detail: 'tc' });
		expect(errOf('wd=-1')).toEqual({ code: 'range', detail: 'wd' });
		// 風速は 0〜500
		expect(parseWindtri('ws=0').ws).toBe(0);
		expect(parseWindtri('ws=500').ws).toBe(500);
		expect(errOf('ws=501')).toEqual({ code: 'range', detail: 'ws' });
		expect(errOf('ws=-1')).toEqual({ code: 'range', detail: 'ws' });
		// 表の値どおり
		expect(WINDTRI_RANGES.tas.open).toBe(true);
	});

	test('知らない引数・数でない値・重複・形の違う語・長すぎる原文', () => {
		expect(errOf('tas=120 hdg=90')).toEqual({ code: 'option', detail: 'hdg' });
		expect(errOf('tas=abc')).toEqual({ code: 'option', detail: 'tas' });
		expect(errOf('tas=1e999')).toEqual({ code: 'option', detail: 'tas' });
		expect(errOf('tas=')).toEqual({ code: 'option', detail: 'tas' });
		expect(errOf('tas=120 tas=130').code).toBe('syntax');
		expect(errOf('tas=120 90').code).toBe('syntax');
		expect(errOf(`tas=120${' '.repeat(WINDTRI_MAX_LENGTH)}`).code).toBe('tooLong');
	});
});

describe('風の三角形の計算', () => {
	test('計画の例: TAS 120 kt・TC 090°・風 030°/20 kt', () => {
		// 手で計算: δ = −60°、X = 20 sin(−60°) = −17.32 kt、H = 20 cos(−60°) = 10 kt
		// WCA = asin(−17.32/120) = −8.299°、HDG = 81.70°、GS = 120 cos(8.299°) − 10 = 108.74 kt
		const r = ok(solveWindtri({ tas: 120, tc: 90, wd: 30, ws: 20 }));
		expect(r.wca).toBeCloseTo(-8.2989, 3);
		expect(r.hdg).toBeCloseTo(81.7011, 3);
		expect(r.gs).toBeCloseTo(108.7434, 3);
		expect(r.head).toBeCloseTo(10, 9);
		expect(r.cross).toBeCloseTo(-17.3205, 3);
		// 表示の丸め
		expect(fixed(r.wca, 2)).toBe('-8.30');
		expect(headingText(r.hdg)).toBe('081.7');
		expect(fixed(r.gs)).toBe('108.7');
		checkTriangle({ tas: 120, tc: 90, wd: 30, ws: 20 });
	});

	test('風なし', () => {
		const r = ok(solveWindtri({ tas: 150, tc: 245, wd: 100, ws: 0 }));
		expect(r.wca).toBe(0);
		expect(r.hdg).toBe(245);
		expect(r.gs).toBe(150);
		expect(r.head).toBe(0);
		expect(r.cross).toBe(0);
	});

	test('正面の向かい風と追い風', () => {
		const h = ok(solveWindtri({ tas: 120, tc: 90, wd: 90, ws: 30 }));
		expect(h.wca).toBe(0);
		expect(h.hdg).toBe(90);
		expect(h.gs).toBeCloseTo(90, 12);
		expect(h.head).toBeCloseTo(30, 12);
		const t = ok(solveWindtri({ tas: 120, tc: 90, wd: 270, ws: 30 }));
		expect(t.wca).toBeCloseTo(0, 12);
		expect(t.hdg).toBeCloseTo(90, 12);
		expect(t.gs).toBeCloseTo(150, 12);
		expect(t.head).toBeCloseTo(-30, 12);
	});

	test('真横の風（右から・左から）と WCA の符号', () => {
		// 右から 20 kt、TAS 100: WCA = asin(0.2) = 11.537°（右へ）、GS = 100 cos(11.537°) = √9600 = 97.980 kt
		const r = ok(solveWindtri({ tas: 100, tc: 0, wd: 90, ws: 20 }));
		expect(r.cross).toBeCloseTo(20, 12);
		expect(r.wca).toBeCloseTo(Math.asin(0.2) * 180 / Math.PI, 10);
		expect(r.wca).toBeGreaterThan(0);
		expect(r.hdg).toBeCloseTo(11.537, 3);
		expect(r.gs).toBeCloseTo(Math.sqrt(9600), 10);
		// 左から: 左へ（負）、HDG は 360 の手前に畳まれる
		const l = ok(solveWindtri({ tas: 100, tc: 0, wd: 270, ws: 20 }));
		expect(l.cross).toBeCloseTo(-20, 12);
		expect(l.wca).toBeCloseTo(-11.537, 3);
		expect(l.hdg).toBeCloseTo(348.463, 3);
		checkTriangle({ tas: 100, tc: 0, wd: 90, ws: 20 });
		checkTriangle({ tas: 100, tc: 0, wd: 270, ws: 20 });
	});

	test('0/360 のまたぎ', () => {
		// TC 350°・風 020°/30 kt・TAS 120: WCA = +7.181°、HDG = 357.18°、GS = 93.08 kt
		const a = ok(solveWindtri({ tas: 120, tc: 350, wd: 20, ws: 30 }));
		expect(a.wca).toBeCloseTo(7.1808, 3);
		expect(a.hdg).toBeCloseTo(357.1808, 3);
		expect(a.gs).toBeCloseTo(93.0780, 3);
		// TC 355°・風 060°/30 kt: 機首方位が 360 を越えて 008.1° に
		const b = ok(solveWindtri({ tas: 120, tc: 355, wd: 60, ws: 30 }));
		expect(b.wca).toBeCloseTo(Math.asin(30 * Math.sin(65 * Math.PI / 180) / 120) * 180 / Math.PI, 10);
		expect(b.hdg).toBeCloseTo(355 + b.wca - 360, 10);
		expect(b.hdg).toBeGreaterThanOrEqual(0);
		expect(b.hdg).toBeLessThan(360);
		// TC 005°・風 300°/30 kt: 機首方位が 0 を下回って 351.9° に
		const c = ok(solveWindtri({ tas: 120, tc: 5, wd: 300, ws: 30 }));
		expect(c.wca).toBeLessThan(0);
		expect(c.hdg).toBeCloseTo(365 + c.wca, 10);
		// TC 010°・風 340°/25 kt・TAS 150: WCA = −4.780°、HDG = 005.2°、GS = 127.83 kt
		const d = ok(solveWindtri({ tas: 150, tc: 10, wd: 340, ws: 25 }));
		expect(d.wca).toBeCloseTo(-4.7802, 3);
		expect(d.hdg).toBeCloseTo(5.2198, 3);
		expect(d.gs).toBeCloseTo(127.8276, 3);
		for (const inp of [
			{ tas: 120, tc: 350, wd: 20, ws: 30 },
			{ tas: 120, tc: 355, wd: 60, ws: 30 },
			{ tas: 120, tc: 5, wd: 300, ws: 30 },
		]) checkTriangle(inp);
	});

	test('0° と 360° は同じ向き', () => {
		const a = ok(solveWindtri({ tas: 120, tc: 0, wd: 45, ws: 20 }));
		const b = ok(solveWindtri({ tas: 120, tc: 360, wd: 45, ws: 20 }));
		expect(b.wca).toBeCloseTo(a.wca, 10);
		expect(b.hdg).toBeCloseTo(a.hdg, 10);
		expect(b.gs).toBeCloseTo(a.gs, 10);
		const c = ok(solveWindtri({ tas: 120, tc: 90, wd: 0, ws: 20 }));
		const d = ok(solveWindtri({ tas: 120, tc: 90, wd: 360, ws: 20 }));
		expect(d.wca).toBeCloseTo(c.wca, 10);
		expect(d.gs).toBeCloseTo(c.gs, 10);
		// 北へ風なし: 数は 0、表示は 360.0
		const n = ok(solveWindtri({ tas: 120, tc: 360, wd: 0, ws: 0 }));
		expect(n.hdg).toBe(0);
		expect(headingText(n.hdg)).toBe('360.0');
	});

	test('解なし: 横風が TAS 以上', () => {
		// 真横の風が TAS とちょうど等しいときも解なし
		const eq = solveWindtri({ tas: 50, tc: 0, wd: 90, ws: 50 });
		expect(eq.kind).toBe('cross');
		const r = solveWindtri({ tas: 100, tc: 0, wd: 60, ws: 200 });
		expect(r.kind).toBe('cross');
		// 横風成分は 200 sin60° = 173.2 kt
		expect(r.cross).toBeCloseTo(173.205, 3);
		if (r.kind !== 'ok') expect(r.gs).toBeNull();
		// 横風が TAS をわずかに下回れば解ける（WCA は 90° の手前）
		const just = ok(solveWindtri({ tas: 50, tc: 0, wd: 90, ws: 49.9 }));
		expect(just.wca).toBeGreaterThan(80);
		expect(just.wca).toBeLessThan(90);
	});

	test('解なし: 対地速度が 0 以下', () => {
		// 正面の向かい風が TAS と等しい: GS = 0
		const eq = solveWindtri({ tas: 120, tc: 90, wd: 90, ws: 120 });
		expect(eq.kind).toBe('gs');
		if (eq.kind === 'gs') expect(eq.gs).toBe(0);
		// 向かい風が TAS より強い: GS = 100 − 150 = −50
		const neg = solveWindtri({ tas: 100, tc: 0, wd: 0, ws: 150 });
		expect(neg.kind).toBe('gs');
		if (neg.kind === 'gs') expect(neg.gs).toBeCloseTo(-50, 10);
		// 斜めの向かい風で、横風成分は TAS 未満でも GS が負: TAS 100、風 030°/180 kt、TC 000
		// X = 90 < 100、WCA = asin(0.9) = 64.16°、GS = 100 cos(64.16°) − 180 cos30° = 43.59 − 155.88 < 0
		const oblique = solveWindtri({ tas: 100, tc: 0, wd: 30, ws: 180 });
		expect(oblique.kind).toBe('gs');
		if (oblique.kind === 'gs') expect(oblique.gs).toBeCloseTo(Math.sqrt(1 - 0.81) * 100 - 180 * Math.cos(Math.PI / 6), 9);
		// 風が TAS より強くても追い風なら解ける（GS = 100 + 150）
		const tail = ok(solveWindtri({ tas: 100, tc: 0, wd: 180, ws: 150 }));
		expect(tail.gs).toBeCloseTo(250, 10);
	});

	test('範囲の端の組み合わせでも NaN・Infinity を出さない', () => {
		const tasList = [WINDTRI_RANGES.tas.max, 0.001, 1, 120];
		const angList = [0, 0.1, 90, 179.9, 180, 270, 359.9, 360];
		const wsList = [0, 0.001, 120, WINDTRI_RANGES.ws.max];
		for (const tas of tasList) for (const tc of angList) for (const wd of angList) for (const ws of wsList) {
			const inp = { tas, tc, wd, ws };
			const r = solveWindtri(inp);
			expect(Number.isFinite(r.head)).toBe(true);
			expect(Number.isFinite(r.cross)).toBe(true);
			if (r.kind === 'ok') {
				expect(Number.isFinite(r.wca)).toBe(true);
				expect(r.hdg >= 0 && r.hdg < 360).toBe(true);
				expect(r.gs > 0 && Number.isFinite(r.gs)).toBe(true);
			} else if (r.kind === 'gs') {
				expect(r.gs != null && r.gs <= 0 && Number.isFinite(r.gs)).toBe(true);
			}
			const f = windtriFigure(inp, r);
			expect(Number.isFinite(f.extent) && f.extent > 0).toBe(true);
			expect(f.wind.every(Number.isFinite)).toBe(true);
			if (f.ground != null) expect(f.ground.every(Number.isFinite)).toBe(true);
		}
	});
});

describe('表示の小物と図', () => {
	test('wrap360', () => {
		expect(wrap360(0)).toBe(0);
		expect(wrap360(360)).toBe(0);
		expect(wrap360(-8.1)).toBeCloseTo(351.9, 12);
		expect(wrap360(368.1)).toBeCloseTo(8.1, 12);
		expect(wrap360(-1e-15)).toBeLessThan(360);
	});

	test('fixed と headingText', () => {
		expect(fixed(-0.04)).toBe('0.0');
		expect(fixed(-0.06)).toBe('-0.1');
		expect(fixed(Number.NaN)).toBe('—');
		expect(headingText(359.96)).toBe('360.0');
		expect(headingText(0.04)).toBe('360.0');
		expect(headingText(5.2198)).toBe('005.2');
		expect(headingText(Number.POSITIVE_INFINITY)).toBe('—');
	});

	test('図の点', () => {
		const inp = { tas: 120, tc: 90, wd: 30, ws: 20 };
		const r = ok(solveWindtri(inp));
		const f = windtriFigure(inp, r);
		// 風は 210° へ（風下）向かう
		expect(f.wind[0]).toBeCloseTo(20 * Math.sin(210 * Math.PI / 180), 10);
		expect(f.wind[1]).toBeCloseTo(20 * Math.cos(210 * Math.PI / 180), 10);
		// 対地は東（090°）へ GS
		expect(f.ground![0]).toBeCloseTo(r.gs, 10);
		expect(f.ground![1]).toBeCloseTo(0, 10);
		expect(f.extent).toBeCloseTo(r.gs, 10);
		// 解なしは対地の点が無く、円（半径 TAS）まで収める
		const n = { tas: 100, tc: 0, wd: 0, ws: 150 };
		const fn = windtriFigure(n, solveWindtri(n));
		expect(fn.ground).toBeNull();
		expect(fn.extent).toBe(250);
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[cutting …]（フライス加工の切削条件）の試験。
// 期待値は Sandvik Coromant の式（vc = πDn/1000 など）から手で計算した値。原典の数値例とは照らし合わせていない

import { describe, expect, test } from 'vitest';
import {
	CUTTING_MAX_LENGTH,
	CuttingError,
	cuttingFigure,
	cuttingSpeed,
	machiningTime,
	parseCutting,
	removalRate,
	solveCutting,
	spindleSpeed,
	tableFeed,
} from '@/utility/cutting.js';

function errOf(src: string): { code: string; detail: string } {
	try {
		parseCutting(src);
	} catch (err) {
		if (err instanceof CuttingError) return { code: err.code, detail: err.detail };
		throw err;
	}
	return { code: 'ok', detail: '' };
}

describe('式', () => {
	test('vc と n の往復', () => {
		for (const [D, vc] of [[10, 120], [0.5, 30], [125, 300], [3, 2500]] as const) {
			const n = spindleSpeed(D, vc);
			expect(cuttingSpeed(D, n)).toBeCloseTo(vc, 9);
		}
		for (const [D, n] of [[6, 8000], [50, 300], [1, 60000]] as const) {
			expect(spindleSpeed(D, cuttingSpeed(D, n))).toBeCloseTo(n, 6);
		}
	});

	test('手計算の値', () => {
		// D = 10 mm、vc = 120 m/min → n = 120000 / (10π) = 3819.72 min⁻¹
		expect(spindleSpeed(10, 120)).toBeCloseTo(3819.7186, 3);
		// D = 6 mm、n = 8000 → vc = 48π = 150.80 m/min
		expect(cuttingSpeed(6, 8000)).toBeCloseTo(150.796447, 5);
		// vf = 0.03 × 2 × 8000 = 480 mm/min
		expect(tableFeed(0.03, 2, 8000)).toBeCloseTo(480, 9);
		// Q = 5 × 2 × 480 / 1000 = 4.8 cm³/min
		expect(removalRate(5, 2, 480)).toBeCloseTo(4.8, 9);
		// t = 200 / 480 = 0.41667 min
		expect(machiningTime(200, 480)).toBeCloseTo(200 / 480, 12);
	});
});

describe('solveCutting', () => {
	test('vc から（書き方の例 1）', () => {
		const r = solveCutting(parseCutting('D=10 z=4 vc=120 fz=0.05 ap=5 ae=2 L=200'));
		expect(r.given).toBe('vc');
		expect(r.vc).toBe(120);
		expect(r.n).toBeCloseTo(3819.7186, 3);
		// vf = 0.05 × 4 × 3819.72 = 763.94 mm/min
		expect(r.vf).toBeCloseTo(763.94373, 4);
		// Q = 5 × 2 × 763.94 / 1000 = 7.6394 cm³/min
		expect(r.q).toBeCloseTo(7.6394373, 6);
		// t = 200 / vf = 200 · 10π / (0.2 · 120000) = π/12 min
		expect(r.time).toBeCloseTo(Math.PI / 12, 10);
		expect(r.aeRatio).toBeCloseTo(0.2, 12);
		expect(r.warn).toBeNull();
	});

	test('n から（書き方の例 2）。ap・ae・L は無い', () => {
		const r = solveCutting(parseCutting('D=6 z=2 n=8000 fz=0.03'));
		expect(r.given).toBe('n');
		expect(r.n).toBe(8000);
		expect(r.vc).toBeCloseTo(48 * Math.PI, 9);
		expect(r.vf).toBeCloseTo(480, 9);
		expect(r.q).toBeNull();
		expect(r.time).toBeNull();
		expect(r.aeRatio).toBeNull();
	});

	test('ap だけ・ae だけでは Q は出さない', () => {
		expect(solveCutting(parseCutting('D=10 z=4 vc=120 fz=0.05 ap=5')).q).toBeNull();
		expect(solveCutting(parseCutting('D=10 z=4 vc=120 fz=0.05 ae=2')).q).toBeNull();
	});

	test('ae = D（溝削り）は受け付ける', () => {
		const r = solveCutting(parseCutting('D=10 z=3 vc=100 fz=0.04 ap=3 ae=10'));
		expect(r.aeRatio).toBe(1);
		// Q = 3 × 10 × vf / 1000
		expect(r.q).toBeCloseTo(3 * 10 * r.vf / 1000, 12);
	});

	test('求めた回転数・切削速度が範囲の外なら知らせる', () => {
		// D = 0.01 mm、vc = 5000 m/min → n = 1.59e8 min⁻¹
		const a = solveCutting(parseCutting('D=0.01 z=1 vc=5000 fz=0.001'));
		expect(a.warn?.key).toBe('n');
		expect(a.warn?.value).toBeCloseTo(5000000 / (0.01 * Math.PI), -2);
		// D = 1000 mm、vc = 0.1 m/min → n = 0.0318 min⁻¹（下に外れる）
		expect(solveCutting(parseCutting('D=1000 z=10 vc=0.1 fz=0.1')).warn?.key).toBe('n');
		// D = 1000 mm、n = 500000 → vc = 1.57e6 m/min
		expect(solveCutting(parseCutting('D=1000 z=10 n=500000 fz=0.1')).warn?.key).toBe('vc');
	});

	test('範囲の端でも値は有限', () => {
		for (const src of [
			'D=0.01 z=1 vc=5000 fz=10 ap=1000 ae=0.01 L=0.001',
			'D=1000 z=200 n=1 fz=0.0001 ap=0.001 ae=0.001 L=1000000',
			'D=1000 z=200 n=500000 fz=10 ap=1000 ae=1000 L=1000000',
		]) {
			const r = solveCutting(parseCutting(src));
			for (const v of [r.n, r.vc, r.vf, r.q, r.time]) {
				expect(Number.isFinite(v)).toBe(true);
				expect(v as number).toBeGreaterThan(0);
			}
		}
	});
});

describe('parseCutting の断り', () => {
	test('vc と n の両方・どちらも無い', () => {
		expect(errOf('D=10 z=4 vc=120 n=3000 fz=0.05').code).toBe('both');
		expect(errOf('D=10 z=4 fz=0.05').code).toBe('speed');
	});

	test('必要な引数が無い', () => {
		expect(errOf('z=4 vc=120 fz=0.05')).toEqual({ code: 'missing', detail: 'D' });
		expect(errOf('D=10 vc=120 fz=0.05')).toEqual({ code: 'missing', detail: 'z' });
		expect(errOf('D=10 z=4 vc=120')).toEqual({ code: 'missing', detail: 'fz' });
		expect(errOf('').code).toBe('missing');
	});

	test('ae > D は断る', () => {
		expect(errOf('D=10 z=4 vc=120 fz=0.05 ae=10.5').code).toBe('aeOverD');
		expect(errOf('D=10 z=4 vc=120 fz=0.05 ae=10').code).toBe('ok');
	});

	test('負・0・範囲の外', () => {
		expect(errOf('D=0 z=4 vc=120 fz=0.05')).toEqual({ code: 'range', detail: 'D' });
		expect(errOf('D=-10 z=4 vc=120 fz=0.05')).toEqual({ code: 'range', detail: 'D' });
		expect(errOf('D=10 z=0 vc=120 fz=0.05')).toEqual({ code: 'range', detail: 'z' });
		expect(errOf('D=10 z=4 vc=0 fz=0.05')).toEqual({ code: 'range', detail: 'vc' });
		expect(errOf('D=10 z=4 n=-100 fz=0.05')).toEqual({ code: 'range', detail: 'n' });
		expect(errOf('D=10 z=4 vc=120 fz=0')).toEqual({ code: 'range', detail: 'fz' });
		expect(errOf('D=10 z=4 vc=120 fz=0.05 ap=0')).toEqual({ code: 'range', detail: 'ap' });
		expect(errOf('D=10 z=4 vc=120 fz=0.05 ae=-1')).toEqual({ code: 'range', detail: 'ae' });
		expect(errOf('D=10 z=4 vc=120 fz=0.05 L=0')).toEqual({ code: 'range', detail: 'L' });
		expect(errOf('D=10 z=4 vc=6000 fz=0.05')).toEqual({ code: 'range', detail: 'vc' });
		expect(errOf('D=2000 z=4 vc=120 fz=0.05')).toEqual({ code: 'range', detail: 'D' });
		expect(errOf('D=10 z=4 n=600000 fz=0.05')).toEqual({ code: 'range', detail: 'n' });
	});

	test('z が整数でない', () => {
		expect(errOf('D=10 z=2.5 vc=120 fz=0.05').code).toBe('integer');
	});

	test('数として読めない・NaN・Infinity・知らない名前', () => {
		expect(errOf('D=NaN z=4 vc=120 fz=0.05')).toEqual({ code: 'option', detail: 'D' });
		expect(errOf('D=10 z=4 vc=Infinity fz=0.05')).toEqual({ code: 'option', detail: 'vc' });
		expect(errOf('D=1e400 z=4 vc=120 fz=0.05')).toEqual({ code: 'option', detail: 'D' });
		expect(errOf('D=10 z=4 vc=120 fz=')).toEqual({ code: 'option', detail: 'fz' });
		expect(errOf('D=10 z=4 vc=120 fz=0.05 kc=2000')).toEqual({ code: 'option', detail: 'kc' });
		// 名前は大文字と小文字を分ける
		expect(errOf('d=10 z=4 vc=120 fz=0.05')).toEqual({ code: 'option', detail: 'd' });
	});

	test('形の崩れ・重複・長すぎる', () => {
		expect(errOf('D=10 z=4 vc=120 fz=0.05 extra').code).toBe('syntax');
		expect(errOf('D=10 D=12 z=4 vc=120 fz=0.05').code).toBe('syntax');
		expect(errOf(`D=10 z=4 vc=120 fz=0.05 ${' '.repeat(CUTTING_MAX_LENGTH)}`).code).toBe('tooLong');
	});

	test('数学のマイナス記号（U+2212）も読む（範囲の外として断る）', () => {
		expect(errOf('D=−10 z=4 vc=120 fz=0.05')).toEqual({ code: 'range', detail: 'D' });
	});
});

describe('図', () => {
	test('帯の深さは ae / D に比例し、ae = D なら円全体', () => {
		const a = cuttingFigure(10, 2, 90, 66, 40);
		expect(a.depth).toBeCloseTo(16, 12);
		// 弓形は小さい弧（large-arc 0）
		expect(a.segment).toContain(' 0 0 1 ');
		const b = cuttingFigure(10, 7, 90, 66, 40);
		expect(b.segment).toContain(' 0 1 1 ');
		const c = cuttingFigure(10, 10, 90, 66, 40);
		expect(c.depth).toBeCloseTo(80, 12);
		expect(c.segment.match(/A/g)?.length).toBe(2);
		expect(c.segment).not.toContain('NaN');
	});
});

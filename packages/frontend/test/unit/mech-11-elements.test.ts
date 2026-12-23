/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した機械要素とグラフ（mech.11: 転がり軸受・圧縮コイルばね・軸の径・関数のグラフ・表のグラフ）の試験

import { describe, expect, test } from 'vitest';
import { equivalentLoad, parseRbearing, parseShaft, parseSpring, solveRbearing, solveShaft, solveSpring, wahlFactor } from '@/utility/machine-elements.js';
import { autoRange, CSV_MAX_LENGTH, csvView, parseCsv, parsePlot, PLOT_MAX_LENGTH, samplePlot } from '@/utility/fn-plot.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

describe('転がり軸受', () => {
	test('Fa/Fr が e を超えれば P = X·Fr + Y·Fa、寿命は (C/P)^3', () => {
		const r = solveRbearing(parseRbearing('ball C=30 Fr=3 Fa=1 X=0.56 Y=1.6 e=0.27 n=1500')!)!;
		expect(r.usedXY).toBe(true);
		expect(close(r.P, 0.56 * 3 + 1.6 * 1)).toBe(true);
		expect(close(r.L10, (30 / r.P) ** 3)).toBe(true);
		expect(close(r.L10h!, 1e6 * r.L10 / (60 * 1500))).toBe(true);
	});

	test('Fa/Fr が e 以下なら P = Fr、ころ軸受は 10/3 乗、n が無ければ時間は出さない', () => {
		const a = parseRbearing('roller C=50 Fr=5 Fa=1 X=0.4 Y=1.5 e=0.3')!;
		expect(equivalentLoad(a)).toEqual({ P: 5, usedXY: false });
		const r = solveRbearing(a)!;
		expect(close(r.L10, 10 ** (10 / 3))).toBe(true);
		expect(r.L10h).toBeNull();
		expect(solveRbearing(parseRbearing('C=10 Fr=1')!)!.L10).toBe(1000);
	});

	test('Fr = 0 でアキシアル荷重だけなら P = Y·Fa', () => {
		const r = solveRbearing(parseRbearing('C=10 Fr=0 Fa=2 X=0.56 Y=1.5 e=0.3')!)!;
		expect(close(r.P, 3)).toBe(true);
	});

	test('解けない入力は null', () => {
		expect(parseRbearing('Fr=3')).toBeNull();
		expect(parseRbearing('C=30')).toBeNull();
		expect(parseRbearing('C=0 Fr=3')).toBeNull();
		expect(parseRbearing('C=30 Fr=3 Fa=1')).toBeNull();
		expect(parseRbearing('C=30 Fr=3 Fa=1 X=0.5 Y=1')).toBeNull();
		expect(parseRbearing('C=30 Fr=0')).toBeNull();
		expect(parseRbearing('C=30 Fr=0 Fa=1 X=0.5 Y=0 e=0.3')).toBeNull();
		expect(parseRbearing('needle C=30 Fr=3')).toBeNull();
		expect(parseRbearing('C=30 Fr=3 Fr=4')).toBeNull();
		expect(parseRbearing('C=30 Fr=3 n=0')).toBeNull();
		expect(parseRbearing('C=30 Fr=3 Q=1')).toBeNull();
		expect(parseRbearing(`C=30 Fr=3 ${'x'.repeat(400)}`)).toBeNull();
	});
});

describe('圧縮コイルばね', () => {
	test('ばね定数・ワールの係数・応力・たわみ', () => {
		const r = solveSpring(parseSpring('d=4 D=32 Na=8 G=78.5 F=100')!);
		expect(r.c).toBe(8);
		expect(close(r.k, 78500 * 4 ** 4 / (8 * 8 * 32 ** 3))).toBe(true);
		expect(close(r.kappa, 31 / 28 + 0.615 / 8)).toBe(true);
		expect(close(r.tau0!, 8 * 100 * 32 / (Math.PI * 64))).toBe(true);
		expect(close(r.tau!, r.kappa * r.tau0!)).toBe(true);
		expect(close(r.delta!, 100 / r.k)).toBe(true);
		expect(r.indexOutside).toBe(false);
	});

	test('ワールの係数は c が大きいほど 1 に近づく', () => {
		expect(wahlFactor(4)).toBeGreaterThan(wahlFactor(8));
		expect(Math.abs(wahlFactor(1000) - 1)).toBeLessThan(0.002);
	});

	test('F が無ければ応力とたわみは出さない、目安の外は印を付ける', () => {
		const r = solveSpring(parseSpring('d=4 D=32 Na=8 G=78.5')!);
		expect(r.tau).toBeNull();
		expect(r.delta).toBeNull();
		expect(solveSpring(parseSpring('d=4 D=8 Na=5 G=78.5')!).indexOutside).toBe(true);
		expect(solveSpring(parseSpring('d=1 D=25 Na=5 G=78.5')!).indexOutside).toBe(true);
	});

	test('解けない入力は null', () => {
		expect(parseSpring('d=4 D=32 Na=8')).toBeNull();
		expect(parseSpring('d=4 D=4 Na=8 G=78.5')).toBeNull();
		expect(parseSpring('d=0 D=32 Na=8 G=78.5')).toBeNull();
		expect(parseSpring('d=4 D=32 Na=8 G=78.5 F=-1')).toBeNull();
		expect(parseSpring('steel d=4 D=32 Na=8 G=78.5')).toBeNull();
	});
});

describe('軸の径', () => {
	test('曲げとねじりの両方', () => {
		const r = solveShaft(parseShaft('M=200 T=300 sa=60 ta=40')!);
		expect(close(r.Te, Math.hypot(200, 300))).toBe(true);
		expect(close(r.Me, (200 + r.Te) / 2)).toBe(true);
		expect(close(r.dTau, Math.cbrt(16 * r.Te * 1e3 / (Math.PI * 40)))).toBe(true);
		expect(close(r.dSigma, Math.cbrt(32 * r.Me * 1e3 / (Math.PI * 60)))).toBe(true);
		expect(r.d).toBe(Math.max(r.dTau, r.dSigma));
		expect(close(r.dMises, Math.cbrt(32 * Math.sqrt(200 ** 2 + 0.75 * 300 ** 2) * 1e3 / (Math.PI * 60)))).toBe(true);
	});

	test('曲げだけなら d = ∛(32M/(πσa))、ねじりだけなら d = ∛(16T/(πτa))', () => {
		const m = solveShaft(parseShaft('M=100 sa=50 ta=1000')!);
		expect(close(m.d, Math.cbrt(32 * 1e5 / (Math.PI * 50)))).toBe(true);
		const t = solveShaft(parseShaft('T=100 sa=1000 ta=30')!);
		expect(close(t.d, Math.cbrt(16 * 1e5 / (Math.PI * 30)))).toBe(true);
	});

	test('中空なら (1 − k⁴) で割った分太く、ta を書かなければ sa の半分', () => {
		const solid = solveShaft(parseShaft('M=100 T=100 sa=60')!);
		const hollow = solveShaft(parseShaft('M=100 T=100 sa=60 k=0.5')!);
		expect(close(hollow.d / solid.d, (1 - 0.5 ** 4) ** (-1 / 3))).toBe(true);
		const p = parseShaft('M=100 T=100 sa=60')!;
		expect(p.ta).toBe(30);
		expect(p.taDefault).toBe(true);
		expect(parseShaft('M=100 T=100 sa=60 ta=30')!.taDefault).toBe(false);
	});

	test('解けない入力は null', () => {
		expect(parseShaft('M=100 T=100')).toBeNull();
		expect(parseShaft('sa=60')).toBeNull();
		expect(parseShaft('M=0 T=0 sa=60')).toBeNull();
		expect(parseShaft('M=100 sa=60 k=0.96')).toBeNull();
		expect(parseShaft('M=100 sa=0')).toBeNull();
		expect(parseShaft('hollow M=100 sa=60')).toBeNull();
	});
});

describe('関数のグラフ', () => {
	test('tan は漸近線で線を切り、sin は切らない', () => {
		const v = samplePlot(parsePlot('tan(x);sin(x) x=-5,5')!);
		const breaks = (pts: [number, number][]) => pts.filter(p => Number.isNaN(p[0])).length;
		// −5〜5 の漸近線は ±π/2 と ±3π/2 の 4 つ
		expect(breaks(v.series[0])).toBe(4);
		expect(breaks(v.series[1])).toBe(0);
		expect(v.empty).toBe(false);
	});

	test('縦の範囲は外れた値に引っ張られない', () => {
		const v = samplePlot(parsePlot('1/x x=-1,1')!);
		expect(v.yRange[1]).toBeLessThan(1000);
		expect(autoRange([Number.NaN])).toBeNull();
		const flat = autoRange([2, 2, 2])!;
		expect(flat[0]).toBeLessThan(2);
		expect(flat[1]).toBeGreaterThan(2);
	});

	test('対数の軸は 10 の何乗かで持ち、負の値は描かない', () => {
		const p = parsePlot('x^2;-x x=1,100 log=xy')!;
		expect(p.logx && p.logy).toBe(true);
		const v = samplePlot(p);
		expect(v.xRange).toEqual([0, 2]);
		expect(close(v.series[0][v.series[0].length - 1][1], 4)).toBe(true);
		expect(v.series[1].every(q => !Number.isFinite(q[1]))).toBe(true);
		expect(parsePlot('x x=0,10 log=x')).toBeNull();
		expect(parsePlot('x y=-1,1 log=y')).toBeNull();
	});

	test('斜体に読まれた * を掛け算に戻す', () => {
		const p = parsePlot('x<i>2</i>x x=0,3')!;
		const v = samplePlot(p, 3);
		expect(close(v.series[0][3][1], 3 * 2 * 3)).toBe(true);
	});

	test('解けない入力は null', () => {
		expect(parsePlot('t^2')).toBeNull();
		expect(parsePlot('x;x;x;x;x')).toBeNull();
		expect(parsePlot('x;;x')).toBeNull();
		expect(parsePlot('x x=5,1')).toBeNull();
		expect(parsePlot('x z=1')).toBeNull();
		expect(parsePlot('x log=z')).toBeNull();
		expect(parsePlot('x x=0,1 x=0,2')).toBeNull();
		expect(parsePlot(`x+${'1+'.repeat(150)}1`)).toBeNull();
		expect(parsePlot(`x ${' '.repeat(PLOT_MAX_LENGTH)}`)).toBeNull();
		expect(parsePlot('')).toBeNull();
	});
});

describe('縦の範囲の自動決め', () => {
	test('幅が有限でなければ null（空の注記を出す）', () => {
		expect(autoRange([-1e308, 1e308])).toBeNull();
		expect(autoRange([1.7e308, 1.7e308, -1e308])).toBeNull();
		// 全部同じ大きな値（幅 0 の枝）でも端が有限でなければ null
		expect(autoRange([1.7e308, 1.7e308])).toBeNull();
		// 式を通しても空になる
		expect(samplePlot(parsePlot('1e308*x x=-1,1')!).empty).toBe(true);
		const r = autoRange([1, 2, 3])!;
		expect(r[0] < 1 && r[1] > 3).toBe(true);
	});
});

describe('表のグラフ', () => {
	test('見出し・列・語を読む', () => {
		const c = parseCsv('scatter logy t,v,w;1,1,2;2,4,5\n3,9,10')!;
		expect(c.mode).toBe('scatter');
		expect(c.logy).toBe(true);
		expect(c.header).toEqual(['t', 'v', 'w']);
		expect(c.x).toEqual([1, 2, 3]);
		expect(c.ys).toEqual([[1, 4, 9], [2, 5, 10]]);
		const v = csvView(c);
		expect(close(v.series[0][2][1], Math.log10(9))).toBe(true);
	});

	test('見出しが無ければ 1 行目もデータ、− も負の数として読む', () => {
		const c = parseCsv('0, −1\n1, 2')!;
		expect(c.header).toBeNull();
		expect(c.mode).toBe('line');
		expect(c.ys).toEqual([[-1, 2]]);
		// − が 2 つある値（指数の側も）
		expect(parseCsv('0, −1e−3\n1, 2')!.ys).toEqual([[-0.001, 2]]);
	});

	test('大きすぎる値は読まない（描く範囲が有限にならない）', () => {
		expect(parseCsv('0,1e300;1,-1e300')).toBeNull();
		expect(parseCsv('0,1;1e13,2')).toBeNull();
		const c = parseCsv('0,1e12;1,-1e12')!;
		const v = csvView(c);
		expect(v.yRange.every(Number.isFinite)).toBe(true);
	});

	test('解けない入力は null', () => {
		expect(parseCsv('1,2;3')).toBeNull();
		expect(parseCsv('1')).toBeNull();
		expect(parseCsv('1,2,3,4,5,6')).toBeNull();
		expect(parseCsv('a,b')).toBeNull();
		expect(parseCsv('1,2;x,3')).toBeNull();
		expect(parseCsv('line scatter 1,2')).toBeNull();
		expect(parseCsv('logx logx 1,2')).toBeNull();
		expect(parseCsv('logx 0,1;1,2')).toBeNull();
		expect(parseCsv('logy 1,0;2,2')).toBeNull();
		expect(parseCsv(Array.from({ length: 201 }, (_, i) => `${i},1`).join(';'))).toBeNull();
		expect(parseCsv(Array.from({ length: 200 }, (_, i) => `${i},1`).join(';'))).not.toBeNull();
		expect(parseCsv(`0,1;1,${'1'.repeat(CSV_MAX_LENGTH)}`)).toBeNull();
		expect(parseCsv(`${'x'.repeat(25)},y;1,2`)).toBeNull();
	});
});

describe('工房の見本と上限', () => {
	test('見本はそれぞれの読み取りで読め、上限の表に入っている', () => {
		const cases: [string, (s: string) => unknown, string, number][] = [
			['rbearing', parseRbearing, 'design', 8],
			['spring', parseSpring, 'design', 8],
			['shaft', parseShaft, 'design', 8],
			['plot', parsePlot, 'common', 4],
			['csv', parseCsv, 'measure', 4],
		];
		const src = readFileSync(resolve(import.meta.dirname, '../../../frontend-shared/js/mfm-extra.ts'), 'utf-8');
		const limit = (name: string) => Number(new RegExp(`\\n\\t${name}: (\\d+),`).exec(src)?.[1]);
		for (const [name, parse, field, max] of cases) {
			const e = MFM_CATALOG.find(x => x.name === name)!;
			expect(e.field).toBe(field);
			expect(parse(exampleBody(e)!)).not.toBeNull();
			expect(limit(name)).toBe(max);
		}
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'rbearing')!)).not.toBeNull();
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'plot')!)).toBeNull();
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'csv')!)).toBeNull();
	});
});

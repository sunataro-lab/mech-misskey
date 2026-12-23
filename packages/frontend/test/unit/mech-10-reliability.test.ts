/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した信頼性工学の芯（mech.10: ワイブル分布・系の信頼度・MTBF と稼働率）の試験

import { describe, expect, test } from 'vitest';
import {
	fitWeibull, gamma, kofnR, layoutRbd, MTBF_RANGES, parseMtbf, parseRbd, parseWeibull, RBD_BOX, RBD_MAX_BLOCKS, rbdR, solveMtbf, standbyR,
	WEIBULL_MAX_DATA, weibullDistRange, weibullHazard, weibullLife, weibullMttf, weibullPaper, weibullR, weibullRegime, weibullY,
} from '@/utility/reliability.js';
import { ARGS_MAX_LENGTH } from '@/utility/mech-args.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('Γ 関数', () => {
	test('整数と半整数の値', () => {
		expect(rel(gamma(5), 24)).toBeLessThan(1e-12);
		expect(rel(gamma(1), 1)).toBeLessThan(1e-12);
		expect(rel(gamma(0.5), Math.sqrt(Math.PI))).toBeLessThan(1e-12);
		expect(rel(gamma(1.5), Math.sqrt(Math.PI) / 2)).toBeLessThan(1e-12);
		expect(rel(gamma(11), 3628800)).toBeLessThan(1e-12);
	});
});

describe('ワイブル分布', () => {
	test('MTTF・B10・故障率・信頼度', () => {
		expect(rel(weibullMttf(1, 1000), 1000)).toBeLessThan(1e-12);
		expect(rel(weibullMttf(2, 1000), 1000 * Math.sqrt(Math.PI) / 2)).toBeLessThan(1e-12);
		expect(rel(weibullLife(1, 1000, 0.1), -1000 * Math.log(0.9))).toBeLessThan(1e-12);
		// t = η で F = 1 − 1/e（63.2%）
		expect(rel(weibullR(3, 500, 500), Math.exp(-1))).toBeLessThan(1e-12);
		// β = 1 は故障率一定
		expect(rel(weibullHazard(1, 200, 10), 1 / 200)).toBeLessThan(1e-12);
		expect(rel(weibullHazard(1, 200, 1000), 1 / 200)).toBeLessThan(1e-12);
		expect(weibullHazard(3, 200, 300)).toBeGreaterThan(weibullHazard(3, 200, 100));
		expect(weibullHazard(0.5, 200, 300)).toBeLessThan(weibullHazard(0.5, 200, 100));
		expect(weibullRegime(0.5)).toBe('early');
		expect(weibullRegime(1)).toBe('random');
		expect(weibullRegime(3)).toBe('wearout');
	});

	test('打ち切りの無いデータはメジアンランク（Bernard）どおり', () => {
		const fit = fitWeibull([30, 10, 20, 40].map(t => ({ t, failed: true })))!;
		expect(fit.points.map(q => q.t)).toEqual([10, 20, 30, 40]);
		fit.points.forEach((q, i) => expect(rel(q.F, (i + 1 - 0.3) / 4.4)).toBeLessThan(1e-12));
		expect(fit.suspensions).toBe(0);
	});

	test('打ち切りは Johnson の調整した順位（同じ時刻は故障を先に）', () => {
		// 10F 20S 30F 40F 50S（N = 5）: 順位は 1、1 + 5/4 = 2.25、2.25 + 3.75/3 = 3.5
		const fit = fitWeibull([{ t: 50, failed: false }, { t: 30, failed: true }, { t: 10, failed: true }, { t: 40, failed: true }, { t: 20, failed: false }])!;
		const ranks = [1, 2.25, 3.5];
		fit.points.forEach((q, i) => expect(rel(q.F, (ranks[i] - 0.3) / 5.4)).toBeLessThan(1e-12));
		expect(fit.failures).toBe(3);
		expect(fit.suspensions).toBe(2);
		const tie = fitWeibull([{ t: 20, failed: false }, { t: 20, failed: true }, { t: 10, failed: true }])!;
		// 20 の故障は 20 の打ち切りより先なので、順位は 1 と 2
		expect(rel(tie.points[1].F, (2 - 0.3) / 3.4)).toBeLessThan(1e-12);
	});

	test('分布の分位点そのものを渡すと β・η を戻す', () => {
		const beta = 2.5;
		const eta = 800;
		const N = 12;
		const data = Array.from({ length: N }, (_, i) => ({ t: eta * (-Math.log(1 - (i + 1 - 0.3) / (N + 0.4))) ** (1 / beta), failed: true }));
		const fit = fitWeibull(data)!;
		expect(rel(fit.beta, beta)).toBeLessThan(1e-9);
		expect(rel(fit.eta, eta)).toBeLessThan(1e-9);
		expect(fit.r).toBeGreaterThan(0.999999);
	});

	test('推定できないデータ', () => {
		expect(fitWeibull([{ t: 100, failed: true }, { t: 100, failed: true }])).toBeNull();
		expect(fitWeibull([{ t: 100, failed: true }, { t: 200, failed: false }])).toBeNull();
		// β が 20 を超える（ほとんど同じ時刻）
		expect(fitWeibull([{ t: 1000, failed: true }, { t: 1001, failed: true }])).toBeNull();
	});

	test('読み取り', () => {
		const d = parseWeibull('120,190,250,300,410+,500')!;
		expect(d.mode).toBe('data');
		if (d.mode === 'data') {
			expect(d.data.length).toBe(6);
			expect(d.data[4]).toEqual({ t: 410, failed: false });
		}
		// 空白で区切ってもよい
		expect(parseWeibull('120, 190, 250 t=100')).not.toBeNull();
		const dist = parseWeibull('beta=2 eta=1000 t=500')!;
		expect(dist).toEqual({ mode: 'dist', beta: 2, eta: 1000, t: 500 });
		expect(parseWeibull('100,200+')).toBeNull();
		expect(parseWeibull('100,200 beta=2')).toBeNull();
		expect(parseWeibull('beta=2')).toBeNull();
		expect(parseWeibull('beta=0.05 eta=10')).toBeNull();
		expect(parseWeibull('beta=21 eta=10')).toBeNull();
		expect(parseWeibull('100,-200,300')).toBeNull();
		expect(parseWeibull('100,200,abc')).toBeNull();
		expect(parseWeibull('100,200 x=1')).toBeNull();
		expect(parseWeibull('beta=2 eta=10 eta=20')).toBeNull();
		expect(parseWeibull(Array.from({ length: WEIBULL_MAX_DATA }, (_, i) => i + 1).join(','))).not.toBeNull();
		expect(parseWeibull(Array.from({ length: WEIBULL_MAX_DATA + 1 }, (_, i) => i + 1).join(','))).toBeNull();
		expect(parseWeibull(`beta=2 eta=1${'0'.repeat(ARGS_MAX_LENGTH)}`)).toBeNull();
	});

	test('ワイブル確率紙の直線は範囲の中で、当てはめの式の上にある', () => {
		const d = parseWeibull('120,190,250,300,410+,500')!;
		if (d.mode !== 'data') throw new Error();
		const fit = fitWeibull(d.data)!;
		const p = weibullPaper(fit);
		expect(p.line.length).toBe(2);
		for (const [x, y] of p.line) {
			expect(x).toBeGreaterThanOrEqual(p.xRange[0] - 1e-9);
			expect(x).toBeLessThanOrEqual(p.xRange[1] + 1e-9);
			expect(y).toBeGreaterThanOrEqual(p.yRange[0] - 1e-9);
			expect(y).toBeLessThanOrEqual(p.yRange[1] + 1e-9);
			expect(Math.abs(x * Math.LN10 - (fit.a + fit.b * y))).toBeLessThan(1e-9);
		}
		expect(p.yRange).toEqual([weibullY(0.01), weibullY(0.99)]);
		for (const q of fit.points) {
			expect(Math.log10(q.t)).toBeGreaterThanOrEqual(p.xRange[0]);
			expect(Math.log10(q.t)).toBeLessThanOrEqual(p.xRange[1]);
		}
	});

	test('分布の図の範囲は η の前後に収まる', () => {
		for (const beta of [0.1, 0.5, 1, 3, 20]) {
			const [a, b] = weibullDistRange(beta, 1000);
			expect(b).toBeGreaterThan(a);
			expect(a).toBeGreaterThanOrEqual(3 - 4);
			expect(b).toBeLessThanOrEqual(3 + 3);
		}
	});
});

describe('系の信頼度', () => {
	test('k-out-of-n と待機冗長', () => {
		expect(rel(kofnR(1, 3, 0.9), 1 - 0.1 ** 3)).toBeLessThan(1e-12);
		expect(rel(kofnR(3, 3, 0.9), 0.9 ** 3)).toBeLessThan(1e-12);
		expect(rel(kofnR(2, 3, 0.98), 0.98 ** 3 + 3 * 0.98 ** 2 * 0.02)).toBeLessThan(1e-12);
		expect(rel(standbyR(1, 0.3), Math.exp(-0.3))).toBeLessThan(1e-12);
		expect(rel(standbyR(2, 0.1), Math.exp(-0.1) * 1.1)).toBeLessThan(1e-12);
		// 待機冗長は同じ部品の並列より高い
		expect(standbyR(2, 0.5)).toBeGreaterThan(1 - (1 - Math.exp(-0.5)) ** 2);
	});

	test('見本の系の値', () => {
		const r = parseRbd('series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))')!;
		expect(r.blocks).toBe(1 + 2 + 3);
		expect(r.depth).toBe(2);
		const expected = 0.95 * (1 - 0.1 ** 2) * (0.98 ** 3 + 3 * 0.98 ** 2 * 0.02);
		expect(rel(rbdR(r.root), expected)).toBeLessThan(1e-12);
		// 空白を入れてもよい
		expect(rel(rbdR(parseRbd('series( 0.95, parallel(0.9, 0.9), kofn(2,3,0.98) )')!.root), expected)).toBeLessThan(1e-12);
		expect(rbdR(parseRbd('0.9')!.root)).toBe(0.9);
		expect(rel(rbdR(parseRbd('standby(3,1)')!.root), Math.exp(-1) * 2.5)).toBeLessThan(1e-12);
	});

	test('読めない書き方と数え過ぎ', () => {
		expect(parseRbd('')).toBeNull();
		expect(parseRbd('series(0.9,1.1)')).toBeNull();
		expect(parseRbd('series(0.9,-0.1)')).toBeNull();
		expect(parseRbd('series(0.9')).toBeNull();
		expect(parseRbd('series(0.9))')).toBeNull();
		expect(parseRbd('series()')).toBeNull();
		expect(parseRbd('serial(0.9,0.9)')).toBeNull();
		expect(parseRbd('kofn(4,3,0.9)')).toBeNull();
		expect(parseRbd('kofn(1.5,3,0.9)')).toBeNull();
		expect(parseRbd('kofn(2,3)')).toBeNull();
		expect(parseRbd('standby(2,101)')).toBeNull();
		expect(parseRbd('standby(0,1)')).toBeNull();
		expect(parseRbd('series(0.9,0.9) x=1')).toBeNull();
		// ブロックは 24 個まで（kofn は n 個に数える）
		expect(parseRbd(`series(${Array(RBD_MAX_BLOCKS).fill('0.9').join(',')})`)).not.toBeNull();
		expect(parseRbd(`series(${Array(RBD_MAX_BLOCKS + 1).fill('0.9').join(',')})`)).toBeNull();
		expect(parseRbd('series(kofn(2,24,0.9),0.9)')).toBeNull();
		expect(parseRbd('kofn(2,25,0.9)')).toBeNull();
		// 入れ子は 4 段まで
		expect(parseRbd('series(parallel(series(parallel(0.9,0.9))))')).not.toBeNull();
		expect(parseRbd('series(parallel(series(parallel(series(0.9)))))')).toBeNull();
		// 400 字を超える原文は読まない
		expect(parseRbd(`series(0.9,${'0'.repeat(ARGS_MAX_LENGTH)})`)).toBeNull();
	});

	test('ブロック図の配置', () => {
		const series = layoutRbd(parseRbd('series(0.9,0.8,0.7)')!.root);
		expect(series.boxes.length).toBe(3);
		expect(series.w).toBeCloseTo(3 * RBD_BOX.w, 12);
		expect(series.h).toBeCloseTo(RBD_BOX.h, 12);
		const par = layoutRbd(parseRbd('parallel(0.9,series(0.8,0.7))')!.root);
		expect(par.boxes.length).toBe(3);
		expect(par.w).toBeCloseTo(2 * RBD_BOX.w + 2 * RBD_BOX.rail, 12);
		expect(par.h).toBeCloseTo(2 * RBD_BOX.h, 12);
		const big = layoutRbd(parseRbd('series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))')!.root);
		for (const l of [...par.lines, ...big.lines]) {
			for (const v of l) expect(Number.isFinite(v)).toBe(true);
		}
		for (const b of big.boxes) {
			expect(b.x).toBeGreaterThanOrEqual(0);
			expect(b.y).toBeGreaterThanOrEqual(0);
			expect(b.x + b.w).toBeLessThanOrEqual(big.w + 1e-9);
			expect(b.y + b.h).toBeLessThanOrEqual(big.h + 1e-9);
		}
		// 文字の長い k-out-of-n と待機冗長は箱を広くする。並べても隣と重ならない
		const wide = layoutRbd(parseRbd('series(standby(12,0.123),standby(3,1.5),kofn(2,9,0.123))')!.root);
		expect(wide.w).toBeCloseTo(2 * RBD_BOX.standbyW + RBD_BOX.kofnW, 12);
		for (let k = 1; k < wide.boxes.length; k++) {
			expect(wide.boxes[k].x).toBeGreaterThan(wide.boxes[k - 1].x + wide.boxes[k - 1].w);
		}
		// 幅の違うものを並列にしても、狭いほうの線は右の縦の線まで届く
		const mixed = layoutRbd(parseRbd('parallel(0.9,standby(2,0.1))')!.root);
		const right = mixed.w - RBD_BOX.rail / 2;
		expect(mixed.w).toBeCloseTo(RBD_BOX.standbyW + 2 * RBD_BOX.rail, 12);
		expect(mixed.lines.filter(l => l[1] === l[3] && l[0] < right && Math.abs(l[2] - right) < 1e-9).length).toBe(2);
		// 箱に書く信頼度は、その部分の値
		expect(big.boxes.find(b => b.node.kind === 'kofn')!.R).toBeCloseTo(kofnR(2, 3, 0.98), 12);
	});
});

describe('MTBF と稼働率', () => {
	test('稼働率と信頼度', () => {
		const m = parseMtbf('MTBF=2000 MTTR=8 t=100')!;
		const r = solveMtbf(m);
		expect(rel(r.A, 2000 / 2008)).toBeLessThan(1e-12);
		expect(rel(r.lambda, 1 / 2000)).toBeLessThan(1e-12);
		expect(rel(r.R!, Math.exp(-0.05))).toBeLessThan(1e-12);
		expect(r.As).toBe(r.A);
		expect(rel(r.downPerYear, (8 / 2008) * 8760)).toBeLessThan(1e-12);
		const p = solveMtbf(parseMtbf('MTBF=2000 MTTR=8 t=100 n=2 parallel')!);
		expect(rel(p.As, 1 - (8 / 2008) ** 2)).toBeLessThan(1e-12);
		expect(rel(p.Rs!, 1 - (1 - Math.exp(-0.05)) ** 2)).toBeLessThan(1e-12);
		const s = solveMtbf(parseMtbf('MTBF=2000 MTTR=8 n=3 series')!);
		expect(rel(s.As, (2000 / 2008) ** 3)).toBeLessThan(1e-12);
		expect(s.R).toBeNull();
		expect(solveMtbf(parseMtbf('MTBF=100 MTTR=0')!).A).toBe(1);
	});

	test('読めない書き方', () => {
		expect(parseMtbf('MTBF=2000')).toBeNull();
		expect(parseMtbf('MTTR=8')).toBeNull();
		expect(parseMtbf('MTBF=2000 MTTR=8 n=1.5')).toBeNull();
		expect(parseMtbf(`MTBF=2000 MTTR=8 n=${MTBF_RANGES.n[1] + 1}`)).toBeNull();
		expect(parseMtbf('MTBF=2000 MTTR=-1')).toBeNull();
		expect(parseMtbf('MTBF=0 MTTR=8')).toBeNull();
		expect(parseMtbf('MTBF=2000 MTTR=8 mixed')).toBeNull();
		expect(parseMtbf('MTBF=2000 MTTR=8 series parallel')).toBeNull();
		expect(parseMtbf('MTBF=2000 MTTR=8 mtbf=3')).toBeNull();
		expect(parseMtbf('MTBF=2000 MTBF=3000 MTTR=8')).toBeNull();
	});
});

describe('工房の見本と上限', () => {
	test('見本はそれぞれの読み取りで読め、上限の表に入っている', () => {
		const parsers: Record<string, (s: string) => unknown> = { weibull: parseWeibull, rbd: parseRbd, mtbf: parseMtbf };
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name)!;
			expect(e.field).toBe('reliability');
			expect(parse(exampleBody(e)!)).not.toBeNull();
		}
		// 組み立て器で読めるのは mtbf だけ（weibull と rbd は値が単純な数でない）
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'mtbf')!)).not.toBeNull();
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'weibull')!)).toBeNull();
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'rbd')!)).toBeNull();
		const src = readFileSync(resolve(import.meta.dirname, '../../../frontend-shared/js/mfm-extra.ts'), 'utf-8');
		const limit = (name: string) => Number(new RegExp(`\\n\\t${name}: (\\d+),`).exec(src)?.[1]);
		expect(limit('weibull')).toBe(4);
		expect(limit('rbd')).toBe(6);
		expect(limit('mtbf')).toBe(8);
	});
});

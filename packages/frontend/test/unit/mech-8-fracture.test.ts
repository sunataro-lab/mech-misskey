/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した破壊力学・疲労の芯（mech.8: 応力拡大係数・Paris 則・修正グッドマン線図・マイナー則）の試験

import { describe, expect, test } from 'vitest';
import {
	criticalA, integrateParis, knobRange, parseCrackgrowth, parseGoodman, parseMiner, parseSif, readSn, shapeQ, sifAt, sifMaxA,
	snLabel, snLife, snStrength, solveGoodman, solveMiner, solveParis,
} from '@/utility/fracture.js';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('応力拡大係数', () => {
	test('中央き裂: 幅が十分広いと K = σ√(πa)（a は mm、K は MPa√m）', () => {
		const s = parseSif('center a=10 W=100000 sigma=100')!;
		const k = sifAt(s, 10)!;
		expect(rel(k.K, 100 * Math.sqrt(Math.PI * 0.01))).toBeLessThan(1e-6);
		expect(k.K).toBeCloseTo(17.7245, 3);
	});

	test('中央き裂: Feddersen の割線の補正（a = 10、W = 100 で Y = √sec 18°）', () => {
		const s = parseSif('center a=10 W=100 sigma=100')!;
		const k = sifAt(s, 10)!;
		expect(k.Y).toBeCloseTo(Math.sqrt(1 / Math.cos(Math.PI / 10)), 12);
		expect(k.K).toBeCloseTo(18.175, 2);
	});

	test('端のき裂: a/W = 0.1 で Y = 1.1836、a/W → 0 で 1.12', () => {
		const s = parseSif('edge a=10 W=100 sigma=100')!;
		expect(sifAt(s, 10)!.Y).toBeCloseTo(1.12 - 0.0231 + 0.1055 - 0.02172 + 0.003039, 10);
		expect(sifAt(s, 1e-6)!.Y).toBeCloseTo(1.12, 6);
	});

	test('半円の表面き裂（a/c = 1、浅く幅が広い）: 最深点 1.04/√Q と表面の点 1.1 倍', () => {
		const s = parseSif('surface a=0.1 c=0.1 t=1000 W=100000 sigma=100')!;
		const k = sifAt(s, 0.1)!;
		const base = 100 * Math.sqrt(Math.PI * 0.1 / 1000);
		expect(shapeQ(1)).toBeCloseTo(2.464, 10);
		expect(k.Kdeep! / base).toBeCloseTo(1.04 / Math.sqrt(2.464), 4);
		expect(k.Ksurf! / base).toBeCloseTo(1.04 * 1.1 / Math.sqrt(2.464), 4);
		expect(k.K).toBe(Math.max(k.Kdeep!, k.Ksurf!));
	});

	test('限界のき裂の長さ: 幅が広い中央き裂で a = (KIc/σ)²/π', () => {
		const s = parseSif('center a=1 W=100000 sigma=100 KIc=30')!;
		const ac = criticalA(s, 30, sifMaxA(s))!;
		expect(ac).toBeCloseTo(0.09 / Math.PI * 1000, 3);
		expect(sifAt(s, ac)!.K).toBeCloseTo(30, 6);
	});

	test('限界に式の範囲の中で届かなければ null', () => {
		const s = parseSif('edge a=1 W=10 sigma=1 KIc=100')!;
		expect(criticalA(s, 100, sifMaxA(s))).toBeNull();
	});

	test('読めない・範囲の外は null', () => {
		expect(parseSif('center a=36 W=100')).toBeNull(); // 2a/W > 0.7
		expect(parseSif('center a=35 W=100')).not.toBeNull();
		expect(parseSif('edge a=61 W=100')).toBeNull(); // a/W > 0.6
		expect(parseSif('surface a=5 c=4 t=10')).toBeNull(); // a/c > 1
		expect(parseSif('surface a=9 c=10 t=10')).toBeNull(); // a/t > 0.8
		expect(parseSif('surface a=5 c=30 t=10 W=100')).toBeNull(); // 2c/W > 0.5
		expect(parseSif('center a=5 c=5')).toBeNull(); // c は表面き裂だけ
		expect(parseSif('hole a=5')).toBeNull();
		expect(parseSif('center a=0')).toBeNull();
		expect(parseSif('center a=5 sigma=-1')).toBeNull();
		expect(parseSif('center a=5 a=6')).toBeNull();
		expect(parseSif('center a=5 x=1')).toBeNull();
	});

	test('つまみの範囲は書いた値を含む（小さい a でも K がつまみの下限で丸められない）', () => {
		const s = parseSif('center a=0.1 W=100 sigma=100')!;
		const max = sifMaxA(s);
		const r = knobRange(s.a, max);
		expect(r.min).toBe(0.1);
		expect(r.min).toBeLessThan(max / 100);
		expect(r.max).toBe(max);
		// 書いた a の K は幅の補正がほぼ 1 の σ√(πa)
		expect(rel(sifAt(s, Math.min(s.a, max))!.K, 100 * Math.sqrt(Math.PI * 0.1e-3))).toBeLessThan(1e-5);
		expect(knobRange(50, 100)).toEqual({ min: 1, max: 100 });
		expect(knobRange(300, 100)).toEqual({ min: 1, max: 300 });
	});
});

describe('Paris 則', () => {
	test('Y が一定なら閉じた式の回数に一致する（m = 3 と m = 2）', () => {
		const C = 1e-11;
		const ds = 100;
		const a0 = 1; const a1 = 20;
		for (const m of [3, 2]) {
			const { N } = integrateParis(() => 1, a0, a1, C, m, ds);
			const k = C * (ds * Math.sqrt(Math.PI)) ** m;
			const exact = m === 2
				? Math.log(a1 / a0) / k
				: ((a1 / 1000) ** (1 - m / 2) - (a0 / 1000) ** (1 - m / 2)) / (k * (1 - m / 2));
			expect(rel(N, exact)).toBeLessThan(1e-8);
		}
	});

	test('限界の長さまで積分し、曲線は回数が増える順', () => {
		const p = parseCrackgrowth('C=1e-11 m=3 shape=center a0=1 W=1000 ds=100 KIc=30')!;
		const r = solveParis(p)!;
		expect(r.critical).toBe(true);
		const s = parseSif('center a=1 W=1000 sigma=100')!;
		expect(r.aEnd).toBeCloseTo(criticalA(s, 30, sifMaxA(s))!, 9);
		expect(r.curve[0]).toEqual([1, 0]);
		expect(r.curve.at(-1)![1]).toBe(r.N);
		for (let i = 1; i < r.curve.length; i++) expect(r.curve[i][1]).toBeGreaterThan(r.curve[i - 1][1]);
	});

	test('初めから限界なら 0 回。範囲の中で届かなければ範囲の終わりまで', () => {
		const p = parseCrackgrowth('a0=30 W=1000 ds=100 KIc=30')!;
		expect(solveParis(p)).toEqual({ aEnd: 30, critical: true, N: 0, curve: [[30, 0]] });
		const q = solveParis(parseCrackgrowth('shape=edge a0=1 W=10 ds=1 KIc=100')!)!;
		expect(q.critical).toBe(false);
		expect(q.aEnd).toBeCloseTo(6, 12);
	});

	test('読めない・範囲の外は null', () => {
		expect(parseCrackgrowth('shape=surface')).toBeNull();
		expect(parseCrackgrowth('a0=40 W=100')).toBeNull(); // 中央き裂の範囲 0.35W の外
		expect(parseCrackgrowth('C=0')).toBeNull();
		expect(parseCrackgrowth('m=11')).toBeNull();
		expect(parseCrackgrowth('center')).toBeNull();
	});
});

describe('S-N 曲線', () => {
	test('Basquin は 2N の形。寿命は強さの逆', () => {
		const sn = readSn('900,-0.1')!;
		expect(snStrength(sn, 1e6)).toBeCloseTo(900 * (2e6) ** -0.1, 10);
		expect(rel(snLife(sn, 200), 0.5 * 4.5 ** 10)).toBeLessThan(1e-12);
	});

	test('点の形は両対数でつなぐ。端の外は延ばす', () => {
		const sn = readSn('1e3,360;1e6,200')!;
		expect(snStrength(sn, 1e3)).toBeCloseTo(360, 10);
		expect(snStrength(sn, 10 ** 4.5)).toBeCloseTo(Math.sqrt(360 * 200), 8);
		expect(rel(snLife(sn, snStrength(sn, 1e7)), 1e7)).toBeLessThan(1e-12);
		expect(readSn('1e6,200;1e3,360')).toBeNull(); // N が減る
		expect(readSn('1e3,200;1e6,360')).toBeNull(); // S が増える
		expect(readSn('900,0.1')).toBeNull(); // b ≥ 0
		expect(readSn('1e3,300')).toBeNull();
	});
});

describe('修正グッドマン線図', () => {
	test('手計算の例（Su 400・Se 200・σm 100・σa 80・Sy 300）', () => {
		const g = parseGoodman('Su=400 Se=200 Sy=300 sm=100 sa=80')!;
		const r = solveGoodman(g);
		expect(r.nFatigue).toBeCloseTo(1 / 0.65, 12);
		expect(r.nSoderberg).toBeCloseTo(1 / (0.4 + 1 / 3), 12);
		expect(r.nYield).toBeCloseTo(300 / 180, 12);
		// ガーバー: n·σa/Se + (n·σm/Su)² = 1
		const n = r.nGerber!;
		expect(n * 80 / 200 + (n * 100 / 400) ** 2).toBeCloseTo(1, 12);
	});

	test('平均応力が圧縮なら σa = Se/n で見る。Sy が無ければ降伏の線は無い', () => {
		const r = solveGoodman(parseGoodman('Su=400 Se=200 Sy=300 sm=-50 sa=80')!);
		expect(r.nFatigue).toBe(2.5);
		expect(r.nYield).toBeCloseTo(300 / 130, 12);
		expect(r.nGerber).toBeNull();
		expect(solveGoodman(parseGoodman('sm=100 sa=80')!).nYield).toBeNull();
	});

	test('sn= と N= から Se を出す。Se= も書いたら Se= を使う', () => {
		const g = parseGoodman('Su=1000 sn=900,-0.1 N=1e6')!;
		expect(g.Se).toBeCloseTo(900 * (2e6) ** -0.1, 10);
		expect(parseGoodman('Su=1000 Se=300 sn=900,-0.1')!.Se).toBe(300);
		expect(parseGoodman('N=1e6')).toBeNull(); // sn= の無い N=
		expect(parseGoodman('Su=100 Se=200')).toBeNull(); // Se > Su
		expect(parseGoodman('Su=400 Sy=500')).toBeNull(); // Sy > Su
		expect(parseGoodman('sa=0')).toBeNull();
		expect(parseGoodman('sn=abc')).toBeNull();
	});
});

describe('マイナー則', () => {
	test('段ごとの n/N の合計と、繰り返せる回数', () => {
		const m = parseMiner('blocks=200,1e4;150,1e5;100,5e5 sn=900,-0.1')!;
		const r = solveMiner(m);
		const sn = readSn('900,-0.1')!;
		const D = 1e4 / snLife(sn, 200) + 1e5 / snLife(sn, 150) + 5e5 / snLife(sn, 100);
		expect(rel(r.D, D)).toBeLessThan(1e-12);
		expect(r.repeats).toBeCloseTo(1 / D, 6);
		expect(r.rows.map(x => x.sa)).toEqual([200, 150, 100]);
	});

	test('読めない・範囲の外は null', () => {
		expect(parseMiner('blocks=200,1e4 sn=900,0.1')).toBeNull();
		expect(parseMiner('blocks=200')).toBeNull();
		expect(parseMiner('blocks=-200,1e4')).toBeNull();
		expect(parseMiner('blocks=200,1e4 x=1')).toBeNull();
		expect(parseMiner(`blocks=${Array.from({ length: 13 }, () => '100,1').join(';')}`)).toBeNull();
		expect(parseMiner('blocks=200,1e4')).not.toBeNull(); // sn= の既定は 900,-0.1
	});

	test('sn= を書かなければ既定を使ったと分かり、使った曲線を 1 行で出せる', () => {
		const d = parseMiner('blocks=200,1e4')!;
		expect(d.snDefault).toBe(true);
		expect(snLabel(d.sn)).toBe('Sf = 900 MPa, b = -0.1');
		expect(parseMiner('blocks=200,1e4 sn=900,-0.1')!.snDefault).toBeUndefined();
		expect(snLabel(readSn('1e3,500;1e6,250;1e7,200')!)).toBe('(N, S MPa) = (1000, 500) … (1e7, 200) [3]');
	});
});

describe('工房の見本', () => {
	test('破壊力学・疲労の分野の見本はそれぞれの読み取りで読める', async () => {
		const { MFM_CATALOG, exampleBody } = await import('@/utility/mech-mfm-catalog.js');
		const parsers: Record<string, (s: string) => unknown> = {
			sif: parseSif, crackgrowth: parseCrackgrowth, goodman: parseGoodman, miner: parseMiner,
		};
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name);
			expect(e?.field, name).toBe('fracture');
			expect(parse(exampleBody(e!)!), name).not.toBeNull();
		}
	});
});

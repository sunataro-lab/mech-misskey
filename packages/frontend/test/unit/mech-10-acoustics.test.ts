/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した音響・騒音の芯（mech.10: dB の合成と距離の減衰・管の共鳴・A 特性・遮音の質量則）の試験

import { describe, expect, test } from 'vitest';
import {
	AIR_RHO_C, aWeight, BAND_NAMES, bandCenter, coincidence, cWeight, freqTicks, parseAweight, parseMasslaw, parseSpl, parseTube,
	solveAweight, solveSpl, solveTube, speedOfSound, SPL_MAX_SOURCES, splAt, splRange, sumDb, tlField, tlNormal, tubeShape,
} from '@/utility/acoustics.js';
import { ARGS_MAX_LENGTH } from '@/utility/mech-args.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('dB の合成と距離の減衰', () => {
	test('同じ値 2 つで +3.01 dB、10 個で +10 dB', () => {
		expect(sumDb([80, 80]) - 80).toBeCloseTo(10 * Math.log10(2), 12);
		expect(sumDb(Array(10).fill(70))).toBeCloseTo(80, 12);
		const s = parseSpl('L=80,85,90')!;
		expect(solveSpl(s).total).toBeCloseTo(10 * Math.log10(10 ** 8 + 10 ** 8.5 + 10 ** 9), 12);
	});

	test('点音源は 10 倍で −20 dB、線音源は −10 dB。r を基準に数える', () => {
		const p = parseSpl('L=90 src=point r=2 to=20')!;
		expect(solveSpl(p).atTo).toBeCloseTo(70, 12);
		const l = parseSpl('L=90 src=line r=2 to=20')!;
		expect(solveSpl(l).atTo).toBeCloseTo(80, 12);
		expect(splAt(p, 90, 4)).toBeCloseTo(90 - 20 * Math.log10(2), 12);
		expect(parseSpl('L=90')!.r).toBe(1);
	});

	test('暗騒音を引く。差が小さいと margin が 3 未満', () => {
		const s = parseSpl('L=85 bg=80')!;
		const r = solveSpl(s);
		expect(r.source).toBeCloseTo(10 * Math.log10(10 ** 8.5 - 10 ** 8), 12);
		expect(r.margin).toBeCloseTo(5, 12);
		expect(solveSpl(parseSpl('L=82 bg=80')!).margin).toBeLessThan(3);
		// 合わせた値が暗騒音以下は原文
		expect(parseSpl('L=80 bg=80')).toBeNull();
		expect(parseSpl('L=70,70 bg=74')).toBeNull();
	});

	test('音源の数・範囲・知らない名前・重なり・長さ', () => {
		expect(parseSpl(`L=${Array(SPL_MAX_SOURCES).fill(60).join(',')}`)).not.toBeNull();
		expect(parseSpl(`L=${Array(SPL_MAX_SOURCES + 1).fill(60).join(',')}`)).toBeNull();
		expect(parseSpl('L=201')).toBeNull();
		expect(parseSpl('L=-21')).toBeNull();
		expect(parseSpl('L=80,,85')).toBeNull();
		expect(parseSpl('L=80 src=plane')).toBeNull();
		expect(parseSpl('L=80 r=0')).toBeNull();
		expect(parseSpl('L=80 x=1')).toBeNull();
		expect(parseSpl('L=80 L=85')).toBeNull();
		expect(parseSpl('80')).toBeNull();
		expect(parseSpl(`L=80 ${' '.repeat(ARGS_MAX_LENGTH)}`)).toBeNull();
	});

	test('距離の軸は 2 桁以上で、r と to を含む', () => {
		const [lo, hi] = splRange(parseSpl('L=80 r=3 to=700')!);
		expect(lo).toBeLessThanOrEqual(Math.log10(3));
		expect(hi).toBeGreaterThanOrEqual(Math.log10(700));
		const [a, b] = splRange(parseSpl('L=80')!);
		expect(b - a).toBeGreaterThanOrEqual(2);
	});
});

describe('管の共鳴', () => {
	test('音速: 0 ℃ で 331.3、20 ℃ で 343.2 m/s ほど', () => {
		expect(speedOfSound(0)).toBeCloseTo(331.3, 10);
		expect(speedOfSound(20)).toBeCloseTo(343.2, 1);
	});

	test('開管 f = n c / 2L、閉管 f = (2n − 1) c / 4L（補正なし）', () => {
		const o = parseTube('open L=0.5 n=3 T=20')!;
		const ro = solveTube(o);
		const c = speedOfSound(20);
		expect(rel(ro.f, 3 * c / 1)).toBeLessThan(1e-12);
		expect(ro.freqs.slice(0, 3).map(f => f / ro.freqs[0])).toEqual([1, 2, 3]);
		const cl = parseTube('closed L=0.5 n=2')!;
		const rc = solveTube(cl);
		expect(rel(rc.f, 3 * c / 2)).toBeLessThan(1e-12);
		expect(rc.freqs.slice(0, 3).map(f => Math.round(f / rc.freqs[0]))).toEqual([1, 3, 5]);
	});

	test('管端補正: 開管は両端、閉管は片側に 0.6 × 半径', () => {
		const o = solveTube(parseTube('open L=1 d=0.05')!);
		expect(o.Leff).toBeCloseTo(1 + 2 * 0.6 * 0.025, 12);
		const c = solveTube(parseTube('closed L=1 d=0.05')!);
		expect(c.Leff).toBeCloseTo(1 + 0.6 * 0.025, 12);
		// 太い管は注記
		expect(solveTube(parseTube('open L=0.2 n=20 d=0.1')!).thick).toBe(true);
	});

	test('定在波の形: 開管は端で圧力が節、閉管は閉じた端で変位が節・開いた端（補正なし）で圧力が節', () => {
		const o = parseTube('open L=1 n=2')!;
		const ro = solveTube(o);
		expect(Math.abs(tubeShape(o, ro, 0).p)).toBeLessThan(1e-12);
		expect(Math.abs(tubeShape(o, ro, 1).p)).toBeLessThan(1e-12);
		expect(Math.abs(tubeShape(o, ro, 0.25).p)).toBeCloseTo(1, 12);
		const c = parseTube('closed L=1 n=1')!;
		const rc = solveTube(c);
		expect(tubeShape(c, rc, 0).xi).toBeCloseTo(0, 12);
		expect(tubeShape(c, rc, 0).p).toBeCloseTo(1, 12);
		expect(Math.abs(tubeShape(c, rc, 1).p)).toBeLessThan(1e-12);
	});

	test('読めない書き方', () => {
		expect(parseTube('open n=1')).toBeNull();
		expect(parseTube('half L=1')).toBeNull();
		expect(parseTube('open closed L=1')).toBeNull();
		expect(parseTube('L=1 n=1.5')).toBeNull();
		expect(parseTube('L=1 n=21')).toBeNull();
		expect(parseTube('L=1 n=0')).toBeNull();
		expect(parseTube('L=1 T=101')).toBeNull();
		expect(parseTube('L=0.1 d=0.2')).toBeNull();
		expect(parseTube('L=1 L=2')).toBeNull();
		expect(parseTube('L=1 f=2')).toBeNull();
		expect(parseTube('L=1')!.kind).toBe('open');
	});
});

describe('A 特性・C 特性', () => {
	// IEC 61672-1:2013 の表 3 の値（pyfar が写した値）。正確な中心周波数で計算して 0.1 dB に丸めたものと比べる
	const TABLE_A = [-39.4, -34.6, -30.2, -26.2, -22.5, -19.1, -16.1, -13.4, -10.9, -8.6, -6.6, -4.8, -3.2, -1.9, -0.8, 0, 0.6, 1.0, 1.2, 1.3, 1.2, 1.0, 0.5, -0.1, -1.1, -2.5, -4.3, -6.6];
	const TABLE_C = [-3.0, -2.0, -1.3, -0.8, -0.5, -0.3, -0.2, -0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.1, -0.2, -0.3, -0.5, -0.8, -1.3, -2.0, -3.0, -4.4, -6.2, -8.5];

	test('28 帯とも表の値と 0.06 dB 以内', () => {
		expect(BAND_NAMES.length).toBe(28);
		BAND_NAMES.forEach((_, i) => {
			const f = bandCenter(i - 15);
			expect(Math.abs(aWeight(f) - TABLE_A[i])).toBeLessThan(0.06);
			expect(Math.abs(cWeight(f) - TABLE_C[i])).toBeLessThan(0.06);
		});
		expect(Math.abs(aWeight(1000))).toBeLessThan(0.01);
		expect(Math.abs(cWeight(1000))).toBeLessThan(0.01);
		expect(bandCenter(-15)).toBeCloseTo(31.6227766, 6);
	});

	test('オクターブ帯の合計: 補正を足してエネルギーで合わせる', () => {
		const a = parseAweight('63:70 125:72 250:75 500:73 1k:70 2k:65 4k:60 8k:55')!;
		expect(a.octave).toBe(true);
		expect(a.c).toBe(false);
		const r = solveAweight(a);
		expect(r.LZ).toBeCloseTo(sumDb([70, 72, 75, 73, 70, 65, 60, 55]), 12);
		expect(r.LA).toBeCloseTo(sumDb(a.bands.map(b => b.L + aWeight(b.f))), 12);
		// 低い音が多いので dB(A) は dB(Z) より小さい
		expect(r.LA).toBeLessThan(r.LZ);
		// 1 kHz だけなら同じ
		expect(solveAweight(parseAweight('1k:80')!).LA).toBeCloseTo(80, 1);
	});

	test('1/3 オクターブ帯と並べ替え・c', () => {
		const a = parseAweight('1.25k:60 31.5:50 c 16k:40')!;
		expect(a.octave).toBe(false);
		expect(a.c).toBe(true);
		expect(a.bands.map(b => b.name)).toEqual(['31.5', '1.25k', '16k']);
		expect(parseAweight(BAND_NAMES.map(n => `${n}:60`).join(' '))!.bands.length).toBe(28);
	});

	test('読めない書き方: 表に無い名前・重なり・範囲・数・キーの形', () => {
		expect(parseAweight('1000:70')).toBeNull();
		expect(parseAweight('20k:70')).toBeNull();
		expect(parseAweight('25:70')).toBeNull();
		expect(parseAweight('1k:70 1k:71')).toBeNull();
		expect(parseAweight('1k:201')).toBeNull();
		expect(parseAweight('1k:-51')).toBeNull();
		expect(parseAweight('1k:x')).toBeNull();
		expect(parseAweight('c')).toBeNull();
		expect(parseAweight('c c 1k:70')).toBeNull();
		expect(parseAweight('1k:70 L=1')).toBeNull();
		expect(parseAweight('')).toBeNull();
	});

	test('周波数の目盛りは 100・1k・10k と書く', () => {
		expect(freqTicks(Math.log10(20), Math.log10(20000)).map(t => t.label)).toEqual(['100', '1k', '10k']);
	});
});

describe('遮音の質量則', () => {
	test('垂直入射: 面密度か周波数が 2 倍で約 6 dB、音場入射は −5 dB', () => {
		const a = tlNormal(20, 500);
		expect(a).toBeCloseTo(10 * Math.log10(1 + (Math.PI * 500 * 20 / AIR_RHO_C) ** 2), 12);
		expect(tlNormal(40, 500) - a).toBeCloseTo(6, 0);
		expect(tlNormal(20, 1000) - a).toBeCloseTo(6, 0);
		expect(a - tlField(20, 500)).toBeCloseTo(5, 12);
		// 質量則の効かない低い所でも、音場入射の目安は負にしない
		expect(tlNormal(1, 20)).toBeLessThan(5);
		expect(tlField(1, 20)).toBe(0);
		// よく使われる近似 20 log10(m f) − 42 と 0.5 dB 以内
		expect(Math.abs(a - (20 * Math.log10(20 * 500) - 42))).toBeLessThan(0.5);
	});

	test('厚さと密度から面密度、E からコインシデンスの周波数（アルミ 12 mm で約 1 kHz）', () => {
		const w = parseMasslaw('t=12 rho=2700 E=70 nu=0.33')!;
		expect(w.m).toBeCloseTo(32.4, 12);
		const fc = coincidence(w)!;
		const B = 70e9 * 0.012 ** 3 / (12 * (1 - 0.33 ** 2));
		expect(rel(fc, 343 ** 2 / (2 * Math.PI) * Math.sqrt(32.4 / B))).toBeLessThan(1e-12);
		expect(fc).toBeGreaterThan(950);
		expect(fc).toBeLessThan(1050);
		// 厚さに反比例する
		expect(rel(coincidence(parseMasslaw('t=24 rho=2700 E=70 nu=0.33')!)!, fc / 2)).toBeLessThan(1e-12);
		expect(coincidence(parseMasslaw('m=20')!)).toBeNull();
	});

	test('読めない書き方: m と t・rho は一緒に書けない、E は厚さがあるときだけ、nu は E があるときだけ', () => {
		expect(parseMasslaw('m=20 t=12 rho=2700')).toBeNull();
		expect(parseMasslaw('t=12')).toBeNull();
		expect(parseMasslaw('rho=2700')).toBeNull();
		expect(parseMasslaw('m=20 E=70')).toBeNull();
		expect(parseMasslaw('t=12 rho=2700 nu=0.3')).toBeNull();
		expect(parseMasslaw('m=20 f=10')).toBeNull();
		expect(parseMasslaw('m=0')).toBeNull();
		expect(parseMasslaw('m=20 nu=0.5 E=1 t=1 rho=1')).toBeNull();
		expect(parseMasslaw('m=20 m=30')).toBeNull();
		expect(parseMasslaw('wall m=20')).toBeNull();
		expect(parseMasslaw('')).toBeNull();
	});
});

describe('工房の見本と上限', () => {
	test('見本はそれぞれの読み取りで読め、上限の表に入っている', () => {
		const parsers: Record<string, (s: string) => unknown> = { spl: parseSpl, tube: parseTube, aweight: parseAweight, masslaw: parseMasslaw };
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name)!;
			expect(e.field).toBe('acoustics');
			expect(parse(exampleBody(e)!)).not.toBeNull();
		}
		const src = readFileSync(resolve(import.meta.dirname, '../../../frontend-shared/js/mfm-extra.ts'), 'utf-8');
		const limit = (name: string) => Number(new RegExp(`\\n\\t${name}: (\\d+),`).exec(src)?.[1]);
		expect(limit('spl')).toBe(8);
		expect(limit('tube')).toBe(4);
		expect(limit('aweight')).toBe(6);
		expect(limit('masslaw')).toBe(6);
	});
});

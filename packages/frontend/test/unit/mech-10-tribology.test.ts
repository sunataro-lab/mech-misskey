/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足したトライボロジーの芯（mech.10: ヘルツの接触・ストライベック曲線・すべり軸受の短軸受の近似）の試験

import { describe, expect, test } from 'vitest';
import {
	effectiveModulus, HERTZ_RANGES, hertzStressAt, ISO_VG, JBEARING_MAX_EPS, JBEARING_RANGES, jbearingPressure, jbearingProfiles,
	parseHertz, parseJbearing, parseStribeck, shortBearingLoad, solveHertz, solveJbearing, STRIBECK_RANGES, stribeckMu,
	stribeckRange, stribeckRegime,
} from '@/utility/tribology.js';
import { ARGS_MAX_LENGTH } from '@/utility/mech-args.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('ヘルツの接触', () => {
	test('鋼の球と平面: a = (3FR/4E*)^(1/3)、p0 = 3F/(2πa²)、δ = a²/R', () => {
		const h = parseHertz('sphere R1=10 F=100')!;
		expect(h.R2).toBeNull();
		const r = solveHertz(h);
		const Es = 1000 / (2 * (1 - 0.09) / 200);
		expect(rel(r.Estar, Es)).toBeLessThan(1e-12);
		expect(rel(r.a, Math.cbrt(3 * 100 * 10 / (4 * Es)))).toBeLessThan(1e-12);
		expect(rel(r.p0, 3 * 100 / (2 * Math.PI * r.a ** 2))).toBeLessThan(1e-12);
		expect(rel(r.pm, r.p0 * 2 / 3)).toBeLessThan(1e-12);
		expect(rel(r.delta!, r.a ** 2 / 10)).toBeLessThan(1e-12);
		// R2=flat と書かないのは同じ
		expect(parseHertz('sphere R1=10 R2=flat F=100')).toEqual(h);
	});

	test('球の最大せん断応力は ν = 0.3 で約 0.31 p0、深さ約 0.48a（Johnson の教科書の値）', () => {
		const r = solveHertz(parseHertz('sphere R1=10 F=100')!);
		expect(r.tauMax / r.p0).toBeCloseTo(0.31, 2);
		expect(r.zTau / r.a).toBeCloseTo(0.48, 1);
	});

	test('球の表面の中心: σz = −p0、σr = −(1 + 2ν)/2·p0', () => {
		const s = hertzStressAt('sphere', 1, 1000, 0.3, 0);
		expect(s.sz).toBeCloseTo(-1000, 9);
		expect(s.sr).toBeCloseTo(-800, 9);
	});

	test('円筒: b = √(4qR/(πE*))、p0 = 2q/(πb)、最大せん断応力は約 0.30 p0、深さ約 0.78b', () => {
		const h = parseHertz('cylinder R1=10 R2=20 q=100')!;
		const r = solveHertz(h);
		const R = 1 / (1 / 10 + 1 / 20);
		expect(rel(r.R, R)).toBeLessThan(1e-12);
		expect(rel(r.a, Math.sqrt(4 * 100 * R / (Math.PI * r.Estar)))).toBeLessThan(1e-12);
		expect(rel(r.p0, 2 * 100 / (Math.PI * r.a))).toBeLessThan(1e-12);
		expect(r.delta).toBeNull();
		expect(r.tauMax / r.p0).toBeCloseTo(0.30, 2);
		expect(r.zTau / r.a).toBeCloseTo(0.786, 2);
	});

	test('凹面は曲率の和が正のときだけ。面で接するもの・中に入らないものは読まない', () => {
		expect(parseHertz('sphere R1=10 R2=-12 F=1')).not.toBeNull();
		expect(parseHertz('sphere R1=10 R2=-10 F=1')).toBeNull();
		expect(parseHertz('sphere R1=10 R2=-8 F=1')).toBeNull();
		// ほとんど同じ半径（等価の半径が R1 の 1e6 倍を超える）
		expect(parseHertz('sphere R1=10 R2=-10.000001 F=1')).toBeNull();
	});

	test('a が半径の 1/10 を超えたら印を立てる', () => {
		expect(solveHertz(parseHertz('sphere R1=1 F=1e6 E1=1 E2=1')!).large).toBe(true);
		expect(solveHertz(parseHertz('sphere R1=10 F=100')!).large).toBe(false);
	});

	test('球は F、円筒は q（同時に書けない・入れ違いは読まない）', () => {
		expect(parseHertz('sphere R1=10 q=1')).toBeNull();
		expect(parseHertz('cylinder R1=10 F=1')).toBeNull();
		expect(parseHertz('sphere R1=10 F=1 q=1')).toBeNull();
		expect(parseHertz('R1=10')).toBeNull();
	});

	test('範囲の端・知らない名前・重なり・知らない形・長すぎる原文', () => {
		expect(parseHertz(`sphere R1=${HERTZ_RANGES.R1[0]} F=1`)).not.toBeNull();
		expect(parseHertz('sphere R1=0.0009 F=1')).toBeNull();
		expect(parseHertz('sphere R1=10 F=1 nu1=0.5')).not.toBeNull();
		expect(parseHertz('sphere R1=10 F=1 nu1=0.51')).toBeNull();
		expect(parseHertz('sphere R1=10 F=1 E1=1500.1')).toBeNull();
		expect(parseHertz('sphere R1=10 F=1 G=1')).toBeNull();
		expect(parseHertz('sphere R1=10 R1=11 F=1')).toBeNull();
		expect(parseHertz('ball R1=10 F=1')).toBeNull();
		expect(parseHertz('sphere cylinder R1=10 F=1')).toBeNull();
		expect(parseHertz('sphere R1=10 R2=inf F=1')).toBeNull();
		expect(parseHertz('sphere R1=10 R2=0.0001 F=1')).toBeNull();
		expect(parseHertz(`sphere R1=10 F=1 ${' '.repeat(ARGS_MAX_LENGTH)}`)).toBeNull();
	});

	test('等価のヤング率は両方の ν を使う', () => {
		expect(rel(effectiveModulus({ E1: 200, nu1: 0.3, E2: 70, nu2: 0.33 }), 1000 / (0.91 / 200 + (1 - 0.33 ** 2) / 70))).toBeLessThan(1e-12);
	});
});

describe('ストライベック曲線', () => {
	const s = parseStribeck('mub=0.12 mumin=0.005 hersey=1e-6')!;

	test('境界では μb、最小の点でほぼ μmin、流体の域では H に比例して上がる', () => {
		expect(stribeckMu(s, 1e-13)).toBeCloseTo(0.12, 6);
		expect(rel(stribeckMu(s, 1e-7), 0.005)).toBeLessThan(0.01);
		expect(rel(stribeckMu(s, 1e-5) - 0.005, 0.005 * 99)).toBeLessThan(1e-3);
		expect(stribeckRegime(s, 1e-11)).toBe('boundary');
		expect(stribeckRegime(s, 1e-8)).toBe('mixed');
		expect(stribeckRegime(s, 1e-6)).toBe('hydrodynamic');
	});

	test('η・N・P から H = η[Pa·s]·N[rps]/P[Pa]', () => {
		const t = parseStribeck('eta=30 n=1800 P=1')!;
		expect(rel(t.hersey!, 0.03 * 30 / 1e6)).toBeLessThan(1e-12);
		expect(t.mub).toBe(0.12);
		expect(t.hmin).toBe(1e-7);
	});

	test('横軸は今の点を含むよう広げる（最小の点から 8 桁下・4 桁上まで）', () => {
		expect(stribeckRange(s)).toEqual([-11, -5]);
		const far = stribeckRange(parseStribeck('hersey=1e-14')!);
		expect(far[0]).toBe(-15);
		expect(far[1]).toBeCloseTo(-7 + Math.log10(0.12 / 0.005), 12);
		expect(stribeckRange(parseStribeck('hersey=1e-3')!)).toEqual([-11, -3]);
	});

	test('今の点が無ければ、図の右端の μ は μb を超えない（0.5〜2 桁上）', () => {
		for (const src of ['', 'mub=0.12 mumin=0.005', 'mub=0.3 mumin=0.001', 'mub=0.02 mumin=0.015']) {
			const t = parseStribeck(src)!;
			const [lo, hi] = stribeckRange(t);
			expect(lo).toBe(Math.log10(t.hmin) - 4);
			expect(hi - Math.log10(t.hmin)).toBeGreaterThanOrEqual(0.5);
			expect(hi - Math.log10(t.hmin)).toBeLessThanOrEqual(2);
			if (t.mub / t.mumin >= 10 ** 0.5) expect(stribeckMu(t, 10 ** hi)).toBeLessThanOrEqual(t.mub * (1 + 1e-6));
		}
	});

	test('今の点は最小の点の 8 桁下〜4 桁上だけ読み、図の外に出さない', () => {
		const lo = parseStribeck('hmin=1e-6 hersey=1e-14')!;
		const hi = parseStribeck('hmin=1e-6 hersey=1e-2')!;
		expect(stribeckRange(lo)[0]).toBe(-14);
		expect(stribeckRange(hi)[1]).toBe(-2);
		expect(parseStribeck('hmin=1e-2 hersey=1e-14')).toBeNull();
		expect(parseStribeck('hmin=1e-12 hersey=1')).toBeNull();
		expect(parseStribeck('hmin=1e-6 hersey=1.1e-2')).toBeNull();
		expect(parseStribeck('hersey=1')).toBeNull();
	});

	test('書けない組・範囲の外は読まない', () => {
		expect(parseStribeck('mub=0.01 mumin=0.01')).toBeNull();
		expect(parseStribeck('hersey=1e-6 eta=30 n=1800 P=1')).toBeNull();
		expect(parseStribeck('eta=30 n=1800')).toBeNull();
		expect(parseStribeck(`hersey=${STRIBECK_RANGES.hersey[1] * 2}`)).toBeNull();
		expect(parseStribeck('mub=0.12 mub=0.1')).toBeNull();
		expect(parseStribeck('S=1e-6')).toBeNull();
		expect(parseStribeck('dry')).toBeNull();
		// η·N/P が範囲を超える組
		expect(parseStribeck('eta=1e5 n=1e6 P=1e-6')).toBeNull();
		expect(parseStribeck('')).not.toBeNull();
	});
});

describe('すべり軸受（短軸受の近似）', () => {
	const b = parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 eta=20')!;
	const r = solveJbearing(b);

	test('荷重の式は、負の圧力を 0 にした圧力を積分した値と合う（大きさと偏心角）', () => {
		const R = b.D / 2000; const L = b.L / 1000;
		let fx = 0; let fy = 0;
		const N = 1200; const M = 120;
		for (let i = 0; i < N; i++) {
			const th = Math.PI * (i + 0.5) / N;
			for (let j = 0; j < M; j++) {
				const z = -L / 2 + L * (j + 0.5) / M;
				const p = jbearingPressure(b, r.eps, th, z) * 1e6 * R * (Math.PI / N) * (L / M);
				fx += p * Math.cos(th); fy += p * Math.sin(th);
			}
		}
		expect(rel(Math.hypot(fx, fy), 2000)).toBeLessThan(1e-3);
		expect(Math.atan2(fy, -fx) * 180 / Math.PI).toBeCloseTo(r.phi, 1);
	});

	test('偏心率・最小の油膜・ゾンマーフェルト数・摩擦', () => {
		expect(r.outside).toBe(false);
		expect(r.eps).toBeGreaterThan(0.4);
		expect(r.eps).toBeLessThan(0.43);
		expect(rel(r.hmin, 0.025 * (1 - r.eps))).toBeLessThan(1e-12);
		expect(rel(r.pBar, 2000 / (25 * 50))).toBeLessThan(1e-12);
		// S = (η N / P)(R/c)² = 0.02·50/1.6e6·1000² = 0.625
		expect(rel(r.S, 0.625)).toBeLessThan(1e-12);
		const U = 2 * Math.PI * 50 * 0.025;
		const F = 2 * Math.PI * 0.02 * U * 0.025 * 0.025 / (0.025e-3 * Math.sqrt(1 - r.eps ** 2));
		expect(rel(r.mu, F / 2000)).toBeLessThan(1e-12);
		expect(rel(r.power, F * U)).toBeLessThan(1e-12);
	});

	test('最大の圧力は周と幅の分布の一番高い点', () => {
		const p = jbearingProfiles(b, r, 720);
		const top = Math.max(...p.around.map(x => x[1]));
		expect(rel(r.pMax, top)).toBeLessThan(1e-4);
		expect(r.pMax).toBeGreaterThanOrEqual(top);
		// 負の圧力は 0（180〜360°）
		expect(p.around.filter(x => x[0] > 180).every(x => x[1] === 0)).toBe(true);
		// 幅の向きは両端で 0
		expect(p.across[0][1]).toBeCloseTo(0, 12);
		expect(p.across[p.across.length - 1][1]).toBeCloseTo(0, 12);
	});

	test('無次元の荷重は ε で増える', () => {
		let prev = 0;
		for (let e = 0.01; e < 0.99; e += 0.01) {
			const v = shortBearingLoad(e);
			expect(v).toBeGreaterThan(prev);
			prev = v;
		}
	});

	test('ε が 0.95 を超えたら数値を出さない', () => {
		const heavy = solveJbearing(b, 2e6);
		expect(heavy.eps).toBeGreaterThan(JBEARING_MAX_EPS);
		expect(heavy.outside).toBe(true);
		expect(Number.isNaN(heavy.hmin)).toBe(true);
	});

	test('L/D が 0.5 を超えたら印、1 を超えたら読まない', () => {
		expect(solveJbearing(parseJbearing('D=50 L=40 c=0.025 W=2000 n=3000 eta=20')!).wide).toBe(true);
		expect(r.wide).toBe(false);
		expect(parseJbearing('D=50 L=50 c=0.025 W=2000 n=3000 eta=20')).not.toBeNull();
		expect(parseJbearing('D=50 L=51 c=0.025 W=2000 n=3000 eta=20')).toBeNull();
	});

	test('vg は ISO の粘度グレードの表の値だけ。密度のデフォルトは 870', () => {
		expect(Object.keys(ISO_VG).length).toBe(18);
		const v = parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 vg=32')!;
		expect(rel(v.eta, 32e-6 * 870)).toBeLessThan(1e-12);
		expect(v.vg).toBe(32);
		expect(rel(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 vg=2 rho=900')!.eta, 2.2e-6 * 900)).toBeLessThan(1e-12);
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 vg=33')).toBeNull();
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 vg=2200')).toBeNull();
	});

	test('書けない組・範囲の外は読まない', () => {
		// 粘度は eta か vg のどちらか 1 つ
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000')).toBeNull();
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 eta=20 vg=32')).toBeNull();
		// rho は vg のときだけ
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 eta=20 rho=900')).toBeNull();
		// すき間が半径の 5% を超える
		expect(parseJbearing('D=50 L=25 c=1.3 W=2000 n=3000 eta=20')).toBeNull();
		expect(parseJbearing(`D=50 L=25 c=0.025 W=2000 n=${JBEARING_RANGES.n[0] / 2} eta=20`)).toBeNull();
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 eta=20 eta=30')).toBeNull();
		expect(parseJbearing('D=50 L=25 c=0.025 W=2000 n=3000 mu=20')).toBeNull();
		expect(parseJbearing('short D=50 L=25 c=0.025 W=2000 n=3000 eta=20')).toBeNull();
	});
});

describe('工房の見本と上限', () => {
	test('見本はそれぞれの読み取りで読め、上限の表に入っている', () => {
		const parsers: Record<string, (s: string) => unknown> = { hertz: parseHertz, stribeck: parseStribeck, jbearing: parseJbearing };
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name)!;
			expect(e.field).toBe('tribology');
			expect(parse(exampleBody(e)!)).not.toBeNull();
		}
		// 上限の表は mfm-js に頼る（このファイルでは読み込まずに、原文から値を見る）
		const src = readFileSync(resolve(import.meta.dirname, '../../../frontend-shared/js/mfm-extra.ts'), 'utf-8');
		const limit = (name: string) => Number(new RegExp(`\\n\\t${name}: (\\d+),`).exec(src)?.[1]);
		expect(limit('hertz')).toBe(8);
		expect(limit('stribeck')).toBe(6);
		expect(limit('jbearing')).toBe(4);
	});
});

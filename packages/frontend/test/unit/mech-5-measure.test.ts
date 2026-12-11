/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM（mech.5 の計測・信号処理）$[fft] / $[uncertainty] / $[bridge] と、式の構文解析の試験

import { describe, expect, test } from 'vitest';
import { ExprError, compileExpr, parseExpr, restoreAsterisks } from '@/utility/mech-expr.js';
import { computeFft, fftInPlace, parseFft } from '@/utility/fft.js';
import { combineUncertainty, parseUncertainty } from '@/utility/uncertainty.js';
import { bridgeLinear, bridgeOutput, nonlinearity, parseBridge } from '@/utility/strain-bridge.js';

const ev = (s: string, env: Record<string, number> = {}) => compileExpr(parseExpr(s, Object.keys(env)))(env);

describe('式の構文解析', () => {
	test('四則・べき・関数・定数', () => {
		expect(ev('1 + 2 * 3')).toBe(7);
		expect(ev('2^3^2')).toBe(512);
		expect(ev('-2^2')).toBe(-4);
		expect(ev('2^-1')).toBe(0.5);
		expect(ev('2pi')).toBeCloseTo(2 * Math.PI, 12);
		expect(ev('sin(pi/2) + max(1, 3, 2)')).toBeCloseTo(4, 12);
		expect(ev('a*b/c', { a: 6, b: 2, c: 4 })).toBe(3);
		expect(ev('t**2', { t: 3 })).toBe(9);
		expect(ev('3 × 2 − 1')).toBe(5);
	});
	test('読めない・知らない名前・長すぎ', () => {
		for (const s of ['', '1 +', '(1', 'foo(1)', 'x', 'sin()', 'max(1)', '1 $ 2', 'constructor', '__proto__']) {
			expect(() => parseExpr(s, ['t'])).toThrow(ExprError);
		}
		expect(() => parseExpr('1+'.repeat(200) + '1', [])).toThrow(ExprError);
		expect(() => parseExpr('('.repeat(60) + '1' + ')'.repeat(60), [])).toThrow(ExprError);
	});
	test('MFM の斜体を戻す', () => {
		expect(restoreAsterisks('sin(t)<i>pi</i>2')).toBe('sin(t)*pi*2');
	});
});

describe('$[fft]', () => {
	test('FFT（定義どおりの DFT と比べる）', () => {
		const n = 16;
		const x = Array.from({ length: n }, (_, i) => Math.sin(i) + 0.3 * i);
		const re = Float64Array.from(x);
		const im = new Float64Array(n);
		fftInPlace(re, im);
		for (let k = 0; k < n; k++) {
			let sr = 0;
			let si = 0;
			for (let j = 0; j < n; j++) {
				sr += x[j] * Math.cos(-2 * Math.PI * k * j / n);
				si += x[j] * Math.sin(-2 * Math.PI * k * j / n);
			}
			expect(re[k]).toBeCloseTo(sr, 9);
			expect(im[k]).toBeCloseTo(si, 9);
		}
	});
	test('ビンの真ん中の正弦波は振幅がそのまま出る（窓によらない）', () => {
		for (const win of ['rect', 'hann', 'hamming', 'blackman', 'flattop']) {
			const r = computeFft(parseFft(`2*sin(2*pi*64*t)+0.5*sin(2*pi*200*t) fs=1024 n=1024 win=${win}`)!);
			expect(r.peaks[0].f).toBeCloseTo(64, 9);
			expect(r.peaks[0].amp).toBeCloseTo(2, 6);
			expect(r.peaks[1].f).toBeCloseTo(200, 9);
			expect(r.peaks[1].amp).toBeCloseTo(0.5, 6);
		}
	});
	test('数を並べる書き方と、読めないもの', () => {
		const p = parseFft('data=0,1,0,-1,0,1,0,-1 fs=8 win=rect')!;
		expect(p.n).toBe(16);
		const r = computeFft(p);
		expect(r.df).toBeCloseTo(0.5, 12);
		// 足した 0 は信号の図に出さない
		expect(r.signal.length).toBe(8);
		for (const s of ['', 'fs=1000', 'sin(t) n=1000', 'sin(t) n=8192', 'sin(t) fs=0', 'sin(t) win=foo', 'data=1', `data=${Array(5000).fill(1).join(',')}`]) {
			expect(parseFft(s)).toBeNull();
		}
		expect(() => computeFft(parseFft('foo(t)')!)).toThrow(ExprError);
		expect(() => computeFft(parseFft('1/(t-t)')!)).toThrow(ExprError);
	});
});

describe('$[fft] の data= で 0 を足すとき', () => {
	// x[i] = sin(πi/2)（1 周期 4 点）。周波数 fs/4 の振幅 1 の正弦。窓は値の長さで作るので、0 を足しても振幅は 1 のまま
	// 手で: rect・4 点で X = -2j、Σw = 4 → 2·2/4 = 1。hann・4 点の窓は [0, 0.5, 1, 0.5]、X = -j、Σw = 2 → 2·1/2 = 1
	for (const win of ['rect', 'hann'] as const) {
		for (const data of ['0,1,0,-1', '0,1,0,-1,0,1,0,-1']) {
			test(`${win} の ${data}`, () => {
				const r = computeFft(parseFft(`data=${data} fs=1000 win=${win}`)!);
				const k = Math.round(250 / r.df);
				expect(r.spectrum[k][0]).toBeCloseTo(250, 9);
				expect(r.spectrum[k][1]).toBeCloseTo(1, 9);
				expect(r.mean).toBeCloseTo(0, 12);
			});
		}
	}
});

describe('$[uncertainty]', () => {
	test('割り算は相対の不確かさの二乗和', () => {
		const r = combineUncertainty(parseUncertainty('R=V/I V=12.0±0.05 I=2.00±0.01')!);
		expect(r.value).toBeCloseTo(6, 12);
		expect(r.relative!).toBeCloseTo(Math.hypot(0.05 / 12, 0.01 / 2), 8);
		expect(r.expanded).toBeCloseTo(2 * r.uc, 12);
		expect(r.contributions.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1, 12);
	});
	test('足し算・k・+- の書き方', () => {
		const r = combineUncertainty(parseUncertainty('L=a+b a=10+-0.3 b=5±0.4 k=3')!);
		expect(r.uc).toBeCloseTo(0.5, 8);
		expect(r.expanded).toBeCloseTo(1.5, 8);
	});
	test('読めないもの', () => {
		for (const s of ['', 'R=V/I', 'V=1±0.1', 'R=V/I V=1±-0.1', 'R=V/I V=1±0.1 V=2±0.1', 'R=V Q=W V=1±0.1', 'R=V V=1±0.1 k=0']) {
			expect(parseUncertainty(s)).toBeNull();
		}
		expect(() => combineUncertainty(parseUncertainty('R=V/X V=1±0.1')!)).toThrow(ExprError);
	});
});

describe('$[bridge]', () => {
	test('1 ゲージ法の厳密な式 e/E = Kε/(4 + 2Kε)', () => {
		const x = 2 * 1000e-6;
		expect(bridgeOutput('quarter', 5, 2, 1000)).toBeCloseTo(5 * x / (4 + 2 * x) * 1000, 10);
		expect(bridgeLinear('quarter', 5, 2, 1000)).toBeCloseTo(5 * x / 4 * 1000, 10);
		expect(nonlinearity(parseBridge('quarter V=5 K=2 e=1000')!)).toBeCloseTo(x / 2 * 100, 6);
	});
	test('2 ゲージ・4 ゲージの曲げは線形', () => {
		expect(bridgeOutput('half', 2, 2.1, 500)).toBeCloseTo(bridgeLinear('half', 2, 2.1, 500), 12);
		expect(bridgeOutput('full', 2, 2.1, 500)).toBeCloseTo(2 * 2.1 * 500e-6 * 1000, 12);
	});
	test('読めないもの', () => {
		for (const s of ['eighth', 'V=0', 'K=-1', 'e=1e6', 'quarter half', 'V=NaN', 'half K=1000 e=100000', 'K=10 e=60000']) expect(parseBridge(s)).toBeNull();
		expect(parseBridge('')).toEqual({ kind: 'quarter', voltage: 2, gf: 2, strain: 1000 });
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した熱の MFM（mech.6: cycle・heat・fin・hx）の試験。教科書の式と比べる

import { describe, expect, test } from 'vitest';
import { parseCycle, solveCycle } from '@/utility/thermo-cycle.js';
import type { CycleResult } from '@/utility/thermo-cycle.js';
import { HEAT_MAX_CELLS, effectiveness, parseFin, parseHeat, parseHx, solveFin, solveHx, steadyHeat, stepHeat } from '@/utility/heat-transfer.js';

function cycle(src: string): CycleResult {
	const c = parseCycle(src);
	expect(c).not.toBeNull();
	const r = solveCycle(c!);
	if (typeof r === 'string') throw new Error(r);
	return r;
}

describe('熱機関のサイクル', () => {
	test('オットーの効率は 1 − 1/r^(k−1)', () => {
		const r = cycle('otto r=8');
		expect(r.eta).toBeCloseTo(1 - 8 ** -0.4, 6);
		expect(r.eta).toBeCloseTo(r.etaFormula, 9);
		// 1 サイクルで、正味の仕事 = 受け取る熱 − 捨てる熱
		expect(r.wNet).toBeCloseTo(r.qIn - r.qOut, 6);
	});

	test('ディーゼル・サバテ・ブレイトン・カルノーも式と合う', () => {
		const d = cycle('diesel r=18 rc=2');
		expect(d.eta).toBeCloseTo(1 - (2 ** 1.4 - 1) / (1.4 * (2 - 1)) / 18 ** 0.4, 6);
		const s = cycle('sabathe r=16 rc=1.5 rp=1.5');
		expect(s.eta).toBeCloseTo(s.etaFormula, 6);
		const b = cycle('brayton rp=10');
		expect(b.eta).toBeCloseTo(1 - 10 ** (-0.4 / 1.4), 6);
		const c = cycle('carnot TH=800 TL=300');
		expect(c.eta).toBeCloseTo(1 - 300 / 800, 9);
	});

	test('成り立たない組み合わせは理由を返す', () => {
		expect(solveCycle(parseCycle('diesel r=10 rc=12')!)).toBe('rc');
		expect(solveCycle(parseCycle('carnot TH=200 TL=300')!)).toBe('TH');
	});

	test('読めない書き方は null', () => {
		expect(parseCycle('stirling')).toBeNull();
		expect(parseCycle('otto r=0')).toBeNull();
		expect(parseCycle('otto foo=1')).toBeNull();
		expect(parseCycle('otto constructor=1')).toBeNull();
		expect(parseCycle('constructor')).toBeNull();
		expect(parseCycle('otto r=' + '9'.repeat(500))).toBeNull();
	});
});

describe('1 次元の熱伝導', () => {
	test('両端の温度を決めた棒の定常は直線', () => {
		const p = parseHeat('L=100 left=100 right=20 n=40');
		expect(p).not.toBeNull();
		const T = steadyHeat(p!)!;
		T.forEach((v, i) => expect(v).toBeCloseTo(100 - 80 * i / 40, 6));
	});

	test('両端が断熱なら定常は決まらず、非定常でも平均の温度は変わらない', () => {
		const p = parseHeat('L=100 left=ins right=ins T0=50')!;
		expect(steadyHeat(p)).toBeNull();
		const T0 = Array.from({ length: p.n + 1 }, (_, i) => (i < p.n / 2 ? 100 : 0));
		const T1 = stepHeat(p, T0, 10);
		const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
		expect(mean(T1)).toBeCloseTo(mean(T0), 1);
	});

	test('区切りの数に上限がある', () => {
		expect(parseHeat(`n=${HEAT_MAX_CELLS + 1}`)).toBeNull();
		expect(parseHeat('left=temp:100')).toBeNull();
		expect(parseHeat('mat=constructor')).toBeNull();
	});
});

describe('フィンと熱交換器', () => {
	test('先端が断熱のフィンの効率は tanh(mL)/mL', () => {
		const f = parseFin('L=50 d=5 h=25 k=200 Tb=100 Tinf=20')!;
		const r = solveFin(f);
		expect(r.eta).toBeCloseTo(Math.tanh(r.mL) / r.mL, 9);
		expect(r.temp(0)).toBeCloseTo(100, 9);
		expect(r.temp(50)).toBeLessThan(100);
		expect(parseFin('d=5 t=2')).toBeNull();
	});

	test('ε-NTU: Cr = 0 なら 1 − e^−NTU、向流で Cr = 1 なら NTU/(1 + NTU)', () => {
		expect(effectiveness(1.5, 0, 'counter')).toBeCloseTo(1 - Math.exp(-1.5), 9);
		expect(effectiveness(1.5, 0, 'parallel')).toBeCloseTo(1 - Math.exp(-1.5), 9);
		expect(effectiveness(2, 1, 'counter')).toBeCloseTo(2 / 3, 9);
	});

	test('熱交換器で、高温側が渡す熱と低温側が受け取る熱は等しい', () => {
		const x = parseHx('Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter')!;
		const r = solveHx(x);
		expect(r.ntu).toBeCloseTo(0.75, 9);
		expect(x.Ch * (x.Th - r.ThOut)).toBeCloseTo(r.q, 6);
		expect(x.Cc * (r.TcOut - x.Tc)).toBeCloseTo(r.q, 6);
		expect(parseHx('Th=20 Tc=150')).toBeNull();
	});
});

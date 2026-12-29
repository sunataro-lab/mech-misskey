/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 伝達関数の根のまとめ方・安定性の判定・余裕・離散化の試験（Mech-Misskey で追加）。期待値は、式に書いた根と手計算から取る

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import type { Poly, RootGroup } from '@/utility/control.js';
import MkMfmBode from '@/components/MkMfmBode.vue';
import MkMfmPid from '@/components/MkMfmPid.vue';
import MkMfmStep from '@/components/MkMfmStep.vue';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { parseC2d, solveC2d } from '@/utility/c2d.js';
import { autoFrequencyRange, autoTimeSpan, bode, closedLoopPid, closedLoopPoles, evalPolyComplex, groupPolyRoots, mulPoly, normalizeTf, parseTransferFunction, stabilityOf, stepResponse } from '@/utility/control.js';
import { nyquist, poleZero } from '@/utility/control-complex.js';

/** 種を固定した乱数（mulberry32） */
function seeded(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6D2B79F5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const fromReal = (roots: number[]): Poly => roots.reduce<Poly>((p, r) => mulPoly(p, [-r, 1]), [1]);
const polesOf = (src: string) => poleZero(parseTransferFunction(src));

/** 群を、実部・虚部・数の並びで比べる（桁は相対） */
function expectGroups(groups: RootGroup[], expected: [number, number, number][], tol = 1e-6, name = '') {
	const shown = `${name} ${JSON.stringify(groups.map(g => [g.re, g.im, g.count]))}`;
	expect(groups.map(g => g.count), shown).toEqual(expected.map(e => e[2]));
	expected.forEach(([re, im], i) => {
		expect(Math.hypot(groups[i].re - re, groups[i].im - im), shown).toBeLessThanOrEqual(tol * Math.hypot(re, im));
		// 実数の根と虚軸の上の根は、0 ちょうどにそろう
		if (im === 0) expect(groups[i].im, shown).toBe(0);
		if (re === 0) expect(groups[i].re, shown).toBe(0);
	});
}

describe('根の群: 重根', () => {
	test.each<[string, [number, number, number][]]>([
		['1/(s+2)^3', [[-2, 0, 3]]],
		['1/(s+2)^4', [[-2, 0, 4]]],
		['1/(s+1)^5', [[-1, 0, 5]]],
		['1/(s+1)^6', [[-1, 0, 6]]],
		['1/(s+1)^8', [[-1, 0, 8]]],
		['1/(s+3)^10', [[-3, 0, 10]]],
		['1/(s+100)^6', [[-100, 0, 6]]],
		['1/((s+0.8732)^3(s+19.9))', [[-0.8732, 0, 3], [-19.9, 0, 1]]],
		['1/((s+3.588)^3(s+121))', [[-3.588, 0, 3], [-121, 0, 1]]],
		['1/(s^2+1)^2', [[0, 1, 4]]],
		['1/(s^2+1)^3', [[0, 1, 6]]],
		['1/(s^2+2s+10)^2', [[-1, 3, 4]]],
		['1/(s^2+2s+10)^3', [[-1, 3, 6]]],
		// ζ = 0.94。実軸に近い複素の 3 重
		['1/(s^2+1.88s+1)^3', [[-0.94, Math.sqrt(1 - 0.94 ** 2), 6]]],
		['1/((s+2)^3(s+50))', [[-2, 0, 3], [-50, 0, 1]]],
		['1/((s+2)^4(s+5000))', [[-2, 0, 4], [-5000, 0, 1]]],
		['1/((s+0.01)^3(s+1000))', [[-0.01, 0, 3], [-1000, 0, 1]]],
		['1/((s+1000)^4(s^2+0.02s+1))', [[-0.01, Math.sqrt(1 - 1e-4), 2], [-1000, 0, 4]]],
		['1/(s^3(s+1)^3)', [[0, 0, 3], [-1, 0, 3]]],
		['1/((s^2+1)^2(s+1)^3)', [[0, 1, 4], [-1, 0, 3]]],
	])('%s', (src, expected) => {
		expectGroups(polesOf(src).poleGroups, expected);
	});

	test('−3.588 と −121.15 の 3 重根が、虚部 6e-6 の組に割れない', () => {
		expectGroups(groupPolyRoots(fromReal([...Array<number>(3).fill(-3.5875872489617135), -121.1506424005475])), [[-3.5875872489617135, 0, 3], [-121.1506424005475, 0, 1]]);
	});

	test('乱数の実数の重根（3〜6 重）とほかの根 0〜3 個', () => {
		const rand = seeded(20261229);
		for (let i = 0; i < 1500; i++) {
			const m = 3 + Math.floor(rand() * 4);
			const base = -(10 ** (rand() * 4 - 2));
			const others: number[] = [];
			const extra = Math.floor(rand() * Math.min(4, 10 - m + 1));
			while (others.length < extra) {
				const v = -(10 ** (rand() * 6 - 3));
				if ([base, ...others].every(z => Math.abs(v / z - 1) >= 0.3)) others.push(v);
			}
			const expected = [[base, 0, m] as [number, number, number], ...others.map((v): [number, number, number] => [v, 0, 1])].sort((a, b) => b[0] - a[0]);
			expectGroups(groupPolyRoots(fromReal([...Array<number>(m).fill(base), ...others])), expected, 1e-6, `${m} 重 ${base}, ${others}`);
		}
	});

	test('乱数の実数の重根が 2 つ', () => {
		const rand = seeded(12345);
		for (let i = 0; i < 1000; i++) {
			const a = -(10 ** (rand() * 2 - 1));
			const b = a * (3 + rand() * 20);
			const m = 3 + Math.floor(rand() * 2);
			const n = 2 + Math.floor(rand() * 3);
			expectGroups(groupPolyRoots(fromReal([...Array<number>(m).fill(a), ...Array<number>(n).fill(b)])), [[a, 0, m], [b, 0, n]], 1e-6, `${a} の ${m} 重と ${b} の ${n} 重`);
		}
	});

	test('乱数の複素の 2・3 重', () => {
		const rand = seeded(7);
		for (let i = 0; i < 1000; i++) {
			const m = 2 + Math.floor(rand() * 2);
			const wn = 10 ** (rand() * 3 - 1.5);
			const zeta = 0.05 + rand() * 0.94;
			let p: Poly = [1];
			for (let k = 0; k < m; k++) p = mulPoly(p, [wn * wn, 2 * zeta * wn, 1]);
			expectGroups(groupPolyRoots(p), [[-zeta * wn, wn * Math.sqrt(1 - zeta * zeta), 2 * m]], 1e-5, `wn=${wn} ζ=${zeta}`);
		}
	});
});

describe('根の群: 近いだけの別々の根', () => {
	test.each<[string, number[]]>([
		['5 個が 0.4% 以内', [1, 1.001, 1.002, 1.003, 1.004]],
		['4 個が 0.1% 以内', [1, 1.0003, 1.0006, 1.001]],
		['6 個が 2% 以内', [1, 1.004, 1.008, 1.012, 1.016, 1.02]],
		['2 個が 5% 以内と、離れた根', [1, 1.05, 100]],
		['桁違い', [0.005, 0.01, 10000]],
	])('%s', (_, roots) => {
		const r = polesOf(`1/(${roots.map(v => `(s+${v})`).join('')})`);
		// 倍精度で求まる精度は、5 個が 0.1% おきなら 1e-4、6 個が 0.4% おきなら 3e-4 ほど
		expectGroups(r.poleGroups, roots.map(v => [-v, 0, 1]), 5e-4);
		expect(r.stability).toBe('stable');
	});
});

describe('近い実数の根が集まっても、虚軸の上に移らない', () => {
	/** 全部が左の実数の根なら安定で、どの群も左にあり、いちばん右の根から離れない */
	function expectLeft(p: Poly, roots: number[], name: string) {
		const groups = groupPolyRoots(p);
		const shown = `${name} ${JSON.stringify(groups)}`;
		expect(stabilityOf(groups), shown).toBe('stable');
		expect(groups.map(g => g.side), shown).toEqual(groups.map(() => 'left'));
		expect(groups.reduce((n, g) => n + g.count, 0), shown).toBe(roots.length);
		const slowest = Math.max(...roots);
		expect(Math.abs(groups[0].re / slowest - 1), shown).toBeLessThan(0.15);
	}

	test.each<[string]>([
		['1/((s+1)^3*(s+1.2)^4)'],
		['1/((s+3)^3*(s+3.12)^3)'],
		['1/((s+5)^5*(s+6)^3)'],
		['1/((s+5)(s+5.1)(s+5.2)(s+5.3)(s+5.4)(s+5.5)(s+5.6)(s+5.7)(s+5.8))'],
		['1/((s+0.544)^3*(s+0.5)^4*(s+2))'],
	])('%s', (src) => {
		const roots = [...src.matchAll(/\(s\+([0-9.]+)\)(?:\^([0-9]))?/g)].flatMap(m => Array<number>(Number(m[2] ?? 1)).fill(-Number(m[1])));
		const tf = parseTransferFunction(src);
		expectLeft(tf.den, roots, src);
		expect(poleZero(tf).stability).toBe('stable');
		expect(stepResponse(tf, 1).stability).toBe('stable');
		expect(nyquist(tf, [-2, 2]).openAxis).toBe(0);
	});

	test('乱数の、比 1.02〜1.4 の 2 つの重根', () => {
		const rand = seeded(2026);
		for (const [m, n] of [[2, 2], [2, 3], [3, 3], [3, 4], [4, 3], [4, 4], [5, 3], [5, 5]]) {
			for (let i = 0; i < 150; i++) {
				const a = -(10 ** (rand() * 3 - 1.5));
				const b = a * (1.02 + 0.38 * rand());
				const roots = [...Array<number>(m).fill(a), ...Array<number>(n).fill(b)];
				expectLeft(fromReal(roots), roots, `${a} の ${m} 重と ${b} の ${n} 重`);
			}
		}
	});

	test('乱数の、近い別々の 5〜10 個', () => {
		const rand = seeded(2027);
		for (let n = 5; n <= 10; n++) {
			for (const width of [0.02, 0.05, 0.1, 0.2, 0.5]) {
				for (let i = 0; i < 40; i++) {
					const a = -(10 ** (rand() * 3 - 1.5));
					const roots = Array.from({ length: n }, () => a * (1 + width * rand()));
					expectLeft(fromReal(roots), roots, `${roots}`);
				}
			}
		}
	});

	test('乱数の、固有角周波数が 2% 以内に並ぶ弱い減衰（ζ = 0.001）の共振 5 段', () => {
		const rand = seeded(15);
		for (let i = 0; i < 400; i++) {
			let p: Poly = [1];
			for (let k = 0; k < 5; k++) {
				const wn = 1 + 0.02 * rand();
				p = mulPoly(p, [wn * wn, 0.002 * wn, 1]);
			}
			expect(stabilityOf(groupPolyRoots(p)), JSON.stringify(p)).toBe('stable');
		}
	});

	test('近い 2 群の重根のゲイン余裕', () => {
		// 位相 −3·atan ω − 4·atan(ω/1.2) が −180° になる ω を二分法で求め、|G| = (1 + ω²)^(−3/2)·(1.44 + ω²)^(−2) から出す
		let lo = 0.1;
		let hi = 1;
		for (let i = 0; i < 100; i++) {
			const mid = (lo + hi) / 2;
			if (3 * Math.atan(mid) + 4 * Math.atan(mid / 1.2) < Math.PI) lo = mid;
			else hi = mid;
		}
		const tf = parseTransferFunction('1/((s+1)^3*(s+1.2)^4)');
		const { gainMargin, phaseMargin, points } = bode(tf, autoFrequencyRange(tf));
		// 根の誤差（2e-4 ほど）の分だけ緩める
		expect(gainMargin!.w).toBeCloseTo(lo, 3);
		expect(gainMargin!.w).toBeCloseTo(0.533, 3);
		expect(gainMargin!.db).toBeCloseTo(30 * Math.log10(1 + lo * lo) + 40 * Math.log10(1.44 + lo * lo), 2);
		expect(gainMargin!.db).toBeCloseTo(12.72, 2);
		expect(phaseMargin).toBeNull();
		// 位相は 0° の近くから始まる（極が原点に移ると −90° ずつ下がる）
		expect(points[0].phaseDeg).toBeGreaterThan(-10);
	});
});

describe('実部や虚部が同じ別々の根を、1 つに寄せない', () => {
	test('(s+1)(s²+2s+10) は −1 と −1±3j', () => {
		expectGroups(polesOf('1/((s+1)(s^2+2s+10))').poleGroups, [[-1, 0, 1], [-1, 3, 2]]);
		// s³ + 3s² + 12s + 10 + K の安定限界は 3·12 = 10 + K なので K = 26
		const tf = parseTransferFunction('10/((s+1)(s^2+2s+10))');
		const { gainMargin } = bode(tf, autoFrequencyRange(tf));
		expect(gainMargin!.db).toBeCloseTo(20 * Math.log10(2.6), 6);
		expect(gainMargin!.w).toBeCloseTo(Math.sqrt(12), 6);
	});

	test('虚軸の上の組と、虚部が同じ左の組は、別々で安定限界', () => {
		for (const src of ['1/((s^2+1)(s^2+2s+2))', '1/((s^2+4)(s^2+2s+5))', '1/(s^4+40s^3+500s^2+2000s+22500)']) {
			expect(polesOf(src).poleGroups.map(g => [g.side, g.count]), src).toEqual([['axis', 2], ['left', 2]]);
			expect(polesOf(src).stability, src).toBe('marginal');
		}
		// 54/(s(s+4)(s+1)(s+5)) の閉ループは s⁴+10s³+29s²+20s+54 = (s²+2)(s²+10s+27)
		expect(stabilityOf(closedLoopPoles(parseTransferFunction('54/(s(s+4)(s+1)(s+5))')))).toBe('marginal');
	});

	test('乱数の、係数が整数の実数の根 0〜3 個と複素の組 1〜2 つ', () => {
		const random = seeded(29);
		const int = (n: number) => 1 + Math.floor(random() * n);
		for (let k = 0; k < 4000; k++) {
			const expected = new Map<string, [number, number, number]>();
			const add = (re: number, im: number, n: number) => {
				const e = expected.get(`${re},${im}`) ?? [re, im, 0] as [number, number, number];
				e[2] += n;
				expected.set(`${re},${im}`, e);
			};
			let p: Poly = [1];
			for (let i = Math.floor(random() * 4); i > 0; i--) {
				const a = int(5);
				p = mulPoly(p, [a, 1]);
				add(-a, 0, 1);
			}
			for (let i = int(2); i > 0; i--) {
				// 4 つに 1 つは虚軸の上
				const a = random() < 0.25 ? 0 : int(5);
				const b = int(5);
				p = mulPoly(p, [a * a + b * b, 2 * a, 1]);
				add(0 - a, b, 2);
			}
			// 実部の同じ根の順は、丸めの誤差で入れ替わる
			const order = (a: { re: number; im: number }, b: { re: number; im: number }) => Math.round(b.re) - Math.round(a.re) || a.im - b.im;
			const list = [...expected.values()].sort((a, b) => order({ re: a[0], im: a[1] }, { re: b[0], im: b[1] }));
			expectGroups(groupPolyRoots(p).sort(order), list, 1e-3, p.join());
		}
	});
});

describe('虚軸の上かどうか', () => {
	test.each<[string, string]>([
		['1/(s+1e-9)', 'stable'],
		['1/(s-1e-9)', 'unstable'],
		['1/((s+1e-8)(s+1e-9))', 'stable'],
		['1/((s+1e-9)(s+1))', 'stable'],
		['1/((s-1e-9)(s+1000))', 'unstable'],
		['1/(s^2+1e-9s+1e-12)', 'stable'],
		['1/(s^2-1e-8s+1)', 'unstable'],
		// ほんとうに虚軸の上にあるもの
		['1/s', 'marginal'],
		['1/(s(s+1)(s+2))', 'marginal'],
		['1/((s^2+3)(s+1)(s+20))', 'marginal'],
		['1/(s^2+1e-16)', 'marginal'],
		['1/s^2', 'unstable'],
		// 引き算の丸めの誤差（0.1·0.2 − 0.02 は 3.5e-18）で原点の極がずれない
		['1/((s+0.1)(s+0.2)-0.02)', 'marginal'],
		['1/(s+0.1+0.2-0.3)', 'marginal'],
	])('%s は %s', (src, stability) => {
		const tf = parseTransferFunction(src);
		expect(poleZero(tf).stability).toBe(stability);
		expect(stepResponse(tf, 1).stability).toBe(stability);
		expect(stepResponse(tf, 1).stable).toBe(stability === 'stable');
	});

	test('閉ループの分母の足し算で消えるはずの係数も、誤差とみなす', () => {
		// 1 + G の分子は s + (0.1 + 0.2) − 0.3 で、根は原点
		const tf = parseTransferFunction('(0-0.3)/(s+0.1+0.2)');
		expect(stabilityOf(closedLoopPoles(tf))).toBe('marginal');
	});

	test('乱数の弱い減衰の向きを取り違えない', () => {
		const rand = seeded(99);
		for (let i = 0; i < 1000; i++) {
			const w = 10 ** (rand() * 4 - 2);
			const zeta = (rand() < 0.5 ? -1 : 1) * 10 ** (-rand() * 6 - 4);
			let p: Poly = [w * w, 2 * zeta * w, 1];
			const extra = Math.floor(rand() * 3);
			for (let k = 0; k < extra; k++) p = mulPoly(p, [10 ** (rand() * 4 - 2), 1]);
			expect(stabilityOf(groupPolyRoots(p)), `wn=${w} ζ=${zeta}`).toBe(zeta > 0 ? 'stable' : 'unstable');
		}
	});

	test('乱数の、虚軸の上の重根と、近いほかの根', () => {
		const rand = seeded(6);
		for (let i = 0; i < 1000; i++) {
			const m = 1 + Math.floor(rand() * 3);
			const w = 10 ** (rand() * 4 - 2);
			let p: Poly = [1];
			for (let k = 0; k < m; k++) p = mulPoly(p, [w * w, 0, 1]);
			for (let k = Math.floor(rand() * (6 - m)); k > 0; k--) {
				const wn = w * (1.05 + 0.3 * rand());
				p = mulPoly(p, rand() < 0.5 ? [wn, 1] : [wn * wn, 2 * (0.05 + rand()) * wn, 1]);
			}
			expect(stabilityOf(groupPolyRoots(p)), `ω=${w} の ${m} 重 ${JSON.stringify(p)}`).toBe(m === 1 ? 'marginal' : 'unstable');
		}
	});

	test('乱数の安定限界のゲイン', () => {
		const rand = seeded(8);
		for (let i = 0; i < 1000; i++) {
			// (s + a)(s + b)(s + c) + K は、K = (a + b + c)(ab + bc + ca) − abc で虚軸の上に組を持つ
			const a = 10 ** (rand() * 2 - 1);
			const [b, c] = i % 2 === 0 ? [a * (1 + 0.05 * rand()), a * (1 + 0.05 * rand())] : [10 ** (rand() * 2 - 1), 10 ** (rand() * 2 - 1)];
			const tf = { num: [(a + b + c) * (a * b + b * c + c * a) - a * b * c], den: fromReal([-a, -b, -c]) };
			expect(stabilityOf(closedLoopPoles(tf)), `${a}, ${b}, ${c}`).toBe('marginal');
			expect(stabilityOf(closedLoopPoles({ ...tf, num: [tf.num[0] * 0.999] })), `${a}, ${b}, ${c}`).toBe('stable');
			expect(stabilityOf(closedLoopPoles({ ...tf, num: [tf.num[0] * 1.001] })), `${a}, ${b}, ${c}`).toBe('unstable');
		}
	});

	test('乱数の安定限界（虚軸の上の組とほかの根）', () => {
		const rand = seeded(5);
		for (let i = 0; i < 1000; i++) {
			let p: Poly = [10 ** (rand() * 8 - 4), 0, 1];
			const extra = Math.floor(rand() * 5);
			for (let k = 0; k < extra; k++) p = mulPoly(p, [10 ** (rand() * 4 - 2), 1]);
			expect(stabilityOf(groupPolyRoots(p)), JSON.stringify(p)).toBe('marginal');
		}
	});
});

const margins = (src: string) => {
	const tf = parseTransferFunction(src);
	return bode(tf, autoFrequencyRange(tf));
};

describe('余裕', () => {
	test('描く範囲の外のゲイン交差', () => {
		// |500/(jω + 1)| = 1 は ω = √(500² − 1)、位相は −atan ω
		const w = Math.sqrt(500 ** 2 - 1);
		const { phaseMargin, points } = margins('500/(s+1)');
		expect(points.at(-1)!.w).toBeLessThan(w);
		expect(phaseMargin!.w).toBeCloseTo(w, 6);
		expect(phaseMargin!.deg).toBeCloseTo(180 - Math.atan(w) * 180 / Math.PI, 8);
		const slow = margins('1/(s+0.001)').phaseMargin!;
		expect(slow.w).toBeCloseTo(Math.sqrt(1 - 1e-6), 9);
		expect(slow.deg).toBeCloseTo(180 - Math.atan(Math.sqrt(1 - 1e-6) / 0.001) * 180 / Math.PI, 8);
		// wmin・wmax で描く範囲を狭めても、余裕は同じ
		expect(bode(parseTransferFunction('1/(s(s+1)(s+2))'), [1, 2]).gainMargin!.db).toBeCloseTo(20 * Math.log10(6), 6);
	});

	test('弱い共振は、根から 0.01% も離れない所で 0 dB を切る', () => {
		// ω² = 10000 ± 1。遠い側で位相 −180°
		const { phaseMargin } = margins('1/(s^2+10000)');
		expect(phaseMargin!.w).toBeCloseTo(Math.sqrt(10001), 6);
		expect(phaseMargin!.deg).toBeCloseTo(0, 9);
	});

	test('重根のある偶関数は、ω = 0 のほかに余裕を作らない', () => {
		// G(0) = −27/9 = −3。位相はずっと −180°。|G| = 1 は ω² + 3 = √27
		const { gainMargin, phaseMargin } = margins('-27/(s^2-3)^2');
		expect(gainMargin!.w).toBe(0);
		expect(gainMargin!.db).toBeCloseTo(-20 * Math.log10(3), 9);
		expect(phaseMargin!.w).toBeCloseTo(Math.sqrt(Math.sqrt(27) - 3), 6);
		expect(phaseMargin!.deg).toBeCloseTo(0, 9);
	});

	test('G が正の実数なら、位相余裕は −180° でなく 180°', () => {
		const { phaseMargin } = margins('2/(s^2-1)^2');
		expect(phaseMargin!.w).toBeCloseTo(Math.sqrt(Math.SQRT2 - 1), 6);
		expect(phaseMargin!.deg).toBe(180);
	});

	test('G/(1+G) で残る、虚軸の上の同じ極と零点を交差と数えない', () => {
		const run = (g: string) => {
			const tf = parseTransferFunction(`(${g})/(1+${g})`);
			return bode(tf, autoFrequencyRange(tf));
		};
		// 1/(s²+10) は |10 − ω²| = 1 となる ω = 3 と √11。ω = 3 は (s²+9) の相殺の所で、残るのは √11
		const a = run('1/(s^2+9)');
		expect(a.phaseMargin!.w).toBeCloseTo(Math.sqrt(11), 6);
		expect(a.phaseMargin!.deg).toBeCloseTo(0, 6);
		const b = run('0.1/((s^2+9)(s+1))');
		expect(b.phaseMargin!.w).toBeCloseTo(3.003, 3);
		expect(b.phaseMargin!.deg).toBeCloseTo(-143.2, 1);
		// 1/(s³+10s²+100s+1001) は、虚部が 0 になる ω = 10 で値が 1/(1001 − 1000) = 1 と正なので、−180° を切らない
		expect(run('1/((s^2+100)(s+10))').gainMargin).toBeNull();
	});

	test('近い複素の重根で共役の数が片寄っても、位相は 0° から始まる', () => {
		const tf = parseTransferFunction('1/((s^2+8.39s+17.65)^3(s+8)(s+1))');
		const { points, gainMargin } = bode(tf, autoFrequencyRange(tf));
		const { w, phaseDeg } = points[0];
		const exact = -(3 * Math.atan2(8.39 * w, 17.65 - w * w) + Math.atan(w / 8) + Math.atan(w)) * 180 / Math.PI;
		expect(phaseDeg).toBeCloseTo(exact, 1);
		expect(gainMargin!.db).toBeCloseTo(100.86, 1);
	});

	test('ω → 0 や ω → ∞ で 0 dB に近づくだけなら、交差と数えない', () => {
		for (const src of ['1/(s+1)', '1/(s^2+1.4142135s+1)', '1/(s+1)^3', '(s+1)/(s+2)', '(1-s)/(s+1)', '100/(s+100)', '0/(s+1)', '3']) {
			expect([src, margins(src).phaseMargin]).toEqual([src, null]);
		}
	});

	test('安定限界のゲイン余裕は 0 dB', () => {
		const { gainMargin } = margins('6/(s(s+1)(s+2))');
		expect(gainMargin!.w).toBeCloseTo(Math.SQRT2, 6);
		expect(gainMargin!.db).toBeCloseTo(0, 12);
		expect(Math.abs(gainMargin!.db)).toBe(0);
	});

	test('右半面の零点の真横のすぐそばの位相交差を見落とさない', () => {
		const tf = normalizeTf({ num: [0.11460727889962216, -0.18821515419776763, 2.4054591406228476], den: [0, 28.863445511067283, 14.797061015108607, 1] });
		const w = bode(tf, autoFrequencyRange(tf)).gainMargin!.w;
		const [nr, ni] = evalPolyComplex(tf.num, [0, w]);
		const [dr, di] = evalPolyComplex(tf.den, [0, w]);
		// G(jω) が負の実数
		expect(nr * dr + ni * di).toBeLessThan(0);
		expect(Math.abs((ni * dr - nr * di) / (nr * dr + ni * di))).toBeLessThan(1e-9);
	});

	test('乱数の伝達関数で、値だけから探した 0 dB の交差と合う', () => {
		const rand = seeded(17);
		for (let n = 0; n < 150; n++) {
			let num: Poly = [10 ** (rand() * 6 - 3) * (rand() < 0.2 ? -1 : 1)];
			let den: Poly = [1];
			const root = () => (rand() < 0.2 ? -1 : 1) * 10 ** (rand() * 3 - 1.5);
			const poles = 1 + Math.floor(rand() * 4);
			for (let i = 0; i < poles; i++) den = mulPoly(den, [root(), 1]);
			for (let i = Math.floor(rand() * poles); i > 0; i--) num = mulPoly(num, [root(), 1]);
			const tf = normalizeTf({ num, den });
			const logGain = (w: number) => Math.log(Math.hypot(...evalPolyComplex(tf.num, [0, w])) / Math.hypot(...evalPolyComplex(tf.den, [0, w])));
			const found: number[] = [];
			let prev = logGain(1e-8);
			for (let i = 1; i <= 3200; i++) {
				const w = 10 ** (-8 + i / 200);
				const g = logGain(w);
				if ((g > 0) !== (prev > 0) && Math.abs(g) > 1e-10 && Math.abs(prev) > 1e-10) found.push(w);
				prev = g;
			}
			const { phaseMargin } = bode(tf, autoFrequencyRange(tf));
			if (phaseMargin == null) expect(found, JSON.stringify(tf)).toEqual([]);
			else expect(found.some(w => w >= phaseMargin.w * 0.9999 && w <= phaseMargin.w * 1.012), JSON.stringify([tf, phaseMargin, found])).toBe(true);
		}
	});
});

describe('閉ループの安定性: ボード線図・ナイキスト線図・ステップ応答で同じ', () => {
	test.each<[string, string]>([
		['6/(s(s+1)(s+2))', 'marginal'],
		['60/((s+1)(s+2)(s+3))', 'marginal'],
		['5.9/(s(s+1)(s+2))', 'stable'],
		['6.1/(s(s+1)(s+2))', 'unstable'],
		['1/(s^2+1)', 'marginal'],
		// 1 + G の分子は (s² + 1)²
		['(2s^2)/(s^4+1)', 'unstable'],
	])('%s は %s', (src, expected) => {
		const tf = parseTransferFunction(src);
		expect(stabilityOf(closedLoopPoles(tf))).toBe(expected);
		const n = nyquist(tf, [-3, 3]);
		expect(n.closedAxisRepeated || n.closedRight > 0 ? 'unstable' : n.closedAxis > 0 ? 'marginal' : 'stable').toBe(expected);
		const closed = closedLoopPid(tf, 1, 0, 0);
		expect(stepResponse(closed, autoTimeSpan(closed)).stability).toBe(expected);
	});
});

function c2d(source: string) {
	const p = parseC2d(source);
	if (p.kind !== 'ok') throw new Error(`${source}: ${p.code}`);
	return solveC2d(p.input);
}

function c2dOk(source: string) {
	const s = c2d(source);
	if (s.kind !== 'ok') throw new Error(`${source}: ${s.reason}`);
	return s.result;
}

describe('離散化', () => {
	test('双一次変換の零点は、別々なら別々に出る', () => {
		const t = 0.0001;
		const r = c2dOk(`(s+1)(s+2)(s+3)(s+4)/(s+100)^4 T=${t} method=tustin`);
		// z = (1 + sT/2)/(1 − sT/2)
		expectGroups(r.zeroGroups, [-1, -2, -3, -4].map(s => [(1 + s * t / 2) / (1 - s * t / 2), 0, 1]), 1e-10);
		expectGroups(r.poleGroups, [[(1 - 100 * t / 2) / (1 + 100 * t / 2), 0, 4]], 1e-10);
	});

	test('双一次変換の、次数の差の分の零点は z = −1', () => {
		const t = 0.1;
		const map = (s: number) => (1 + s * t / 2) / (1 - s * t / 2);
		const r = c2dOk('(s+1)^2/((s+3)^3(s+0.5)^3) T=0.1 method=tustin');
		expectGroups(r.zeroGroups, [[map(-1), 0, 2], [-1, 0, 4]], 1e-10);
		expect(r.zeros).toHaveLength(6);
		// 分子と分母の次数が同じなら足さない。分子が 0 なら零点は無い
		expectGroups(c2dOk('(s+1)^2/(s+3)^2 T=0.1 method=tustin').zeroGroups, [[map(-1), 0, 2]], 1e-10);
		expect(c2dOk('0/(s+3)^2 T=0.1 method=tustin').zeroGroups).toEqual([]);
		// s = 2/T の零点は z = ∞ に行くので、残りの 1 つだけ
		expectGroups(c2dOk('(s-20)/(s+1)^2 T=0.1 method=tustin').zeroGroups, [[-1, 0, 1]], 1e-10);
	});

	test('折り返しで同じ所に来た重根の群は 1 行にまとまる', () => {
		// s = −1 の 3 重と −1 ± 2πj。T = 1 で全部 e^{−1} に写る
		expectGroups(c2dOk('1/((s+1)^3(s^2+2s+40.4784176043574)) T=1').poleGroups, [[Math.exp(-1), 0, 5]], 1e-9);
		expectGroups(c2dOk('1/((s^2+2s+40.4784176043574)^2(s+1)^2) T=1').poleGroups, [[Math.exp(-1), 0, 6]], 1e-9);
	});

	test('速い不安定な極と安定な極が混ざって係数が桁落ちするときは断る', () => {
		for (const src of ['1/((s-40)(s+1)) T=1', '1/((s-100)(s+1)) T=1', '1/((s-5)(s+1)(s+2)) T=5']) {
			expect([src, c2d(src)]).toEqual([src, { kind: 'none', reason: 'precision' }]);
		}
	});

	test('桁落ちしていないものは断らない', () => {
		for (const src of ['1/((s-10)(s+1)) T=1', '1/((s-20)(s+1)) T=1', '1/((s-40)(s-39)) T=1', '1/(s-40) T=1', '1/(s(s-30)) T=1', '(s+0.54)/((s-0.12)(s+9.89)) T=8.5567', '1/((s+1)(s+50)) T=1']) {
			expect([src, c2d(src).kind]).toEqual([src, 'ok']);
		}
		expect(c2dOk('1/((s-10)(s+1)) T=1').dcDiscrete).toBeCloseTo(-0.1, 9);
	});

	test('乱数の安定な系は断らない', () => {
		const rand = seeded(31);
		for (let i = 0; i < 300; i++) {
			const n = 1 + Math.floor(rand() * 6);
			const t = 10 ** (rand() * 1.5 - 0.5);
			const src = `1/(${Array.from({ length: n }, () => `(s+${(10 ** (rand() * 2 - 1)).toFixed(3)})`).join('')}) T=${t.toFixed(4)}`;
			const r = c2d(src);
			expect([src, r.kind]).toEqual([src, 'ok']);
			if (r.kind === 'ok') expect(r.result.stability).toBe('stable');
		}
	});

	test('原点のすぐ左の極は安定', () => {
		expect(c2dOk('1/(s+1e-9) T=0.1').stability).toBe('stable');
		expect(c2dOk('1/(s-1e-9) T=0.1').stability).toBe('unstable');
		expect(c2dOk('1/s T=0.1').stability).toBe('marginal');
	});
});

describe('画面の文', () => {
	async function draw(component: Component, source: string): Promise<HTMLElement> {
		const r = render(component, { props: { source }, global: { directives } });
		await nextTick();
		await nextTick();
		return r.container as HTMLElement;
	}

	beforeEach(() => {
		vi.stubGlobal('IntersectionObserver', undefined);
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	test('ボード線図の閉ループは、安定・安定限界・不安定の 3 つに分かれる', async () => {
		const t = i18n.ts._mech;
		expect((await draw(MkMfmBode, '6/(s(s+1)(s+2))')).textContent).toContain(t._nyquist.marginal);
		cleanup();
		expect((await draw(MkMfmBode, '1/(s(s+1)(s+2))')).textContent).toContain(t._control.closedLoopStable);
		cleanup();
		expect((await draw(MkMfmBode, '7/(s(s+1)(s+2))')).textContent).toContain(t._control.closedLoopUnstable);
	});

	test('ボード線図は、描く範囲の外の余裕を値だけ出して、印は付けない', async () => {
		const outside = await draw(MkMfmBode, '500/(s+1)');
		expect(outside.textContent).toContain('90.11°');
		expect(outside.textContent).toContain('ω = 500 rad/s');
		const marks = outside.querySelectorAll('circle').length;
		cleanup();
		// 同じ系で、範囲を広げれば印が付く
		expect((await draw(MkMfmBode, '500/(s+1) wmax=10000')).querySelectorAll('circle').length).toBe(marks + 1);
	});

	test('ステップ応答と PID の安定限界', async () => {
		const t = i18n.ts._mech._control;
		const info = async (component: Component, source: string) => {
			const s = (await draw(component, source)).textContent ?? '';
			cleanup();
			return s;
		};
		expect(await info(MkMfmStep, '1/s')).toContain(t.marginal);
		expect(await info(MkMfmStep, '1/s')).not.toContain(t.unstable);
		expect(await info(MkMfmStep, '1/s^2')).toContain(t.unstable);
		expect(await info(MkMfmStep, '1/(s+1)')).not.toContain(t.marginal);
		expect(await info(MkMfmPid, '1/(s(s+1)(s+2)) kp=6')).toContain(t.marginal);
	});
});

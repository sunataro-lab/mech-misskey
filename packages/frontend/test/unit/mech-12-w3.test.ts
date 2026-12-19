/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の mech.12（2026.12.0-mech.5）で直した、総点検の軽微の指摘（utility の .ts だけで直せるもの）の試験

import { describe, expect, test } from 'vitest';
import { groupRoots, hasRepeatedAxisRoot, poleZero } from '@/utility/control-complex.js';
import { parseTransferFunction } from '@/utility/control.js';
import { StlFormatError, checkStl } from '@/utility/stl.js';
import { parseBeam, solveBeam } from '@/utility/beam.js';
import { parseFin, solveFin } from '@/utility/heat-transfer.js';
import { crankRange, initialMotion, sampleCycle, solveLinkage } from '@/utility/linkage.js';
import type { LinkageParams } from '@@/js/mfm-extra.js';

describe('伝達関数: 今までどおりの重根のまとめ方', () => {
	test('重根はまとめ、原点で割れた 2 重根は虚軸の上の重根と見る', () => {
		const g = groupRoots(poleZero(parseTransferFunction('1/(s+2)^3')!).poles);
		expect(g.length).toBe(1);
		expect(g[0].count).toBe(3);
		expect(hasRepeatedAxisRoot([[0, 1e-8], [0, -1e-8], [-1, 0]])).toBe(true);
		expect(hasRepeatedAxisRoot([[0, 2e-8], [0, -2e-8], [-100, 0]])).toBe(true);
		expect(hasRepeatedAxisRoot([[0, 1], [0, -1], [0, 1.0005], [0, -1.0005]])).toBe(false);
	});
	test('(s+2)^3(s+50) は −2 の 3 重根と −50（審査で見つけた退行の試験）', () => {
		const g = groupRoots(poleZero(parseTransferFunction('1/((s+2)^3*(s+50))')!).poles);
		expect(g.map(r => r.count).sort()).toEqual([1, 3]);
	});
});

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const FACET = 'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n';

describe('STL: 名前に solid を含む ASCII を読む', () => {
	test('solid の行・endsolid の行の名前に solid があっても通す', () => {
		expect(checkStl(enc(`solid solidbody\n${FACET}endsolid solidbody\n`))).toBe('ascii');
		expect(checkStl(enc(`solid part\n${FACET}endsolid solid_part\n`))).toBe('ascii');
		expect(checkStl(enc(`solid a_solid_solid\n${FACET}endsolid\n`))).toBe('ascii');
		// 2 つの solid が続き、間の名前に solid があるもの（STLLoader は名前の solid から次の endsolid までを 1 つと読む）
		expect(checkStl(enc(`solid a\n${FACET}endsolid solid_a\nsolid b\n${FACET}endsolid b\n`))).toBe('ascii');
	});

	test('今までどおり断るもの', () => {
		const bad = [
			// 最後の endsolid のあとに閉じの無い solid がたくさん並ぶもの（STLLoader が 1 つごとに終わりまで読み直す）
			enc(`solid a\n${FACET}endsolid a\n${'solid\n'.repeat(1000)}`),
			enc(`solid a\n${FACET}endsolid ${'solid'.repeat(9)}\n`),
			// endsolid が無いもの、solid の外の facet、facet の中の endsolid
			enc(`solid solidbody\n${FACET}`),
			enc(`solid a\n${FACET}endsolid a\nfacet normal 0 0 1\nendfacet\n`),
			enc('solid a\nfacet normal 0 0 1\nendsolid a\nendfacet\n'),
			// 名前に facet を含むもの（今回は直していない）
			enc(`solid facet_part\n${FACET}endsolid facet_part\n`),
		];
		for (const b of bad) expect(() => checkStl(b)).toThrow(StlFormatError);
		expect(checkStl(enc(`solid a\n${FACET}endsolid ${'solid'.repeat(8)}\n`))).toBe('ascii');
	});

	test('solid の中に solid がたくさんあっても一度で読み終える', () => {
		const big = enc(`solid ${'solid '.repeat(200000)}\n${FACET.repeat(20000)}endsolid\n`);
		const t0 = performance.now();
		expect(checkStl(big)).toBe('ascii');
		expect(performance.now() - t0).toBeLessThan(5000);
	});
});

describe('はり: 荷重の点が等分の点のすぐ近くでも解く', () => {
	// 帯の解き方の精度は、前から相対 1e-8 ほど（反力の和が 9.999999995 など）。比べるのは 6 桁まで
	test('単純支持の中央のすぐ横の集中荷重（前は特異のエラー）', () => {
		for (const x of ['3.0000001', '3.00001', '3.0000000001', '3.0004']) {
			const r = solveBeam(parseBeam(`simple L=6 P=10@${x}`)!);
			expect(r.maxMoment.v).toBeCloseTo(15, 3);
			expect(r.reactions[0].force + r.reactions[1].force).toBeCloseTo(10, 6);
			// 荷重の点は節点に残す（曲げモーメントの山が荷重の位置に来る）
			expect(r.maxMoment.x).toBe(Number(x));
		}
		for (const src of ['cantilever L=2 P=5@1.0000001', 'fixed L=6 P=10@3.000001', 'propped L=6 P=10@3.00001 w=1']) {
			expect(() => solveBeam(parseBeam(src)!)).not.toThrow();
		}
	});

	test('短いはりでも解く（長さの単位で特異と見ない）', () => {
		for (const L of [1e-4, 1e-3, 0.01, 0.1]) {
			// 片持ちの先端の集中荷重: たわみ = PL³/(3EI)（EI = 1 なので mm で PL³/3·1000）
			const r = solveBeam(parseBeam(`cantilever L=${L} P=1 EI=1`)!);
			expect(r.maxDeflection.v / (-(L ** 3) / 3 * 1000)).toBeCloseTo(1, 6);
			expect(() => solveBeam(parseBeam(`fixed L=${L} P=1@${L / 2 + L * 1e-5}`)!)).not.toThrow();
		}
	});

	test('今までどおり: 等分布の単純支持のたわみ 5wL⁴/(384EI)・両端固定の M = PL/8', () => {
		const r = solveBeam(parseBeam('simple L=6 w=2 EI=2000')!);
		expect(r.maxDeflection.v).toBeCloseTo(-5 * 2 * 6 ** 4 / (384 * 2000) * 1000, 6);
		const f = solveBeam(parseBeam('fixed L=8 P=10@4')!);
		expect(Math.abs(f.reactions[0].moment!)).toBeCloseTo(10, 6);
		expect(Math.abs(f.maxMoment.v)).toBeCloseTo(10, 6);
	});
});

describe('はり: 支点・荷重の点どうしはまとめない（審査の指摘）', () => {
	test('短い分布荷重・支点の近くの荷重・支点の位置が変わらない', () => {
		const w = solveBeam(parseBeam('simple L=6 w=1000@3-3.0004 EI=1000')!);
		// 0.4 kN の分布荷重が両方の支点で半分ずつ
		expect(w.reactions.map(r => r.force).reduce((x, y) => x + y, 0)).toBeCloseTo(0.4, 5);
		expect(w.reactions[0].force).toBeCloseTo(0.4 * (6 - 3.0002) / 6, 5);
		const at = solveBeam(parseBeam('simple L=6 at=0,5.9996 P=10@3 EI=1000')!);
		expect(at.reactions.map(r => r.x)).toEqual([0, 5.9996]);
		const near = solveBeam(parseBeam('simple L=6 P=10@0.0004 EI=1000')!);
		// 支点のすぐ横の荷重は、ほとんど左の支点が持つ（荷重を支点に寄せない）
		expect(near.reactions[1].force).toBeCloseTo(10 * 0.0004 / 6, 9);
	});
});

describe('フィン: cosh のあふれと Tb = Tinf', () => {
	test('mL が大きくても数が出る（前は NaN）', () => {
		for (const tip of ['ins', 'conv']) {
			const f = parseFin(`L=10000 d=0.5 h=1e5 k=1 tip=${tip}`)!;
			const r = solveFin(f);
			expect(r.mL).toBeGreaterThan(1000);
			// 十分に長いフィンは q = √(hPkA)·θb（先端の条件によらない）
			const A = Math.PI * 0.0005 ** 2 / 4;
			const P = Math.PI * 0.0005;
			expect(r.q / (Math.sqrt(f.h * P * f.k * A) * (f.Tb - f.Tinf))).toBeCloseTo(1, 12);
			expect(Number.isFinite(r.eta) && Number.isFinite(r.eff)).toBe(true);
			expect(r.temp(0)).toBeCloseTo(f.Tb, 9);
			expect(r.temp(f.L)).toBeCloseTo(f.Tinf, 9);
			// 根元から 1/m 進むと θ は 1/e
			expect((r.temp(1000 / r.m) - f.Tinf) / (f.Tb - f.Tinf)).toBeCloseTo(Math.exp(-1), 9);
		}
	});

	test('指数の形は、切り替えの手前の cosh の形とつながる', () => {
		const f = parseFin('L=50 d=5 h=25 k=200 tip=conv')!;
		const m = solveFin(f).m;
		const below = solveFin(f, 299.9 / m * 1000);
		const above = solveFin(f, 300.1 / m * 1000);
		expect(above.q / below.q).toBeCloseTo(1, 12);
		expect((above.temp(5) - f.Tinf) / (below.temp(5) - f.Tinf)).toBeCloseTo(1, 9);
	});

	test('Tb = Tinf でも効率と有効度は温度差のあるときと同じ', () => {
		const same = solveFin(parseFin('Tb=20 Tinf=20 tip=conv')!);
		const diff = solveFin(parseFin('Tb=100 Tinf=20 tip=conv')!);
		expect(same.q).toBe(0);
		expect(same.temp(10)).toBe(20);
		expect(same.eta).toBeCloseTo(diff.eta, 12);
		expect(same.eff).toBeCloseTo(diff.eff, 12);
	});

	test('今までどおり: 先端断熱の q = M·tanh(mL) と同じ数', () => {
		const f = parseFin('L=50 d=5 h=25 k=200 Tb=100 Tinf=20')!;
		const r = solveFin(f);
		const A = Math.PI * 0.005 ** 2 / 4;
		const P = Math.PI * 0.005;
		const M = Math.sqrt(f.h * P * f.k * A) * (f.Tb - f.Tinf);
		expect(r.q).toBeCloseTo(M * Math.tanh(r.mL), 12);
		expect(r.eta).toBeCloseTo(Math.tanh(r.mL) / r.mL, 12);
	});
});

describe('リンク機構: A が O4 に重なる角でも姿勢を出す', () => {
	const at = (g: number, c: number, q: number, r: number): LinkageParams => ({ ground: g, crank: c, coupler: q, rocker: r, point: null }) as LinkageParams;
	const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

	test('固定節 = 原動節のたこ形は、動かす前の姿勢（θ = 0）が潰れない', () => {
		const p = at(3, 3, 2, 2);
		const range = crankRange(p)!;
		const m = initialMotion(range);
		expect(m.theta).toBe(0);
		const pose = solveLinkage(p, m.theta, m.branch)!;
		expect(pose).not.toBeNull();
		expect(dist(pose.a, pose.b)).toBeCloseTo(2, 12);
		expect(dist(pose.o4, pose.b)).toBeCloseTo(2, 12);
		// θ を少し増やした姿勢とつながる
		expect(dist(pose.b, solveLinkage(p, 1e-6, m.branch)!.b)).toBeLessThan(1e-4);
	});

	test('ひし形の一巡りの軌跡は、θ = 0 と 2π の両端でそれぞれ隣の姿勢とつながる', () => {
		const p = at(1, 1, 1, 1);
		const range = crankRange(p)!;
		const poses = sampleCycle(p, range, 240);
		expect(poses.length).toBe(241);
		expect(dist(poses[0].b, poses[1].b)).toBeLessThan(0.1);
		expect(dist(poses[240].b, poses[239].b)).toBeLessThan(0.1);
	});

	test('中間節と従動節の長さが違えば、A が O4 に重なる角は組み立てられない', () => {
		expect(solveLinkage(at(3, 3, 2, 1.5), 0, 1)).toBeNull();
	});
});

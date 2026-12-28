/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[shortfiber] の計算の試験（Mech-Misskey で追加）。向きの平均は、分布と回した剛性（composite.ts の qBar）を数値積分した値と比べる

import { describe, expect, test } from 'vitest';
import { mixture, qBar, qMatrix } from '@/utility/composite.js';
import type { ShortFiberInput, ShortFiberResult } from '@/utility/short-fiber.js';
import { alignedPly, averageStiffness, besselRatios, coxLengthFactor, fiberSeeds, modulusAt, orientationOf, orientationQuantiles, parseShortFiber, solveShortFiber } from '@/utility/short-fiber.js';

const SAMPLE = 'Vf=0.3 l=3 d=0.007 a11=0.7 fiber=cf matrix=ep';

function read(source: string): ShortFiberInput {
	const p = parseShortFiber(source);
	if (p == null) throw new Error(source);
	return p;
}

function solve(over: Partial<ShortFiberInput> = {}, source = SAMPLE): ShortFiberResult {
	const r = solveShortFiber({ ...read(source), ...over });
	if (r == null) throw new Error('null');
	return r;
}

function expectRel(actual: number, expected: number, tol: number, message?: string) {
	expect(Math.abs(actual / expected - 1), `${message ?? ''} ${actual} / ${expected}`).toBeLessThan(tol);
}

/** 分布 exp(κ cos 2θ) での平均（中点の和。周期関数なので速く収束する）。κ < 0 は y の向きにそろった分布 */
function average(kappa: number, g: (thetaDeg: number) => number[]): number[] {
	const N = 20000;
	let total = 0;
	let sum: number[] = [];
	for (let i = 0; i < N; i++) {
		const deg = -90 + 180 * (i + 0.5) / N;
		const f = Math.exp(kappa * Math.cos(2 * deg * Math.PI / 180) - Math.abs(kappa));
		total += f;
		const v = g(deg);
		sum = v.map((x, k) => (sum[k] ?? 0) + f * x);
	}
	return sum.map(x => x / total);
}

const rad = (deg: number) => deg * Math.PI / 180;

describe('読み方', () => {
	test('見本と既定の値', () => {
		const p = read(SAMPLE);
		expect([p.Vf, p.l, p.d, p.a11, p.fiber.E1, p.matrix.E]).toEqual([0.3, 3, 0.007, 0.7, 229000, 3500]);
		expect(parseShortFiber('')).toEqual(p);
	});

	test('繊維と樹脂の値を直に書く（$[mixrule] と同じ名前）', () => {
		const p = read('Vf=0.2 fiber=gf Ef1=72000 Ef2=72000 Gf12=30000 nuf12=0.22 Em=2000 num=0.4 l=0.3 d=0.01 a11=1');
		expect([p.fiber.E1, p.fiber.E2, p.fiber.G12, p.fiber.nu12, p.matrix.E, p.matrix.nu]).toEqual([72000, 72000, 30000, 0.22, 2000, 0.4]);
		expect(p.fiber.name.endsWith('*') && p.matrix.name.endsWith('*')).toBe(true);
	});

	test('読めない書き方', () => {
		for (const s of ['foo', 'Vf=0.9', 'Vf=-0.1', 'a11=1.1', 'a11=-0.1', 'l=0', 'd=0', 'l=0.005 d=0.007', 'l=abc', 'l=3 l=4', 'xi2=2', 'xi12=1', 'fiber=boron', 'matrix=toString', 'zz=1', '__proto__=1', 'Ef1=NaN',
			// ν12² < E11/E22 を満たさない（繊維の横が縦よりずっと硬い）
			'Vf=0.8 Ef1=1 Ef2=1000000 Em=1 num=0.49 nuf12=0.49', ' '.repeat(401)]) expect(parseShortFiber(s), s).toBeNull();
	});
});

describe('向きの分布', () => {
	test('I1/I0 と I2/I0 が、変形ベッセル関数の数表の値と合う', () => {
		// Abramowitz & Stegun などの数表の値: I0(1) = 1.2660658778、I1(1) = 0.5651591040、I2(1) = 0.1357476698、
		// I0(10) = 2815.7166285、I1(10) = 2670.9883037、I2(10) = 2281.5189677
		const a = besselRatios(1);
		expectRel(a.m1, 0.5651591040 / 1.2660658778, 1e-9);
		expectRel(a.m2, 0.1357476698 / 1.2660658778, 1e-9);
		const b = besselRatios(10);
		expectRel(b.m1, 2670.9883037 / 2815.7166285, 1e-9);
		expectRel(b.m2, 2281.5189677 / 2815.7166285, 1e-9);
	});

	test('数値積分と合い、式を切り替える所（κ = 500）でつながっている', () => {
		for (const k of [0.01, 0.3, 2, 40, 499, 501, 3000]) {
			const [c2, c4] = average(k, d => [Math.cos(2 * rad(d)), Math.cos(4 * rad(d))]);
			const r = besselRatios(k);
			expectRel(r.m1, c2, 1e-10, String(k));
			expectRel(r.m2, c4, 1e-9, String(k));
			expectRel(r.q1, 1 - c2, 1e-8, String(k));
		}
		expectRel(besselRatios(500.0000001).q1, besselRatios(499.9999999).q1, 1e-9);
	});

	test('a11 を決めると、⟨cos²θ⟩ がその値になる分布が見つかる', () => {
		for (const a11 of [0, 0.02, 0.3, 0.45, 0.5, 0.500001, 0.55, 0.7, 0.75, 0.9, 0.99, 0.999]) {
			const o = orientationOf(a11);
			expect(o.c2).toBeCloseTo(2 * a11 - 1, 14);
			if (!Number.isFinite(o.kappa)) continue;
			const [c, c4] = average(a11 < 0.5 ? -o.kappa : o.kappa, d => [Math.cos(rad(d)) ** 2, Math.cos(4 * rad(d))]);
			expect(Math.abs(c - a11), String(a11)).toBeLessThan(1e-9);
			expect(Math.abs(c4 - o.c4), String(a11)).toBeLessThan(1e-9);
		}
	});

	test('a11 が 0.5 と 1 のすぐ近くでも桁落ちしない', () => {
		// ばらばらに近いとき ⟨cos 4θ⟩ ≈ m²/2（m = 2a11 − 1）
		for (const e of [2 ** -10, 2 ** -20, 2 ** -30, 2 ** -40]) {
			const m = 2 * e;
			expectRel(orientationOf(0.5 + e).c4, m * m / 2, 1e-5, String(e));
			expectRel(orientationOf(0.5 + e).kappa, 2 * m, 1e-5, String(e));
			// そろっているとき κ ≈ 1/(2q)、1 − ⟨cos 4θ⟩ ≈ 4q（q = 1 − ⟨cos 2θ⟩）
			const q = 2 * e;
			expectRel(orientationOf(1 - e).kappa, 1 / (2 * q), 5e-3, String(e));
			if (e > 1e-10) expectRel(1 - orientationOf(1 - e).c4, 4 * q, 1e-2, String(e));
		}
		expect(orientationOf(0.5)).toEqual({ kappa: 0, c2: 0, c4: 0 });
		expect(orientationOf(1)).toEqual({ kappa: Infinity, c2: 1, c4: 1 });
		expect(orientationOf(0)).toEqual({ kappa: Infinity, c2: -1, c4: 1 });
		// 0 から 1 まで動かしたとき、⟨cos 4θ⟩ は 0.5 で最小になり、両側へ増え続ける
		let prev = -1;
		for (let i = 0; i <= 500; i++) {
			const c4 = orientationOf(0.5 + i / 1000).c4;
			expect(c4).toBeGreaterThan(prev);
			expect(orientationOf(0.5 - i / 1000).c4).toBeCloseTo(c4, 9);
			prev = c4;
		}
	});

	test('絵の繊維の向きは、分布から取り出したもの', () => {
		const us = Array.from({ length: 4000 }, (_, i) => (i + 0.5) / 4000);
		for (const a11 of [0, 0.1, 0.5, 0.7, 0.95, 0.9999, 1]) {
			const angles = orientationQuantiles(a11, us);
			expect(angles.reduce((s, t) => s + Math.cos(rad(t)) ** 2, 0) / us.length, String(a11)).toBeCloseTo(a11, 3);
		}
		const seeds = fiberSeeds();
		expect(seeds.length).toBe(60);
		expect(fiberSeeds()).toEqual(seeds);
		expect(seeds.every(s => s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1)).toBe(true);
		expect(new Set(seeds.map(s => s.u)).size).toBe(60);
		// 60 本の平均も、書いた a11 に近い
		const mean = orientationQuantiles(0.7, seeds.map(s => s.u)).reduce((s, t) => s + Math.cos(rad(t)) ** 2, 0) / 60;
		expect(Math.abs(mean - 0.7)).toBeLessThan(0.01);
	});
});

describe('弾性率', () => {
	test('a11 = 1 で、向きをそろえた層の値になる（a11 = 0 では x と y が入れ替わる）', () => {
		const r = solve({ a11: 1 });
		expectRel(r.Ex, r.ply.E1, 1e-12);
		expectRel(r.Ey, r.ply.E2, 1e-12);
		expectRel(r.Gxy, r.ply.G12, 1e-12);
		expectRel(r.nuxy, r.ply.nu12, 1e-12);
		const s = solve({ a11: 0 });
		expectRel(s.Ex, r.ply.E2, 1e-12);
		expectRel(s.Ey, r.ply.E1, 1e-12);
	});

	test('そろえた層の E11 が、Halpin-Tsai の式の手計算と合う', () => {
		// Ef/Em = 229/3.5 = 65.42857、ξ = 2 × 3/0.007 = 857.142857、η = 64.42857/922.57143 = 0.0698359
		// E11 = 3.5 × (1 + 857.142857 × 0.0698359 × 0.3)/(1 − 0.0698359 × 0.3) = 67.777 GPa
		const eta = 64.4285714 / 922.5714286;
		expectRel(solve().ply.E1 / 1000, 3.5 * (1 + 857.1428571 * eta * 0.3) / (1 - eta * 0.3), 1e-8);
		expectRel(solve().ply.E1 / 1000, 67.777, 1e-4);
	});

	test('a11 = 0.5 では、どの向きの弾性率も同じで、G = E/(2(1 + ν))', () => {
		const r = solve({ a11: 0.5 });
		for (let phi = 0; phi <= 180; phi += 7) expectRel(modulusAt(r, phi), r.Ex, 1e-12, String(phi));
		expectRel(r.Ex, r.Ey, 1e-12);
		expectRel(r.Ex, r.Erandom, 1e-12);
		expectRel(r.Gxy, r.Ex / (2 * (1 + r.nuxy)), 1e-12);
	});

	test('平均した剛性が、回した剛性の数値積分と合う', () => {
		const ply = alignedPly(read(SAMPLE))!;
		const q = qMatrix(ply);
		for (const a11 of [0.1, 0.5, 0.6, 0.7, 0.85, 0.99]) {
			const o = orientationOf(a11);
			const m = average(a11 < 0.5 ? -o.kappa : o.kappa, d => qBar(q, d));
			const a = averageStiffness(q, o.c2, o.c4);
			for (const [x, y] of [[a.A11, m[0]], [a.A12, m[1]], [a.A22, m[4]], [a.A66, m[8]]]) expectRel(x, y, 1e-8, String(a11));
			// 分布は x 軸について対称なので、連成の成分は 0
			expect(Math.abs(m[2]) + Math.abs(m[5])).toBeLessThan(1e-6 * m[0]);
			// 逆行列（コンプライアンス）からの値
			const det = m[0] * m[4] - m[1] * m[1];
			const r = solve({ a11 });
			expectRel(r.Ex, det / m[4], 1e-8);
			expectRel(r.Ey, det / m[0], 1e-8);
			expectRel(r.nuxy, m[1] / m[4], 1e-8);
		}
	});

	test('向きごとの弾性率は、回した剛性の逆行列と合う', () => {
		const o = orientationOf(0.7);
		const a = averageStiffness(qMatrix(alignedPly(read(SAMPLE))!), o.c2, o.c4);
		const A = [a.A11, a.A12, 0, a.A12, a.A22, 0, 0, 0, a.A66];
		const r = solve();
		for (const phi of [0, 20, 45, 70, 90, 135]) {
			const [q11, q12, q16, , q22, q26, , , q66] = qBar(A, phi);
			const det = q11 * (q22 * q66 - q26 * q26) - q12 * (q12 * q66 - q26 * q16) + q16 * (q12 * q26 - q22 * q16);
			expectRel(modulusAt(r, phi), det / (q22 * q66 - q26 * q26), 1e-10, String(phi));
		}
		expectRel(modulusAt(r, 0), r.Ex, 1e-12);
		expectRel(modulusAt(r, 90), r.Ey, 1e-12);
	});

	test('l/d を大きくすると、連続繊維の複合則に近づく', () => {
		for (const Vf of [0.1, 0.3, 0.6]) {
			const p = read(`Vf=${Vf} l=1000 d=0.001 a11=1`);
			const ud = mixture({ fiber: p.fiber, matrix: p.matrix, Vf, xi2: 2, xi12: 1 });
			const r = solve({}, `Vf=${Vf} l=1000 d=0.001 a11=1`);
			expectRel(r.Ex, ud.E1, 1e-3);
			expectRel(r.Ey, ud.E2, 1e-12);
			expectRel(r.Gxy, ud.G12, 1e-12);
			expectRel(r.nuxy, ud.nu12, 1e-12);
			// 比べる値も同じ所へ行く
			expectRel(r.Eck, ud.E1, 1e-3);
		}
		// 長いほど Ex は大きい
		let prev = 0;
		for (const l of [0.007, 0.05, 0.2, 1, 5, 50]) {
			const e = solve({ l }).Ex;
			expect(e).toBeGreaterThan(prev);
			prev = e;
		}
	});

	test('Vf = 0 では樹脂の値', () => {
		const r = solve({ Vf: 0 });
		for (const v of [r.Ex, r.Ey, r.Eck]) expectRel(v, 3500, 1e-12);
		expectRel(r.Gxy, 3500 / 2.7, 1e-12);
	});
});

describe('Cox と Krenchel の係数', () => {
	test('長さの係数は、Piggott の教材の形（式 5.7・5.15・5.23）と合う', () => {
		// 六方の並びで Vf = 0.5 なら ln(R/r) = 0.991（教材の 5.1 節の数値）
		expect(0.5 * Math.log(2 * Math.PI / (Math.sqrt(3) * 0.5))).toBeCloseTo(0.991, 3);
		for (const [Vf, l] of [[0.3, 3], [0.5, 0.2], [0.1, 0.05]]) {
			const p = { ...read(SAMPLE), Vf, l };
			// n² = 2Em/(Ef(1 + νm) ln(2π/(√3 Vf)))、s = l/d、ηl = 1 − tanh(ns)/(ns)
			const n = Math.sqrt(2 * 3500 / (229000 * 1.35 * Math.log(2 * Math.PI / (Math.sqrt(3) * Vf))));
			const ns = n * l / 0.007;
			expectRel(coxLengthFactor(p), 1 - Math.tanh(ns) / ns, 1e-10);
		}
	});

	test('短い側で級数に切り替えても、つながっている', () => {
		const p = read(SAMPLE);
		// ns = 0.01 になる長さの両側
		const n = Math.sqrt(2 * 3500 / (229000 * 1.35 * Math.log(2 * Math.PI / (Math.sqrt(3) * 0.3))));
		const l = 0.01 / n * 0.007;
		expectRel(coxLengthFactor({ ...p, l: l * 0.9999999 }), coxLengthFactor({ ...p, l: l * 1.0000001 }), 1e-6);
	});

	test('配向の係数は、面内でばらばらなら 3/8、そろっていれば 1、直角なら 0', () => {
		expect(solve({ a11: 0.5 }).eta0).toBeCloseTo(3 / 8, 12);
		expect(solve({ a11: 1 }).eta0).toBeCloseTo(1, 12);
		expect(solve({ a11: 0 }).eta0).toBeCloseTo(0, 12);
		const o = orientationOf(0.7);
		expectRel(solve().eta0, average(o.kappa, d => [Math.cos(rad(d)) ** 4])[0], 1e-9);
	});

	test('見積もりの式 ηl·η0·Vf·Ef + (1 − Vf)·Em', () => {
		const r = solve();
		expectRel(r.Eck, r.etaL * r.eta0 * 0.3 * 229000 + 0.7 * 3500, 1e-12);
	});
});

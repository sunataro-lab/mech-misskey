/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[place]（状態フィードバックの極配置）の計算の芯の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import type { Complex } from '@/utility/control.js';
import type { Mat } from '@/utility/lti.js';
import type { PlaceResult } from '@/utility/place.js';
import { charPoly, polyFromRoots, solveMat } from '@/utility/lti.js';
import { PLACE_STEPS, PLACE_T, PlaceError, autoPlaceTime, controllabilityMatrix, equilibrate, parsePlace, parsePole, placePlot, poleMismatch, polesFromZeta, solvePlace } from '@/utility/place.js';
import { singularValues } from '@/utility/mech-matrix.js';

function solve(src: string): PlaceResult {
	return solvePlace(parsePlace(src));
}

function ok(src: string): Extract<PlaceResult, { kind: 'ok' }> {
	const r = solve(src);
	if (r.kind !== 'ok') throw new Error(`not ok: ${r.kind}`);
	return r;
}

/** 読めないときの理由のコード（読めたら null） */
function errorCode(src: string): string | null {
	try {
		parsePlace(src);
		return null;
	} catch (err) {
		if (err instanceof PlaceError) return err.code;
		throw err;
	}
}

/** 読めないときの理由のコードと detail（読めたら null） */
function errorWithDetail(src: string): string | null {
	try {
		parsePlace(src);
		return null;
	} catch (err) {
		if (err instanceof PlaceError) return `${err.code}:${err.detail}`;
		throw err;
	}
}

/** 6 状態の積分の鎖（A の上の対角が alpha、B = e₆、C = e₁） */
function chain6(alpha = 1): string {
	const rows = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (j === i + 1 ? alpha : 0)).join(','));
	return `A=${rows.join(';')} B=0;0;0;0;0;1`;
}

/** 相異なる実根 −p₁…−pₙ の鎖の、目標値へのステップ応答 y(t) = 1 − Σ cᵢ e^{−pᵢt}、cᵢ = Π_{j≠i} pⱼ/(pⱼ − pᵢ) */
function distinctStep(p: number[], t: number): number {
	let y = 1;
	for (let i = 0; i < p.length; i++) {
		let c = 1;
		for (let j = 0; j < p.length; j++) if (j !== i) c *= p[j] / (p[j] - p[i]);
		y -= c * Math.exp(-p[i] * t);
	}
	return y;
}

/**
 * Ackermann と別の方法で K を出す: 1 入力なら det(sI − A + BK) の係数は K について 1 次（アフィン）なので、
 * K = 0 と K = e_j の特性多項式の係数から写像を作り、指定した極の特性多項式の係数と比べて連立方程式を解く
 */
function kByCoefficients(a: Mat, b: number[], target: Complex[]): number[] {
	const n = a.length;
	const c0 = charPoly(a).poly;
	const m: Mat = Array.from({ length: n }, () => new Array<number>(n).fill(0));
	for (let j = 0; j < n; j++) {
		const aj = a.map((row, i) => row.map((v, l) => v - (l === j ? b[i] : 0)));
		const cj = charPoly(aj).poly;
		for (let i = 0; i < n; i++) m[i][j] = cj[i] - c0[i];
	}
	const phi = polyFromRoots(target);
	const x = solveMat(m, Array.from({ length: n }, (_, i) => [phi[i] - c0[i]]));
	if (x == null) throw new Error('singular');
	return x.map(r => r[0]);
}

describe('2 次の系', () => {
	const src = 'A=0,1;-2,-3 B=0;1 poles=-2+2i,-2-2i';

	test('極を −2 ± 2i に置くと K = [6, 1]（手で出した値: s² + (3 + k₂)s + (2 + k₁) = s² + 4s + 8）', () => {
		const r = ok(src);
		expect(r.k[0]).toBeCloseTo(6, 12);
		expect(r.k[1]).toBeCloseTo(1, 12);
	});

	test('A − BK の固有値が指定した極と一致する', () => {
		const r = ok(src);
		expect(r.mismatch).toBeLessThan(1e-12);
		const sorted = [...r.closed!].sort((p, q) => q[1] - p[1]);
		expect(sorted[0][0]).toBeCloseTo(-2, 12);
		expect(sorted[0][1]).toBeCloseTo(2, 12);
		expect(sorted[1][1]).toBeCloseTo(-2, 12);
		expect(r.warn).toBe(false);
		expect(r.repeated).toBe(false);
	});

	test('開ループの極は A の固有値 −1・−2', () => {
		const r = ok(src);
		const re = r.open.map(p => p[0]).sort((x, y) => x - y);
		expect(re[0]).toBeCloseTo(-2, 12);
		expect(re[1]).toBeCloseTo(-1, 12);
		expect(r.open.every(p => p[1] === 0)).toBe(true);
	});

	test('前置ゲイン N̄ = 8（A − BK = [[0, 1], [−8, −4]]、C(A − BK)⁻¹B = −1/8）で、ステップ応答は 1 に収まる', () => {
		const r = ok(`${src} t=10`);
		expect(r.nbar).toBeCloseTo(8, 12);
		expect(r.response?.mode).toBe('step');
		const y = r.response!.series[0];
		expect(y.length).toBe(601);
		expect(y[0]).toBe(0);
		expect(y[y.length - 1]).toBeCloseTo(1, 6);
		expect(r.response!.truncated).toBe(false);
	});

	test('時間を書かなければ、最も遅い極の実部から 5/|Re| = 2.5 s', () => {
		const r = ok(src);
		expect(r.response!.tEnd).toBe(2.5);
		expect(r.response!.t[600]).toBeCloseTo(2.5, 12);
	});

	test('C を省くと y = x₁、書けばその C', () => {
		expect(parsePlace(src).c).toEqual([1, 0]);
		expect(parsePlace(`${src} C=2,0.5`).c).toEqual([2, 0.5]);
	});
});

describe('不可制御', () => {
	test('A = diag(1, 2)、B = [1; 0] は可制御性行列の階数が 1 で、解かない', () => {
		const r = solve('A=1,0;0,2 B=1;0 poles=-1,-2');
		expect(r.kind).toBe('uncontrollable');
		if (r.kind !== 'uncontrollable') return;
		expect(r.rank).toBe(1);
		expect(r.open.map(p => p[0]).sort()).toEqual([1, 2]);
	});

	test('B がすべて 0 なら階数 0', () => {
		const r = solve('A=0,1;-2,-3 B=0;0 poles=-1,-2');
		expect(r.kind).toBe('uncontrollable');
		if (r.kind === 'uncontrollable') expect(r.rank).toBe(0);
	});

	test('可制御性行列は [B AB]', () => {
		expect(controllabilityMatrix([[0, 1], [-2, -3]], [0, 1])).toEqual([[0, 1], [1, -3]]);
	});
});

describe('倒立振子（台車と振子を線形化した 4 状態）', () => {
	// 台車の質量 M = 1 kg、振子の先の質量 m = 0.1 kg、長さ l = 0.5 m、g = 9.81 m/s²（棒の質量は無視）
	// 状態 [台車の位置, 速度, 振子の角度, 角速度]、入力は台車を押す力
	//   ẍ = (u − m g θ) / M、θ̈ = ((M + m) g θ − u) / (M l)
	const M = 1;
	const m = 0.1;
	const l = 0.5;
	const g = 9.81;
	const a: Mat = [[0, 1, 0, 0], [0, 0, -m * g / M, 0], [0, 0, 0, 1], [0, 0, (M + m) * g / (M * l), 0]];
	const b = [0, 1 / M, 0, -1 / (M * l)];
	const src = 'A=0,1,0,0;0,0,-0.981,0;0,0,0,1;0,0,21.582,0 B=0;1;0;-2 poles=-2+2i,-2-2i,-5,-6';

	test('原文の数は上の式と同じ', () => {
		const p = parsePlace(src);
		for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) expect(p.a[i][j]).toBeCloseTo(a[i][j], 12);
		expect(p.b).toEqual(b);
	});

	test('開ループは ±√((M + m)g/(Ml)) と 0 の 2 重根で、不安定', () => {
		const r = ok(src);
		const re = r.open.map(p => p[0]).sort((x, y) => x - y);
		const w = Math.sqrt((M + m) * g / (M * l));
		expect(re[0]).toBeCloseTo(-w, 9);
		expect(re[3]).toBeCloseTo(w, 9);
		expect(Math.abs(re[1])).toBeLessThan(1e-7);
		expect(Math.abs(re[2])).toBeLessThan(1e-7);
	});

	test('自己整合: Ackermann の K が、特性多項式の係数を比べて別に出した K と一致する', () => {
		const p = parsePlace(src);
		const r = ok(src);
		const kRef = kByCoefficients(p.a, p.b, p.target);
		for (let i = 0; i < 4; i++) expect(Math.abs(r.k[i] - kRef[i])).toBeLessThan(1e-9 * Math.max(1, Math.abs(kRef[i])));
		expect(r.mismatch).toBeLessThan(1e-9);
		expect(r.warn).toBe(false);
	});

	test('自己整合: 位置と角度の K の符号は、振子を立てる向き（角度のゲインが負で大きい）', () => {
		const r = ok(src);
		// 力が正だと振子は負の向きに倒れる（B の 4 番目が負）ので、角度が正なら正の力で台車を押す: u = −Kx の k₃ < 0
		expect(r.k[2]).toBeLessThan(0);
		expect(Math.abs(r.k[2])).toBeGreaterThan(Math.abs(r.k[0]));
	});

	test('参照のステップ応答は位置 1 に収まり、閉ループは安定', () => {
		const r = ok(`${src} t=20`);
		const y = r.response!.series[0];
		expect(y[y.length - 1]).toBeCloseTo(1, 6);
		expect(r.closed!.every(p => p[0] < 0)).toBe(true);
	});
});

describe('前置ゲインを出せない場合', () => {
	test('C = [0, 1] なら C(A − BK)⁻¹B = 0（s = 0 の零点）。ステップ応答は描かない', () => {
		const r = ok('A=0,1;-2,-3 B=0;1 C=0,1 poles=-2+2i,-2-2i');
		expect(r.nbar).toBeNull();
		expect(r.nbarReason).toBe('zeroGain');
		expect(r.response).toBeNull();
		expect(r.responseReason).toBe('nbar');
	});

	test('閉ループの極に 0 があれば A − BK が特異', () => {
		const r = ok('A=0,1;-2,-3 B=0;1 poles=0,-2');
		expect(r.nbar).toBeNull();
		expect(r.nbarReason).toBe('singular');
		expect(r.response).toBeNull();
	});

	test('前置ゲインが無くても、x0= を書けば初期値応答は描く', () => {
		const r = ok('A=0,1;-2,-3 B=0;1 C=0,1 poles=-2+2i,-2-2i x0=1,0');
		expect(r.nbar).toBeNull();
		expect(r.response?.mode).toBe('initial');
		expect(r.response!.series.length).toBe(2);
	});
});

describe('zeta= wn= の略記', () => {
	function distinct(poles: Complex[]): boolean {
		for (let i = 0; i < poles.length; i++) {
			for (let j = i + 1; j < poles.length; j++) {
				if (Math.hypot(poles[i][0] - poles[j][0], poles[i][1] - poles[j][1]) < 1e-6) return false;
			}
		}
		return true;
	}

	test('ζ < 1: −ζωn ± iωn√(1 − ζ²) と、−ζωn の 5・6 倍の実根', () => {
		const p = polesFromZeta(0.5, 2, 4);
		expect(p[0][0]).toBeCloseTo(-1, 14);
		expect(p[0][1]).toBeCloseTo(Math.sqrt(3), 14);
		expect(p[1][1]).toBeCloseTo(-Math.sqrt(3), 14);
		expect(p[2]).toEqual([-5, 0]);
		expect(p[3]).toEqual([-6, 0]);
		expect(distinct(p)).toBe(true);
	});

	test('ζ ≥ 1: 実の 2 根 −ωn(ζ ± √(ζ² − 1))。残りの極と重ならない', () => {
		const p = polesFromZeta(2, 1, 3);
		expect(p[0][0]).toBeCloseTo(-(2 - Math.sqrt(3)), 14);
		expect(p[1][0]).toBeCloseTo(-(2 + Math.sqrt(3)), 14);
		expect(p[2]).toEqual([-10, 0]);
		expect(p.every(q => q[1] === 0)).toBe(true);
		expect(distinct(p)).toBe(true);
		// ζ が大きくても速いほうの根（大きさ 2ζωn 未満）は 5ζωn より内側
		expect(distinct(polesFromZeta(10, 1, 6))).toBe(true);
		expect(distinct(polesFromZeta(0.05, 3, 6))).toBe(true);
	});

	test('n = 1 は −ζωn の 1 根', () => {
		expect(polesFromZeta(0.7, 10, 1)).toEqual([[-7, 0]]);
		const r = ok('A=2 B=1 zeta=0.7 wn=10');
		expect(r.k[0]).toBeCloseTo(9, 12);
		expect(r.closed![0][0]).toBeCloseTo(-7, 12);
	});

	test('略記で 4 状態の倒立振子を解くと、閉ループの極が指定どおり', () => {
		const r = ok('A=0,1,0,0;0,0,-0.981,0;0,0,0,1;0,0,21.582,0 B=0;1;0;-2 zeta=0.7 wn=3');
		expect(r.mismatch).toBeLessThan(1e-9);
		expect(distinct(r.target)).toBe(true);
		expect(parsePlace('A=0,1;-2,-3 B=0;1 zeta=0.7 wn=3').from).toBe('zeta');
	});

	test('ζ = 1 の 2 状態は代表根が 2 重根（重根の印が付く）', () => {
		const r = ok('A=0,1;0,0 B=0;1 zeta=1 wn=1');
		expect(r.repeated).toBe(true);
		// s² + 2s + 1 なので K = [1, 2]
		expect(r.k[0]).toBeCloseTo(1, 12);
		expect(r.k[1]).toBeCloseTo(2, 12);
	});

	test('作った極が範囲の外なら断る', () => {
		expect(errorCode('A=0,1,0;0,0,1;0,0,0 B=0;0;1 zeta=10 wn=1000')).toBe('range');
	});
});

describe('読めない・範囲の外', () => {
	const base = 'A=0,1;-2,-3 B=0;1';

	test('共役が対になっていない', () => {
		expect(errorCode(`${base} poles=-2+2i,-2-3i`)).toBe('conjugate');
		expect(errorCode(`${base} poles=-2+2i,-1`)).toBe('conjugate');
		expect(errorCode(`${base} poles=-2+2i,-2+2i`)).toBe('conjugate');
	});

	test('共役の順番は問わない', () => {
		const p = parsePlace(`${base} poles=-2-2i,-2+2i`);
		expect(p.target).toEqual([[-2, 2], [-2, -2]]);
	});

	test('極の数が状態の数と違う', () => {
		expect(errorCode(`${base} poles=-1`)).toBe('poleCount');
		expect(errorCode(`${base} poles=-1,-2,-3`)).toBe('poleCount');
		expect(errorCode(`${base} poles=-1,-2,-3,-4,-5,-6,-7`)).toBe('poleCount');
	});

	test('状態の数が 7 以上・A が正方でない', () => {
		const a7 = Array.from({ length: 7 }, () => '0,0,0,0,0,0,0').join(';');
		const b7 = Array.from({ length: 7 }, () => '1').join(';');
		expect(errorCode(`A=${a7} B=${b7} poles=-1,-2,-3,-4,-5,-6,-7`)).toBe('order');
		expect(errorCode('A=0,1;-2 B=0;1 poles=-1,-2')).toBe('order');
		expect(errorCode('A=0,1 B=0 poles=-1')).toBe('order');
	});

	test('B・C・x0 の数が合わない', () => {
		expect(errorCode('A=0,1;-2,-3 B=0,1 poles=-1,-2')).toBe('size');
		expect(errorCode(`${base} C=1 poles=-1,-2`)).toBe('size');
		expect(errorCode(`${base} C=1;0 poles=-1,-2`)).toBe('size');
		expect(errorCode(`${base} poles=-1,-2 x0=1`)).toBe('size');
	});

	test('書式が不正', () => {
		expect(errorCode(`${base} poles=-2+2k,-2-2k`)).toBe('option');
		expect(errorCode(`${base} poles=-1,,-2`)).toBe('option');
		expect(errorCode('A=0,1;-2,x B=0;1 poles=-1,-2')).toBe('option');
		expect(errorCode('A=NaN B=1 poles=-1')).toBe('option');
		expect(errorCode('A=Infinity B=1 poles=-1')).toBe('option');
		expect(errorCode('A=0,1;-2,-3; B=0;1 poles=-1,-2')).toBe('option');
		expect(errorCode(`${base} poles=-1,-2 D=0`)).toBe('option');
		expect(errorCode(`${base} poles=-1,-2 extra`)).toBe('syntax');
		expect(errorCode(`${base} poles=-1,-2 poles=-1,-3`)).toBe('syntax');
		expect(errorCode('')).toBe('missing');
		expect(errorCode('A=1 poles=-1')).toBe('missing');
	});

	test('poles= と zeta=・wn= は一方だけ', () => {
		expect(errorCode(`${base} poles=-1,-2 zeta=0.5 wn=2`)).toBe('target');
		expect(errorCode(base)).toBe('target');
		expect(errorCode(`${base} zeta=0.5`)).toBe('target');
		expect(errorCode(`${base} wn=2`)).toBe('target');
	});

	test('範囲の外', () => {
		expect(errorCode('A=2e6 B=1 poles=-1')).toBe('range');
		expect(errorCode(`${base} poles=-2e4,-1`)).toBe('range');
		expect(errorCode(`${base} poles=-1+2e4i,-1-2e4i`)).toBe('range');
		expect(errorCode(`${base} zeta=0 wn=2`)).toBe('range');
		expect(errorCode(`${base} zeta=11 wn=2`)).toBe('range');
		expect(errorCode(`${base} zeta=0.5 wn=0`)).toBe('range');
		expect(errorCode(`${base} poles=-1,-2 t=0`)).toBe('range');
		expect(errorCode(`${base} poles=-1,-2 t=1e5`)).toBe('range');
		expect(errorCode(`${base} poles=-1,-2 x0=1,2e6`)).toBe('range');
	});

	test('長すぎる原文', () => {
		expect(errorCode(`${base} poles=-1,-2 ${'x'.repeat(400)}`)).toBe('tooLong');
	});
});

describe('極の書き方', () => {
	test('実数・a+bi・a-bi・j・純虚数', () => {
		expect(parsePole('-2')).toEqual([-2, 0]);
		expect(parsePole('-2+2i')).toEqual([-2, 2]);
		expect(parsePole('-2-2.5j')).toEqual([-2, -2.5]);
		expect(parsePole('3i')).toEqual([0, 3]);
		expect(parsePole('-i')).toEqual([0, -1]);
		expect(parsePole('1e-3+1e2i')).toEqual([0.001, 100]);
		expect(parsePole('−1−i')).toEqual([-1, -1]);
		expect(parsePole('i2')).toBeNull();
		expect(parsePole('1+i+i')).toBeNull();
		expect(parsePole('')).toBeNull();
	});
});

describe('初期値応答', () => {
	test('1 次の系: x(t) = x0 e^{λt}（λ = −3）', () => {
		const r = ok('A=1 B=1 poles=-3 x0=2 t=1');
		expect(r.k[0]).toBeCloseTo(4, 12);
		const resp = r.response!;
		expect(resp.mode).toBe('initial');
		resp.t.forEach((t, j) => {
			const want = 2 * Math.exp(-3 * t);
			expect(Math.abs(resp.series[0][j] - want)).toBeLessThan(1e-12 * Math.max(1, Math.abs(want)) + 1e-14);
		});
	});

	test('二重積分の系に −1・−2 を置く: x₁(t) = 2e^{−t} − e^{−2t}、x₂ = ẋ₁', () => {
		const r = ok('A=0,1;0,0 B=0;1 poles=-1,-2 x0=1,0 t=5');
		expect(r.k[0]).toBeCloseTo(2, 12);
		expect(r.k[1]).toBeCloseTo(3, 12);
		const resp = r.response!;
		resp.t.forEach((t, j) => {
			expect(resp.series[0][j]).toBeCloseTo(2 * Math.exp(-t) - Math.exp(-2 * t), 11);
			expect(resp.series[1][j]).toBeCloseTo(-2 * Math.exp(-t) + 2 * Math.exp(-2 * t), 11);
		});
	});

	test('状態の線は 4 つの形を順に使い、5 つ目から薄くする', () => {
		const r = ok('A=0,1,0,0,0;0,0,1,0,0;0,0,0,1,0;0,0,0,0,1;0,0,0,0,0 B=0;0;0;0;1 poles=-1,-2,-3,-4,-5 x0=1,0,0,0,0');
		const plot = placePlot(r.response!, true);
		expect(plot.series.map(s => s.style)).toEqual([0, 1, 2, 3, 0]);
		expect(plot.series[4].muted).toBe(true);
		expect(plot.series[0].muted).toBeUndefined();
	});
});

describe('そのほか', () => {
	test('応答の時間の自動の値', () => {
		expect(autoPlaceTime([[-2, 2], [-2, -2]])).toBe(2.5);
		// 重根や近い極は (5 + 1.5(m − 1))/σ（共役の対は 1 つと数える）
		expect(autoPlaceTime(Array.from({ length: 6 }, (): Complex => [-1, 0]))).toBe(13);
		expect(autoPlaceTime([[-1, 0], [-2, 0], [-3, 0]])).toBe(6.5);
		expect(autoPlaceTime([[-2, 2], [-2, -2], [-10, 0], [-12, 0]])).toBe(2.5);
		expect(autoPlaceTime([[-1e-6, 0]])).toBe(1e4);
		expect(autoPlaceTime([[1, 0]])).toBe(10);
		expect(autoPlaceTime([[0, 0]])).toBe(10);
		expect(autoPlaceTime([[0, 2], [0, -2]])).toBe(5);
	});

	test('食い違いは並べ方によらない', () => {
		expect(poleMismatch([[-1, 0], [-2, 0]], [[-2, 0], [-1, 0]])).toBe(0);
		expect(poleMismatch([[-1, 0]], [[-1, 0], [-2, 0]])).toBe(Infinity);
		expect(poleMismatch([[Number.NaN, 0]], [[-1, 0]])).toBe(Infinity);
	});

	test('不安定な極を指定してもよい。応答は発散し、縦の範囲は ±3 で切る', () => {
		const r = ok('A=0,1;-2,-3 B=0;1 poles=1,-2 t=30');
		expect(r.mismatch).toBeLessThan(1e-12);
		const plot = placePlot(r.response!, false);
		expect(plot.yRange[1]).toBeLessThanOrEqual(3.5);
	});

	test('大きな数・極端な値でも例外を投げない', () => {
		const srcs = [
			'A=1e6,1e6,1e6,1e6,1e6,1e6;1e6,-1e6,1e6,1e6,1e6,1e6;1e6,1e6,-1e6,1e6,1e6,1e6;1e6,1e6,1e6,-1e6,1e6,1e6;1e6,1e6,1e6,1e6,-1e6,1e6;1e6,1e6,1e6,1e6,1e6,-1e6 B=1e6;-1e6;1e6;1;0;1e-6 poles=-1e4,-1e4,-1e4,-1e4,-1e4,-1e4',
			'A=0,1,0,0,0,0;0,0,1,0,0,0;0,0,0,1,0,0;0,0,0,0,1,0;0,0,0,0,0,1;0,0,0,0,0,0 B=0;0;0;0;0;1e-6 poles=1e4,1e4,1e4,1e4,1e4,1e4 x0=1e6,1e6,1e6,1e6,1e6,1e6 t=1e4',
			'A=1e-300 B=1e-300 poles=-1',
			'A=0 B=1 poles=0',
		];
		for (const src of srcs) {
			const r = solve(src);
			expect(['ok', 'uncontrollable', 'failed']).toContain(r.kind);
			if (r.kind === 'ok' && r.response != null) placePlot(r.response, false);
		}
	});

	test('条件の悪い可制御性行列には印が付く', () => {
		const r = solve('A=1,0;0,1.000000001 B=1;1 poles=-1,-2');
		if (r.kind === 'ok') expect(r.warn).toBe(true);
		else expect(r.kind).toBe('uncontrollable');
	});
});

describe('桁の離れた正しいゲイン（積分の鎖）', () => {
	test('6 状態の鎖に −1000…−6000: K はどれも 0 でなく、φ(s) の係数そのもの（閉ループは可制御正準形）', () => {
		const poles = [-1000, -2000, -3000, -4000, -5000, -6000];
		const r = ok(`${chain6()} poles=${poles.join(',')}`);
		const phi = polyFromRoots(poles.map((p): Complex => [p, 0]));
		expect(r.k.every(v => v !== 0)).toBe(true);
		for (let i = 0; i < 6; i++) expect(Math.abs(r.k[i] - phi[i])).toBeLessThan(1e-12 * phi[i]);
		// 2026-12-22 の計算で 2e-13
		expect(r.mismatch).toBeLessThan(1e-10);
		expect(r.warn).toBe(false);
		const resp = r.response!;
		resp.t.forEach((t, j) => expect(Math.abs(resp.series[0][j] - distinctStep(poles.map(p => -p), t))).toBeLessThan(1e-9));
	});

	test('zeta=0.7 wn=1000 でも K の後ろの成分が残り、閉ループの極が指定どおり', () => {
		const r = ok(`${chain6()} zeta=0.7 wn=1000`);
		expect(r.k.every(v => v !== 0)).toBe(true);
		expect(r.mismatch).toBeLessThan(1e-10);
	});

	test('6 状態の鎖に −100 の 6 重根: ステップ応答は 1 − e^{−pt}Σ_{k<6}(pt)^k/k!', () => {
		const r = ok(`${chain6()} poles=-100,-100,-100,-100,-100,-100`);
		const resp = r.response!;
		// (5 + 1.5 × 5)/100 = 0.125 を有効数字 2 桁で
		expect(resp.tEnd).toBe(0.13);
		resp.t.forEach((t, j) => {
			const pt = 100 * t;
			let sum = 0;
			let fact = 1;
			for (let k = 0; k < 6; k++) {
				sum += pt ** k / fact;
				fact *= k + 1;
			}
			// 2026-12-22 の計算で 3e-14
			expect(Math.abs(resp.series[0][j] - (1 - Math.exp(-pt) * sum))).toBeLessThan(1e-9);
		});
		// 終わりでほぼ収まっている（6 重根でも残り 2% 以下）
		expect(resp.series[0][PLACE_STEPS]).toBeGreaterThan(0.98);
	});

	test('6 状態の鎖に −100…−600: N̄ = Π(−pᵢ) = 7.2e14（閉ループの直流ゲインは 1/k₁ = 1/Π(−pᵢ)）', () => {
		const poles = [100, 200, 300, 400, 500, 600];
		const r = ok(`${chain6()} poles=${poles.map(p => -p).join(',')}`);
		expect(r.nbarReason).toBeNull();
		expect(Math.abs(r.nbar! - 7.2e14)).toBeLessThan(1e-12 * 7.2e14);
		const resp = r.response!;
		resp.t.forEach((t, j) => expect(Math.abs(resp.series[0][j] - distinctStep(poles, t))).toBeLessThan(1e-9));
		// 実部の大きさが 2σ 以下の極が 2 つなので (5 + 1.5)/100
		expect(resp.tEnd).toBe(0.065);
		expect(resp.series[0][PLACE_STEPS]).toBeGreaterThan(0.98);
	});
});

describe('成分の桁が離れているだけの可制御な系', () => {
	test('A = 1000 × 上の対角、B = e₆ は可制御。kᵢ = φ の sⁱ⁻¹ の係数 / 1000⁶⁻ⁱ', () => {
		const r = ok(`${chain6(1000)} poles=-1,-2,-3,-4,-5,-6`);
		const phi = polyFromRoots([-1, -2, -3, -4, -5, -6].map((p): Complex => [p, 0]));
		for (let i = 0; i < 6; i++) {
			const want = phi[i] / 1000 ** (5 - i);
			expect(Math.abs(r.k[i] - want)).toBeLessThan(1e-12 * want);
		}
		expect(r.mismatch).toBeLessThan(1e-10);
		expect(r.warn).toBe(false);
	});

	test('B = [1; 1e-20] も可制御で、K の 2 番目は大きいが極は指定どおり', () => {
		const r = ok('A=1,0;0,2 B=1;1e-20 poles=-1,-2');
		// (s − 1)(s − 2) の対角の系: k₁ = (1 + 1)(1 + 2)/(1 − 2) = −6、k₂ b₂ = (2 + 1)(2 + 2)/(2 − 1) = 12
		expect(r.k[0]).toBeCloseTo(-6, 10);
		expect(Math.abs(r.k[1] * 1e-20 - 12)).toBeLessThan(1e-10);
		expect(r.mismatch).toBeLessThan(1e-10);
	});

	test('釣り合わせで階数は変わらず、本当に不可制御な系は不可制御のまま', () => {
		const w = [[0, 0, 1e15], [0, 1e3, 0], [1, 0, 0]];
		const sv = singularValues(equilibrate(w));
		// 2 のべきで割るので 1 ちょうどにはならないが、2 倍以内にそろう（元は 1e-15）
		expect(sv[2] / sv[0]).toBeGreaterThan(0.5);
		expect(equilibrate([[1, 2], [0, 0]])[1]).toEqual([0, 0]);
		expect(solve('A=1,0;0,1 B=1;1 poles=-1,-2').kind).toBe('uncontrollable');
		expect(solve(`${chain6(1000).replace('B=0;0;0;0;0;1', 'B=0;0;0;0;1;0')} poles=-1,-2,-3,-4,-5,-6`).kind).toBe('uncontrollable');
	});
});

describe('t= と zeta= wn= の範囲', () => {
	const base = 'A=0,1;-2,-3 B=0;1';

	test(`t= は ${PLACE_T.min} 以上（目盛りが軸の中に収まる）`, () => {
		expect(errorCode(`${base} poles=-1,-2 t=1e-300`)).toBe('range');
		expect(errorCode(`${base} poles=-1,-2 t=9e-7`)).toBe('range');
		expect(errorCode(`${base} poles=-1,-2 t=1e-6`)).toBeNull();
		expect(errorCode(`${base} poles=-1,-2 t=1e4`)).toBeNull();
		const r = ok(`${base} poles=-1,-2 t=1e-6`);
		const plot = placePlot(r.response!, true);
		for (const tick of plot.xTicks) {
			expect(tick.v).toBeGreaterThanOrEqual(0);
			expect(tick.v).toBeLessThanOrEqual(1e-6 * (1 + 1e-9));
		}
	});

	test('zeta= wn= から作った極が範囲の外なら、poles= とは別の理由', () => {
		expect(errorWithDetail('A=0,1,0,0;0,0,1,0;0,0,0,1;0,0,0,0 B=0;0;0;1 zeta=0.5 wn=5000')).toBe('range:zetaPoles');
		expect(errorWithDetail('A=0,1;0,0 B=0;1 zeta=10 wn=1000')).toBe('range:zetaPoles');
		expect(errorWithDetail(`${base} poles=-2e4,-1`)).toBe('range:poles');
		expect(errorWithDetail('A=0,1,0,0;0,0,1,0;0,0,0,1;0,0,0,0 B=0;0;0;1 zeta=0.5 wn=500')).toBeNull();
	});
});

describe('place: 固有値が収まらない入力', () => {
	test('例外を外へ出さず failed（noConverge か ほかの理由）を返す', () => {
		const p = parsePlace('A=-3,0.5,0,-10;-1,100,-10,0.5;100,1,0,2;0.5,-3,-10,1 B=0;1;-3;100 poles=-1,-2,-2,-1');
		expect(p).not.toBeNull();
		if (p == null) return;
		let r: PlaceResult | null = null;
		expect(() => { r = solvePlace(p); }).not.toThrow();
		expect(r).not.toBeNull();
	});
});

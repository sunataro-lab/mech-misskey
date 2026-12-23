/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[c2d]（伝達関数の離散化と z 平面）の計算の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import type { C2dInput, C2dResult } from '@/utility/c2d.js';
import type { TransferFunction } from '@/utility/control.js';
import { C2D_MAX_SAMPLES, parseC2d, solveC2d } from '@/utility/c2d.js';
import { polyRoots } from '@/utility/control.js';

function solveOk(source: string): C2dResult {
	const p = parseC2d(source);
	if (p.kind !== 'ok') throw new Error(`読めない: ${source} (${p.code})`);
	const s = solveC2d(p.input);
	if (s.kind !== 'ok') throw new Error(`解けない: ${source} (${s.reason})`);
	return s.result;
}

function expectPoly(actual: number[], expected: number[], digits = 12) {
	expect(actual.length).toBe(expected.length);
	expected.forEach((c, i) => expect(actual[i]).toBeCloseTo(c, digits));
}

/** 根の集合が同じか（順番を問わない） */
function expectRoots(actual: [number, number][], expected: [number, number][], tol = 1e-9) {
	expect(actual.length).toBe(expected.length);
	const rest = [...actual];
	for (const [er, ei] of expected) {
		const i = rest.findIndex(([r, im]) => Math.hypot(r - er, im - ei) < tol);
		expect(i, `根 ${er} + ${ei}j が見つからない（${JSON.stringify(actual)}）`).toBeGreaterThanOrEqual(0);
		rest.splice(i, 1);
	}
}

/** 複素数の e^{pT} */
function cexp([re, im]: [number, number], t: number): [number, number] {
	const m = Math.exp(re * t);
	return [m * Math.cos(im * t), m * Math.sin(im * t)];
}

/** Tustin の極の写り方 z = (1 + pT/2)/(1 − pT/2) */
function tustinMap([re, im]: [number, number], t: number): [number, number] {
	const ar = 1 + re * t / 2;
	const ai = im * t / 2;
	const br = 1 - re * t / 2;
	const bi = -im * t / 2;
	const d = br * br + bi * bi;
	return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d];
}

describe('読み取り', () => {
	test('式と T と method を読む（method の既定は zoh、T は大文字でも小文字でも）', () => {
		const a = parseC2d('1/(s+1) T=0.1');
		expect(a.kind).toBe('ok');
		if (a.kind === 'ok') {
			expect(a.input.t).toBe(0.1);
			expect(a.input.method).toBe('zoh');
		}
		const b = parseC2d('10/(s^2+2s+10) t=0.05 method=Tustin');
		expect(b.kind).toBe('ok');
		if (b.kind === 'ok') expect(b.input.method).toBe('tustin');
		// 空白を含む式
		expect(parseC2d('1 / (s + 1) T=1e-3').kind).toBe('ok');
	});

	test('分子の次数が分母より高いものは improper で断る', () => {
		expect(parseC2d('(s^2+1)/(s+1) T=0.1')).toEqual({ kind: 'error', code: 'improper' });
		expect(parseC2d('s T=0.1')).toEqual({ kind: 'error', code: 'improper' });
	});

	test('T が無い・0・負・範囲の外は period で断る', () => {
		for (const src of ['1/(s+1)', '1/(s+1) T=0', '1/(s+1) T=-0.1', '1/(s+1) T=1e5', '1/(s+1) T=1e-7']) {
			expect(parseC2d(src), src).toEqual({ kind: 'error', code: 'period' });
		}
		expect(parseC2d('1/(s+1) T=1e-6').kind).toBe('ok');
		expect(parseC2d('1/(s+1) T=1e4').kind).toBe('ok');
	});

	test('method が zoh・tustin でなければ method、2 回書くと invalid', () => {
		expect(parseC2d('1/(s+1) T=0.1 method=euler')).toEqual({ kind: 'error', code: 'method' });
		expect(parseC2d('1/(s+1) T=0.1 method=zoh method=tustin')).toEqual({ kind: 'error', code: 'invalid' });
	});

	test('分母の次数が 1〜6 でなければ order', () => {
		expect(parseC2d('5 T=0.1')).toEqual({ kind: 'error', code: 'order' });
		expect(parseC2d('1/(s+1)^7 T=0.1')).toEqual({ kind: 'error', code: 'order' });
		expect(parseC2d('1/(s+1)^11 T=0.1')).toEqual({ kind: 'error', code: 'order' });
		expect(parseC2d('1/(s+1)^6 T=0.1').kind).toBe('ok');
	});

	test('読めないもの・長すぎるもの・知らない引数で例外を投げない', () => {
		for (const src of ['', ' ', 'T=0.1', '1/(s+1 T=0.1', '1/(s+1) T=abc', '1/(s+1) T=NaN', '1/(s+1) T=Infinity', '1/(s+1) k=2 T=0.1', '1/(s+1) T=0.1 T=0.2', 'method=zoh']) {
			const p = parseC2d(src);
			expect(p.kind, src).toBe('error');
		}
		expect(parseC2d(`1/(s+1) T=0.1 ${' '.repeat(400)}`)).toEqual({ kind: 'error', code: 'tooLong' });
		expect(parseC2d('1/0 T=0.1').kind).toBe('error');
	});
});

describe('零次ホールド（ZOH）', () => {
	test('1 次遅れ 1/(s+a) は (1 − e^{−aT}) / (a (z − e^{−aT}))', () => {
		for (const [a, t] of [[1, 0.1], [2, 0.05], [0.5, 1]]) {
			const r = solveOk(`1/(s+${a}) T=${t}`);
			const e = Math.exp(-a * t);
			expectPoly(r.gz.den, [-e, 1]);
			expectPoly(r.gz.num, [(1 - e) / a]);
		}
	});

	test('2 次の系の極は e^{pT}', () => {
		const t = 0.05;
		const r = solveOk(`10/(s^2+2s+10) T=${t}`);
		expectRoots(r.poles, [cexp([-1, 3], t), cexp([-1, -3], t)]);
		expect(r.stability).toBe('stable');
	});

	test('3 次の系の極は e^{pT}', () => {
		const t = 0.2;
		const r = solveOk(`6/((s+1)(s+2)(s+3)) T=${t}`);
		expectRoots(r.poles, [[Math.exp(-t), 0], [Math.exp(-2 * t), 0], [Math.exp(-3 * t), 0]], 1e-8);
	});

	test('零点は e^{zT} で写らない: 1/(s+1)² には連続の零点が無いのに、離散には零点が 1 つ出る', () => {
		const t = 0.5;
		const r = solveOk(`1/(s+1)^2 T=${t}`);
		expect(r.zeros.length).toBe(1);
		// 解析解: G(z) = ((1 − e^{−T} − T e^{−T}) z + (e^{−2T} − e^{−T} + T e^{−T})) / (z − e^{−T})²
		const e = Math.exp(-t);
		const b1 = 1 - e - t * e;
		const b0 = e * e - e + t * e;
		expect(r.zeros[0][0]).toBeCloseTo(-b0 / b1, 10);
		expect(r.zeros[0][1]).toBe(0);
		// 単位円の中の負の実軸の上（サンプリング零点）
		expect(r.zeros[0][0]).toBeLessThan(0);
		expect(r.zeros[0][0]).toBeGreaterThan(-1);
	});

	// 自己整合の試験: 連続の線も離散のサンプルも同じ expm（lti.ts）から出しているので、expm 自体の誤りはここでは拾えない。
	// expm の正しさは解析解との比べ（1 次遅れ・極の位置・下の速い極の試験）と mech-14-lti.test.ts で見る
	test('離散のステップ応答の各サンプルは、連続のステップ応答のその時刻の値と一致する（自己整合）', () => {
		for (const [expr, t] of [['10/(s^2+2s+10)', 0.05], ['1/(s+1)^2', 0.3], ['(s+2)/((s+1)(s+3))', 0.2], ['(2s+1)/(s+1)', 0.1]] as const) {
			const src = `${expr} T=${t}`;
			const r = solveOk(src);
			const step = r.step!;
			expect(step, src).not.toBeNull();
			for (let k = 0; k < step.samples.length; k++) {
				const tk = k * t;
				const i = step.continuous.findIndex(([x]) => Math.abs(x - tk) < 1e-9 * Math.max(1, tk));
				expect(i, `${src} の k=${k}`).toBeGreaterThanOrEqual(0);
				expect(step.samples[k]).toBeCloseTo(step.continuous[i][1], 9);
			}
		}
	});

	test('階段は各サンプルの値を次のサンプルまで横に伸ばした形', () => {
		const r = solveOk('1/(s+1) T=0.5');
		const step = r.step!;
		expect(step.stairs[0]).toEqual([0, step.samples[0]]);
		expect(step.stairs[1]).toEqual([0.5, step.samples[0]]);
		expect(step.stairs[2]).toEqual([0.5, step.samples[1]]);
		expect(step.stairs.at(-1)![0]).toBeCloseTo(step.tEnd, 12);
	});
});

describe('双一次変換（Tustin）', () => {
	test('1/(s+1) は T (z + 1) / ((2 + T) z − (2 − T))', () => {
		for (const t of [0.1, 0.5, 2]) {
			const r = solveOk(`1/(s+1) T=${t} method=tustin`);
			expectPoly(r.gz.den, [-(2 - t) / (2 + t), 1]);
			expectPoly(r.gz.num, [t / (2 + t), t / (2 + t)]);
		}
	});

	test('極は z = (1 + pT/2)/(1 − pT/2)', () => {
		const t = 0.05;
		const r = solveOk(`10/(s^2+2s+10) T=${t} method=tustin`);
		expectRoots(r.poles, [tustinMap([-1, 3], t), tustinMap([-1, -3], t)]);
		const r3 = solveOk('6/((s+1)(s+2)(s+3)) T=0.2 method=tustin');
		expectRoots(r3.poles, [tustinMap([-1, 0], 0.2), tustinMap([-2, 0], 0.2), tustinMap([-3, 0], 0.2)], 1e-8);
		// 零点は −1 に分母と分子の次数の差だけ並ぶ
		expect(r3.zeros.length).toBe(3);
		for (const z of r3.zeros) expect(Math.hypot(z[0] + 1, z[1])).toBeLessThan(1e-4);
	});

	test('s = 2/T に極があると分母の最高次の係数が 0 になる。例外を投げず tustinPole を返す', () => {
		for (const src of ['1/(s-20) T=0.1 method=tustin', '1/((s-20)(s+1)) T=0.1 method=tustin', '1/(s-6.666666666666667) T=0.3 method=tustin']) {
			const p = parseC2d(src);
			expect(p.kind, src).toBe('ok');
			if (p.kind !== 'ok') continue;
			expect(solveC2d(p.input), src).toEqual({ kind: 'none', reason: 'tustinPole' });
		}
		// ZOH なら同じ系も解ける（z = e^{2} の不安定な極）
		const r = solveOk('1/(s-20) T=0.1');
		expect(r.poles[0][0]).toBeCloseTo(Math.exp(2), 10);
		expect(r.stability).toBe('unstable');
	});
});

describe('直流ゲイン・安定性', () => {
	test('直流ゲインは ZOH・Tustin とも連続の G(0) と同じ', () => {
		for (const [src, dc] of [['10/(s^2+2s+10)', 1], ['(s+2)/((s+1)(s+3))', 2 / 3], ['(2s+1)/(s+1)', 1], ['5/((s+1)(s^2+s+4))', 1.25], ['1/(s-2)', -0.5]] as const) {
			for (const m of ['zoh', 'tustin']) {
				const r = solveOk(`${src} T=0.1 method=${m}`);
				expect(r.dcContinuous).toBeCloseTo(dc, 12);
				expect(r.dcDiscrete, `${src} ${m}`).toBeCloseTo(dc, 9);
			}
		}
	});

	test('原点に極があれば直流ゲインは出さず、安定限界（重根なら不安定）', () => {
		const r = solveOk('1/(s(s+1)) T=0.1');
		expect(r.dcContinuous).toBeNull();
		expect(r.dcDiscrete).toBeNull();
		expect(r.stability).toBe('marginal');
		// z = 1 の極
		expect(r.poles.some(([re, im]) => Math.abs(re - 1) < 1e-9 && im === 0)).toBe(true);
		expect(solveOk('1/s^2 T=0.1').stability).toBe('unstable');
		expect(solveOk('1/(s^2+4) T=0.1 method=tustin').stability).toBe('marginal');
	});

	test('極が全部単位円の中なら stable', () => {
		const r = solveOk('10/(s^2+2s+10) T=0.05 method=tustin');
		expect(r.stability).toBe('stable');
		expect(r.poles.every(([re, im]) => Math.hypot(re, im) < 1)).toBe(true);
	});

	test('z 平面の図の範囲に単位円が入る', () => {
		const r = solveOk('1/(s+1) T=0.1');
		expect(r.bounds.x[0]).toBeLessThan(-1);
		expect(r.bounds.x[1]).toBeGreaterThan(1);
		expect(r.bounds.y[0]).toBeLessThan(-1);
		expect(r.bounds.y[1]).toBeGreaterThan(1);
		expect(r.outside).toBe(false);
		// 遠い極は図の外
		expect(solveOk('1/(s-20) T=0.1').outside).toBe(true);
	});
});

describe('範囲と上限', () => {
	test('e^{pT} があふれるときは overflow', () => {
		const p = parseC2d('1/(s-1) T=1000');
		expect(p.kind).toBe('ok');
		if (p.kind === 'ok') expect(solveC2d(p.input)).toEqual({ kind: 'none', reason: 'overflow' });
	});

	test('速く減衰する極（Re(p) T が −700 より小さい）は解ける', () => {
		const r = solveOk('1/(s+100) T=10');
		expect(r.poles[0][0]).toBeCloseTo(0, 12);
		expect(r.dcDiscrete).toBeCloseTo(0.01, 9);
	});

	test('T が極の速さに比べて小さすぎて桁落ちするときは precision', () => {
		const p = parseC2d('1/(s+1)^3 T=1e-6');
		expect(p.kind).toBe('ok');
		if (p.kind === 'ok') expect(solveC2d(p.input)).toEqual({ kind: 'none', reason: 'precision' });
		// 1 次なら同じ T でも解ける
		expect(solveOk('1/(s+1) T=1e-6').poles[0][0]).toBeCloseTo(Math.exp(-1e-6), 14);
	});

	test('サンプルの数が上限を超えるときは、ステップ応答を描かずに理由を返す', () => {
		const r = solveOk('1/(s+1) T=0.001');
		expect(r.step).toBeNull();
		expect(r.stepSkipped!.need).toBeGreaterThan(C2D_MAX_SAMPLES);
		// それでも G(z) は出る
		expect(r.poles.length).toBe(1);
	});

	test('T が応答の時間より長くても、サンプルは 10 個以上描く', () => {
		const r = solveOk('1/(s+1) T=100');
		expect(r.step!.samples.length).toBe(11);
	});

	test('原点だけに極がある 1/s も描ける', () => {
		const r = solveOk('1/s T=0.1');
		expect(r.step).not.toBeNull();
		// 1/s の ZOH は T/(z − 1)。ステップ応答は kT
		expect(r.step!.samples[10]).toBeCloseTo(1, 12);
	});

	test('連続が不安定でも描き、数を返さなくなった点で打ち切る', () => {
		const r = solveOk('1/(s-1) T=0.5');
		expect(r.stability).toBe('unstable');
		expect(r.step).not.toBeNull();
		expect(r.step!.samples.every(Number.isFinite)).toBe(true);
	});

	test('6 次の系を ZOH・Tustin で解く（直流ゲインと極の数）', () => {
		for (const m of ['zoh', 'tustin']) {
			const r = solveOk(`720/((s+1)(s+2)(s+3)(s+4)(s+5)(s+6)) T=0.1 method=${m}`);
			expect(r.poles.length).toBe(6);
			expect(r.dcDiscrete).toBeCloseTo(1, 8);
			expect(r.stability).toBe('stable');
		}
	});

	test('分子が 0 でも例外を投げない', () => {
		const r = solveOk('0/(s+1) T=0.1');
		expect(r.zeros).toEqual([]);
		expect(r.dcDiscrete).toBe(0);
	});

	test('離散の分母は最高次の係数が 1', () => {
		const r = solveOk('3/(2s^2+3s+1) T=0.2 method=tustin');
		expect(r.gz.den.at(-1)).toBe(1);
		expect(polyRoots(r.gz.den).length).toBe(2);
	});
});

function solveRaw(source: string) {
	const p = parseC2d(source);
	if (p.kind !== 'ok') throw new Error(`読めない: ${source} (${p.code})`);
	return solveC2d(p.input);
}

/** z の極の大きさの最大 */
function maxAbs(roots: [number, number][]): number {
	return Math.max(...roots.map(([re, im]) => Math.hypot(re, im)));
}

describe('速い極・高次の系（係数の桁が離れたもの）', () => {
	test('1/(s+1000)^4 T=0.01 と 1/(s+100)^6 T=1e-3 は安定と出て、z の極の大きさは e^{−pT} に近い', () => {
		for (const [src, p, t, tol] of [['1/(s+1000)^4', 1000, 0.01, 1e-2], ['1/(s+100)^6', 100, 1e-3, 1e-2]] as const) {
			const r = solveOk(`${src} T=${t}`);
			expect(r.stability, src).toBe('stable');
			const e = Math.exp(-p * t);
			for (const z of r.poles) expect(Math.abs(Math.log(Math.hypot(z[0], z[1]) / e)), src).toBeLessThan(tol);
			expect(maxAbs(r.poles)).toBeLessThan(1);
			expect(r.dcDiscrete! / r.dcContinuous! - 1).toBeLessThan(1e-6);
			expect(r.step!.samples.every(Number.isFinite)).toBe(true);
		}
	});

	test('1/(s+1000)^6 は連続の極の根が散っても右半面に出ず、ZOH・Tustin とも安定', () => {
		for (const m of ['zoh', 'tustin']) {
			const r = solveOk(`1/(s+1000)^6 T=1e-3 method=${m}`);
			expect(r.stability, m).toBe('stable');
			expect(maxAbs(r.poles), m).toBeLessThan(1);
		}
		// ZOH の極は e^{−1} のそば
		expect(Math.abs(Math.log(maxAbs(solveOk('1/(s+1000)^6 T=1e-3').poles) / Math.exp(-1)))).toBeLessThan(0.1);
	});

	test('多重根の根が収束しきらないときも、同伴行列の固有値で求め直す（(s+100)^6 の極は −100 のそば）', () => {
		// 安定性は連続の極で決めるので、根が 25% ずれると確かめの e^{max Re(p) T} もずれていた
		const r = solveOk('1/(s+100)^6 T=0.01 method=tustin');
		expect(r.stability).toBe('stable');
		const expected = (1 - 100 * 0.01 / 2) / (1 + 100 * 0.01 / 2);
		for (const z of r.poles) expect(Math.abs(Math.hypot(z[0], z[1]) - expected)).toBeLessThan(0.01);
	});
});

describe('解いたあとの確かめ・桁落ちの見積もり', () => {
	test('原点のそばに写る重根は、根が散っても差が 1e-3 以下なら通す（係数は正しい）', () => {
		// 1/(s+1)^6 T=10・1/(s+1000)^6 T=0.01: e^{−10} = 4.5e-5 の 6 重根。根は 45% ほど散るが、大きさの差は 1e-3 よりずっと小さい
		for (const src of ['1/(s+1)^6 T=10', '1/(s+1000)^6 T=0.01']) {
			const r = solveOk(src);
			expect(r.stability).toBe('stable');
			expect(maxAbs(r.poles)).toBeLessThan(1e-3);
		}
		// 6 次でも、散りが小さいものは通す
		expect(solveOk('1/(s+1)^6 T=0.1').stability).toBe('stable');
		expect(solveOk('1/(s+1)^6 T=1').stability).toBe('stable');
		// 定数の係数がサブノーマルになるもの（根の尺度合わせがあふれる）も数を返す
		for (const src of ['1/(s+1)^5 T=150', '1/(s+1)^6 T=200']) expect(solveRaw(src).kind, src).not.toBe('none');
	});

	test('極が全部原点のそばに写るとき（e^{pT} が 1e-30 より小さい）は、z の極が原点のそばにあることだけを見る', () => {
		const r = solveOk('1/(s+100)^2 T=5');
		expect(maxAbs(r.poles)).toBeLessThan(1e-30);
		expect(r.dcDiscrete).toBeCloseTo(1e-4, 12);
	});

	test('桁落ちの見積もりは n ε / Π min(1, |p T|): 24/((s+1)(s+2)(s+3)(s+4)) T=1e-3 は解け、直流ゲインの誤差は 1e-4 より小さい', () => {
		const r = solveOk('24/((s+1)(s+2)(s+3)(s+4)) T=1e-3');
		expect(r.dcContinuous).toBe(1);
		expect(Math.abs(r.dcDiscrete! - 1)).toBeLessThan(1e-4);
		// T をさらに小さくすると断る
		expect(solveRaw('24/((s+1)(s+2)(s+3)(s+4)) T=1e-4')).toEqual({ kind: 'none', reason: 'precision' });
	});
});

describe('z = 1 の離散の極', () => {
	const w = (t: number) => (2 * Math.PI / t) ** 2;

	test('虚軸の上の極の ωT が 2π の整数倍なら、ZOH の極が z = 1 に重なるので離散の直流ゲインは出さない', () => {
		for (const t of [0.1, 0.3]) {
			for (const src of [`1/(s^2+${w(t)}) T=${t}`, `1/((s+1)(s^2+${w(t)})) T=${t}`, `1/(s^2+${4 * w(t)}) T=${t}`]) {
				const r = solveOk(src);
				expect(r.dcContinuous, src).not.toBeNull();
				expect(r.dcDiscrete, src).toBeNull();
				expect(r.stability, src).toBe('marginal');
			}
		}
	});

	test('ωT が 2π の整数倍のごく近く（相対 1e-6 以内）でも出さない（G(1) は 0/0 に近く、桁が合わない）', () => {
		// (20π)² = 3947.8417…。直す前は 0.0005055 を出していた（連続は 0.0005066）
		const r = solveOk('1/((s+0.5)(s^2+3947.84)) T=0.1');
		expect(r.dcContinuous).toBeCloseTo(1 / (0.5 * 3947.84), 12);
		expect(r.dcDiscrete).toBeNull();
	});

	test('Tustin では z = 1 に写るのは s = 0 だけなので、同じ系でも離散の直流ゲインを出す', () => {
		const t = 0.1;
		const r = solveOk(`1/(s^2+${w(t)}) T=${t} method=tustin`);
		expect(r.dcDiscrete).toBeCloseTo(1 / w(t), 12);
	});

	test('ωT が 2π の整数倍から離れていれば出す', () => {
		const t = 0.1;
		const r = solveOk(`1/(s^2+${w(t) * 1.21}) T=${t}`);
		expect(r.dcDiscrete! / r.dcContinuous! - 1).toBeLessThan(1e-9);
	});
});

describe('想定外の例外', () => {
	test('ControlError 以外の例外は failed にする（overflow と言わない）。NaN の係数も failed', () => {
		const bad = { tf: { num: [1] } as unknown as TransferFunction, t: 0.1, method: 'zoh' } satisfies C2dInput;
		expect(solveC2d(bad)).toEqual({ kind: 'none', reason: 'failed' });
		expect(solveC2d({ tf: { num: [1], den: [Number.NaN, 1] }, t: 0.1, method: 'zoh' })).toEqual({ kind: 'none', reason: 'failed' });
	});
});

describe('極の重複度は s 平面で決める', () => {
	const groups = (src: string) => solveOk(src).poleGroups.map(g => ({ re: g.re, im: g.im, count: g.count }));

	test.each(['zoh', 'tustin'])('%s: 1 のそばに集まる別々の極を、重根にまとめない', (method) => {
		const g = groups(`1/((s+1)(s+1.2)(s+1.4)(s+1.6)(s+1.8)(s+2)) T=0.02 method=${method}`);
		expect(g.map(x => x.count)).toEqual([1, 1, 1, 1, 1, 1]);
		const map = method === 'zoh' ? cexp : tustinMap;
		[1, 1.2, 1.4, 1.6, 1.8, 2].forEach((p, i) => expect(g[i].re).toBeCloseTo(map([-p, 0], 0.02)[0], 6));
	});

	test('3 重根は、T が大きくても割れない', () => {
		const g = groups('1/(s+3)^3 T=1');
		expect(g).toHaveLength(1);
		expect(g[0].count).toBe(3);
		expect(g[0].im).toBe(0);
		expect(g[0].re).toBeCloseTo(Math.exp(-3), 6);
	});

	test('共役の組は 1 つの群で、虚部は正。折り返して実軸に乗ると実数の重根になる', () => {
		const t = 0.1;
		const [re, im] = cexp([-1, 3], t);
		const g = groups(`10/(s^2+2s+10) T=${t}`);
		expect(g).toHaveLength(1);
		expect(g[0].count).toBe(2);
		expect(g[0].re).toBeCloseTo(re, 9);
		expect(g[0].im).toBeCloseTo(im, 9);
		// ωT = 3.5 rad は負の側に写るが、組なので正の側で表す
		const h = groups(`10/(s^2+2s+10) T=${3.5 / 3}`);
		expect(h).toHaveLength(1);
		expect(h[0].im).toBeGreaterThan(0);
		// ωT = π
		const k = groups(`10/(s^2+2s+10) T=${Math.PI / 3}`);
		expect(k).toHaveLength(1);
		expect(k[0].im).toBe(0);
		expect(k[0].count).toBe(2);
		expect(k[0].re).toBeCloseTo(-Math.exp(-Math.PI / 3), 9);
	});

	test.each([
		['1/((s+2)(s+5)) T=1', 1],
		['1/((s+20)(s+3)) T=0.1', 1],
		['1/(s+10)^2 T=0.2', 2],
		['1/(s+10)^3 T=0.2', 3],
		['1/(s+10)^6 T=0.2', 6],
	])('双一次: s = −2/T の極は、ちょうど z = 0 に出す（%s）', (src, count) => {
		const at0 = groups(`${src} method=tustin`).filter(g => Math.hypot(g.re, g.im) < 0.01);
		expect(at0).toEqual([{ re: 0, im: 0, count }]);
	});

	test('近いだけの別々の極は足さず、折り返しで重なった組は足す', () => {
		expect(groups('1/(s(s+0.0005)) T=1e-6').map(g => g.count)).toEqual([1, 1]);
		// ω = 1 と ω = 1 + 2π/T（T = 1）
		const w = 1 + 2 * Math.PI;
		const g = groups(`1/((s^2+1)(s^2+${w * w})) T=1`);
		expect(g).toHaveLength(1);
		expect(g[0].count).toBe(4);
	});
});

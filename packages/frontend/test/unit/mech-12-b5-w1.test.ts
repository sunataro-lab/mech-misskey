/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の mech.12（2026.12.0-mech.5）で直した、制御・機構・振動・計測の軽微の指摘の試験

import { describe, expect, test } from 'vitest';
import type { Complex } from '@/utility/control.js';
import { autoFrequencyRange, autoTimeSpan, bode, mulPoly, parseTransferFunction, polyRoots, stepResponse } from '@/utility/control.js';
import { groupRoots, hasRepeatedAxisRoot, nyquist, poleZero } from '@/utility/control-complex.js';
import { stepTicks } from '@/utility/control-plot.js';
import { parseCam, solveCam } from '@/utility/cam.js';
import { PENDULUM_LIMITS, initialState, parsePendulum, stepPendulum } from '@/utility/pendulum.js';
import { dpendStepSize, energyDPend, energyDrift, initialDPend, parseDPend, stepDPend } from '@/utility/double-pendulum.js';
import { solveLinkage, solveNearby } from '@/utility/linkage.js';
import { computeFft, parseFft } from '@/utility/fft.js';
import { denHartog, parseVib2, vib2Response } from '@/utility/vibration.js';
import { symmetricEigen } from '@/utility/mech-linear.js';
import { gearDims, parseGear } from '@/utility/gear.js';
import type { LinkageParams } from '@@/js/mfm-extra.js';

const poles = (src: string) => poleZero(parseTransferFunction(src)).poleGroups;
const near = (a: number, b: number, rel: number) => Math.abs(a - b) <= rel * Math.abs(b);

describe('伝達関数の根のまとめ方', () => {
	test('桁の違う根があっても、小さい根どうしをまとめず、原点に寄せない', () => {
		const r = poleZero(parseTransferFunction('1/((s+0.005)(s+0.01)(s+10000))'));
		expect(r.stability).toBe('stable');
		expect(r.poleGroups.map(g => g.count)).toEqual([1, 1, 1]);
		[-0.005, -0.01, -10000].forEach((v, i) => expect(near(r.poleGroups[i].re, v, 1e-9)).toBe(true));
		// 遠い速い極があっても、減衰の小さい極の ζ が 0 にならない
		const g = poles('1/((s^2+0.002s+1)(s+100000))');
		expect(g[0].zeta).toBeCloseTo(0.001, 9);
		expect(g[0].side).toBe('left');
	});

	test('実数の 3 重根から 8 重根までが、1 つの実数の群になる', () => {
		for (const [src, re, m] of [
			['1/(s+2)^3', -2, 3], ['1/(s+2)^4', -2, 4], ['1/(s+1)^5', -1, 5], ['1/(s+1)^6', -1, 6], ['1/(s+1)^8', -1, 8],
			['1/((s+2)^4(s+5000))', -2, 4], ['1/((s+1000)^4(s^2+0.02s+1))', -1000, 4], ['1/((s+0.01)^3(s+1000))', -0.01, 3],
		] as const) {
			const g = poles(src).filter(e => e.count === m);
			expect(g.length, src).toBe(1);
			expect(g[0].im, src).toBe(0);
			expect(near(g[0].re, re, 1e-3), src).toBe(true);
		}
	});

	test('複素の 2 重根・3 重根は、共役の組の 1 つの群になる', () => {
		for (const m of [2, 3]) {
			const g = poles(`1/(s^2+2s+10)^${m}`);
			expect(g.length).toBe(1);
			expect(g[0].count).toBe(2 * m);
			expect(near(g[0].im, 3, 1e-4) && near(g[0].re, -1, 1e-4)).toBe(true);
		}
	});

	test('どの根も一覧から消えない（共役の写しがそろっていない根の並びでも）', () => {
		const lists: Complex[][] = [
			[[-2, 1e-9], [-2, -3e-9], [-2, -1e-9]],
			[[-2, -1e-4], [-2.0001, 0.5e-4], [-1.9999, -0.2e-4], [-2, -0.4e-4]],
			[[-1, 3], [-1.1, -3], [-5, 0]],
			[[-1, -3]],
		];
		for (const l of lists) expect(groupRoots(l).reduce((s, g) => s + g.count, 0)).toBe(l.length);
	});

	test('桁の離れた高い次数の式でも根が求まる（前は係数の積があふれた）', () => {
		// (s² + 41.24s + 6080.7)⁴(s + 16.56)(s + 0.0182)
		let p = mulPoly([16.56, 1], [0.0182, 1]);
		for (let i = 0; i < 4; i++) p = mulPoly(p, [6080.7, 41.24, 1]);
		const g = groupRoots(polyRoots(p));
		expect(g.map(e => e.count)).toEqual([1, 1, 8]);
		expect(near(g[0].re, -0.0182, 1e-6) && near(g[1].re, -16.56, 1e-6)).toBe(true);
		expect(near(g[2].wn!, Math.sqrt(6080.7), 1e-3)).toBe(true);
	});

	test('虚軸の上の重根は、割れても不安定。近いだけの単根は安定限界', () => {
		for (const src of ['1/(s^2+1)^2', '1/(s^2+1)^3', '1/s^3']) {
			const r = poleZero(parseTransferFunction(src));
			expect(r.stability, src).toBe('unstable');
			expect(r.poleGroups.map(g => g.side), src).toEqual(['axis']);
		}
		expect(hasRepeatedAxisRoot([[0, 1], [0, -1], [0, 1.0005], [0, -1.0005]])).toBe(false);
	});
});

describe('ボード線図とナイキスト線図の標本', () => {
	const b = (src: string) => {
		const tf = parseTransferFunction(src);
		return bode(tf, autoFrequencyRange(tf));
	};

	test('減衰の小さい 2 次系の山の高さが 1/(2ζ√(1−ζ²)) になる', () => {
		for (const zeta of [0.1, 0.01, 0.001, 0.0002]) {
			const r = b(`100/(s^2+${20 * zeta}s+100)`);
			const want = -20 * Math.log10(2 * zeta * Math.sqrt(1 - zeta * zeta));
			expect(Math.max(...r.points.map(p => p.gainDb))).toBeCloseTo(want, 2);
			expect(r.peak!.db).toBeCloseTo(want, 2);
			expect(near(r.peak!.w, 10 * Math.sqrt(1 - 2 * zeta * zeta), 1e-2)).toBe(true);
			for (let i = 1; i < r.points.length; i++) expect(r.points[i].w).toBeGreaterThan(r.points[i - 1].w);
		}
	});

	test('減衰の小さい零点の谷も、ζ = 0.001 で 20log10(2ζ) まで下がる', () => {
		const r = b('s^2+0.002s+1');
		expect(Math.min(...r.points.map(p => p.gainDb))).toBeCloseTo(20 * Math.log10(0.002), 2);
	});

	test('山の無いものは null、虚軸の上の極は ∞', () => {
		expect(b('1/(s+1)').peak).toBeNull();
		expect(b('1/(s^2+1.5s+1)').peak).toBeNull();
		expect(b('3').peak).toBeNull();
		expect(b('1/(s^2+4)').peak).toEqual({ w: 2, db: Infinity });
	});

	test('ナイキスト線図は共振の円がなめらかで、直径が 1/(2ζ) になる', () => {
		const tf = parseTransferFunction('1/(s^2+0.002s+1)');
		const { points } = nyquist(tf, [-3, 3]);
		// 共振の近くでは G ≈ −j/(2ζ)·1/(1 + j(ω − ωd)/σ)。中心 −j/(4ζ)、半径 1/(4ζ) の円
		expect(Math.max(...points.map(([, y]) => -y))).toBeCloseTo(500, 1);
		const angles = points.filter(([x, y]) => Math.hypot(x, y) > 50).map(([x, y]) => Math.atan2(y + 250, x));
		expect(angles.length).toBeGreaterThan(30);
		for (let i = 1; i < angles.length; i++) {
			const d = Math.atan2(Math.sin(angles[i] - angles[i - 1]), Math.cos(angles[i] - angles[i - 1]));
			expect(Math.abs(d)).toBeLessThan(Math.PI / 12);
		}
	});

	test('交差が 2 つ以上あるときは、0 dB・0° にいちばん近い余裕を出す', () => {
		// |1 − ω² + 0.002jω| = 0.1 の 2 つの交差のうち、共振のあとの ω ≈ √1.1 で余裕は atan(0.002ω/0.1) ≈ 1.2°
		const r = b('0.1/(s^2+0.002s+1)');
		expect(r.phaseMargin!.w).toBeCloseTo(Math.sqrt(1.1), 4);
		expect(r.phaseMargin!.deg).toBeCloseTo(Math.atan(0.02 * Math.sqrt(1.1)) * 180 / Math.PI, 3);
	});

	test('減衰 0 の極で位相が −180° をまたぐと、ゲイン余裕は −∞（s³+s²+s+1+K は K > 0 で不安定）', () => {
		const r = b('1/((s^2+1)(s+1))');
		expect(r.gainMargin!.db).toBe(-Infinity);
		expect(r.gainMargin!.w).toBeCloseTo(1, 9);
	});

	test('閉ループの極が虚軸の上にあるときは、−1 を囲む回数を出さない', () => {
		// 閉ループの分母は (s + 3)(s² + 2) と (s + 6)(s² + 11)
		for (const src of ['6/(s(s+1)(s+2))', '60/((s+1)(s+2)(s+3))']) {
			const r = nyquist(parseTransferFunction(src), [-3, 3]);
			expect(r.closedAxis).toBe(2);
			expect(r.closedRight).toBe(0);
			expect(r.closedAxisRepeated).toBe(false);
			expect(r.encirclements).toBeNull();
		}
	});

	test('目盛りは 45° と 20 dB の倍数', () => {
		expect(stepTicks(-270, 0, 45).map(t => t.v)).toEqual([-270, -225, -180, -135, -90, -45, 0]);
		expect(stepTicks(-450, 0, 45).map(t => t.v)).toEqual([-450, -360, -270, -180, -90, 0]);
		expect(stepTicks(-60, 40, 20).map(t => t.label)).toEqual(['-60', '-40', '-20', '0', '20', '40']);
		expect(stepTicks(-200, 60, 20).map(t => t.v)).toEqual([-200, -160, -120, -80, -40, 0, 40]);
	});

	test('ζ = 0.01 の行き過ぎ量は exp(−πζ/√(1−ζ²)) = 96.9%', () => {
		const tf = parseTransferFunction('1/(s^2+0.02s+1)');
		expect(stepResponse(tf, autoTimeSpan(tf)).overshoot).toBeCloseTo(100 * Math.exp(-Math.PI * 0.01 / Math.sqrt(1 - 0.0001)), 1);
	});
});

describe('板カムの狭い上がり・下がり', () => {
	const cross = (a: number[], b: number[], q: number[]) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);

	test('輪郭は交差せず、辺の途中もローラーに食い込まず、点の間が空かない', () => {
		for (const src of [
			'uniform rise=0.5', 'uniform rise=1 top=0 fall=1', 'uniform rise=1 top=20 fall=1', 'uniform rise=0.01 top=30 fall=0.01',
			'cycloid rise=1 top=20 fall=1', 'cycloid rise=0.3 top=60 fall=100', 'poly5 rise=0.04 top=67 fall=0.08 rr=6.7 h=9.7',
			'harmonic rise=2.7 top=4.3 fall=0.1 rb=77 rr=8.9 h=1.3 e=4.9',
		]) {
			const c = parseCam(src)!;
			const r = solveCam(c);
			const o = r.outline;
			const n = o.length;
			let crossings = 0;
			let gap = Infinity;
			let longest = 0;
			for (let i = 0; i < n; i++) {
				const a = o[i];
				const b = o[(i + 1) % n];
				longest = Math.max(longest, Math.hypot(a[0] - b[0], a[1] - b[1]));
				for (const p of r.points) gap = Math.min(gap, Math.hypot((a[0] + b[0]) / 2 - p.pitch[0], (a[1] + b[1]) / 2 - p.pitch[1]));
				for (let j = i + 2; j < n; j++) {
					if (i === 0 && j === n - 1) continue;
					const p = o[j];
					const q = o[(j + 1) % n];
					if (cross(a, b, p) * cross(a, b, q) < -1e-12 && cross(p, q, a) * cross(p, q, b) < -1e-12) crossings++;
				}
			}
			expect(crossings, src).toBe(0);
			expect(gap, src).toBeGreaterThan(c.rr * 0.99);
			expect(longest, src).toBeLessThan(2);
		}
	});

	test('付け根が両側から削られて切り離された山は描かない', () => {
		// 上の休み 20° の山は、付け根の幅が半径 50 mm で約 17 mm。両側から半径 10 mm のローラーが 10 mm ずつ削る
		const o = solveCam(parseCam('uniform h=20 rise=1 top=20 fall=1 rb=40 rr=10')!).outline;
		expect(Math.max(...o.map(p => Math.hypot(...p)))).toBeLessThan(50);
		// 30° なら付け根が残り、山の上（半径 60 mm）まである
		const w = solveCam(parseCam('uniform h=20 rise=1 top=30 fall=1 rb=40 rr=10')!).outline;
		expect(Math.max(...w.map(p => Math.hypot(...p)))).toBeCloseTo(60, 1);
	});

	test('1° の区間でも最大の速度と加速度を取りこぼさない（サイクロイドは 2h/β と 2πh/β²）', () => {
		const r = solveCam(parseCam('cycloid h=20 rise=1 top=60 fall=100')!);
		const beta = Math.PI / 180;
		expect(near(r.vMax, 2 * 20 / beta, 1e-3)).toBe(true);
		expect(near(r.aMax, 2 * Math.PI * 20 / beta ** 2, 1e-2)).toBe(true);
	});
});

describe('倒立振子の Kd', () => {
	test('Kd を上限まで上げても、力が 1 ステップごとに正負に振れない', () => {
		const p = parsePendulum(`kp=1000 kd=${PENDULUM_LIMITS.kd[1]} angle=1 fmax=1000`)!;
		let s = initialState(p.angle);
		let flips = 0;
		let last = 0;
		for (let i = 0; i < 480; i++) {
			const r = stepPendulum(s, p, p.fmax, 1 / 240);
			if (r.force * last < 0) flips++;
			last = r.force;
			s = r.state;
		}
		expect(flips).toBeLessThanOrEqual(1);
		// Kd が大きいので θ̇ ≈ −(Kp/Kd)θ でゆっくり戻る（2 秒で e⁻² 倍。重力の分 (M + m)g/Kd だけ遅い）
		expect(s.theta / (Math.PI / 180)).toBeCloseTo(Math.exp(-2 * (1000 - 1.1 * 9.81) / 1000), 2);
	});
});

describe('二重振り子の刻み', () => {
	test('既定は 1/480 秒で、√(l/g) に比例する', () => {
		expect(dpendStepSize(parseDPend('')!)).toBeCloseTo(1 / 480, 12);
		expect(dpendStepSize(parseDPend('l1=0.01 l2=0.01')!)).toBeCloseTo(1 / 4800, 12);
		expect(dpendStepSize(parseDPend('l1=4 l2=4')!)).toBeCloseTo(1 / 240, 12);
		expect(dpendStepSize(parseDPend('l1=100 l2=100')!)).toBeCloseTo(1 / 120, 12);
	});

	test('腕の長さや質量の比が違っても、周期の数が同じならエネルギーのずれは小さい', () => {
		for (const src of ['', 'l1=0.01 l2=0.01', 'l1=1 l2=0.02', 'l1=50 l2=50', 'm1=0.05 m2=1', 'th1=90 th2=90']) {
			const p = parseDPend(src)!;
			let s = initialDPend(p);
			const e0 = energyDPend(p, s);
			const dt = dpendStepSize(p);
			for (let i = 0; i < 4800; i++) s = stepDPend(p, s, dt);
			expect(Math.abs(energyDrift(p, energyDPend(p, s), e0)), src).toBeLessThan(1e-3);
		}
	});
});

describe('リンク機構の解けない角', () => {
	test('A が O4 に重なる角だけ組み立てられないものは、すぐ隣の姿勢を返す', () => {
		// 中間節と従動節の長さがごくわずかに違うので、θ = 0 では三角形ができない
		const p = { ground: 100, crank: 100, coupler: 120, rocker: 120.0001, point: null } as LinkageParams;
		expect(solveLinkage(p, 0, 1)).toBeNull();
		const pose = solveNearby(p, 0, 1)!;
		expect(Math.hypot(pose.a[0] - pose.b[0], pose.a[1] - pose.b[1])).toBeCloseTo(120, 9);
		expect(Math.hypot(pose.b[0] - 100, pose.b[1])).toBeCloseTo(120.0001, 9);
		expect(solveNearby({ ...p, rocker: 90 }, 0, 1)).toBeNull();
	});
});

describe('FFT の点の数', () => {
	test('周波数の刻みは fs/n、使った値の数は data と n の小さい方', () => {
		const long = computeFft(parseFft(`data=${Array.from({ length: 20 }, (_, i) => i % 2).join(',')} fs=100 n=16`)!);
		expect(long.used).toBe(16);
		expect(long.df).toBeCloseTo(100 / 16, 12);
		const short = computeFft(parseFft('data=0,1,0,-1,0 fs=16')!);
		expect(short.used).toBe(5);
		expect(short.df).toBeCloseTo(1, 12);
	});
});

describe('教科書の値との突き合わせ', () => {
	test('動吸振器: 最適な同調と c2 で、2 つの定点の高さがそろって √(1 + 2/μ) になり、それがほぼ最大', () => {
		const p = parseVib2('m1=1 k1=100 m2=0.05')!;
		const d = denHartog(p);
		const tuned = { ...p, k2: d.k2Opt, c2: d.c2Opt };
		const height = Math.sqrt(1 + 2 / d.mu);
		// 定点の振動数 g² = (1 ∓ √(μ/(2 + μ)))/(1 + μ)。高さは c2 によらない
		for (const sign of [-1, 1]) {
			const w = 10 * Math.sqrt((1 + sign * Math.sqrt(d.mu / (2 + d.mu))) / (1 + d.mu));
			expect(vib2Response(tuned, w)).toBeCloseTo(height, 6);
			expect(vib2Response({ ...tuned, c2: 3 * d.c2Opt }, w)).toBeCloseTo(height, 6);
		}
		let max = 0;
		for (let w = 5; w < 15; w += 0.01) max = Math.max(max, vib2Response(tuned, w));
		expect(max).toBeGreaterThanOrEqual(height * 0.9999);
		expect(max).toBeLessThan(height * 1.01);
	});

	test('対称行列の固有値: 対角に比べてとても小さい成分も効く（[[1, ε], [ε, 1]] は 1 ± ε）', () => {
		const { values } = symmetricEigen([[1, 1e-9], [1e-9, 1]]);
		expect((values[0] - 1) / 1e-9).toBeCloseTo(-1, 5);
		expect((values[1] - 1) / 1e-9).toBeCloseTo(1, 5);
	});

	test('歯車の頂げき: 転位の和が 0 なら 0.25m のまま、x = 1, 1 なら歯先が当たる', () => {
		const zero = gearDims(parseGear('m2 z20 z40 x=0.3,-0.3')!).pair!;
		expect(zero.a).toBeCloseTo(60, 9);
		expect(zero.clearance[0]).toBeCloseTo(0.5, 9);
		expect(zero.clearance[1]).toBeCloseTo(0.5, 9);
		// inv αw = 2 tan 20°·2/60 + inv 20° から αw = 27.1931°、a = 60 cos 20°/cos αw = 63.3877 mm、c = a − 24 − 39.5
		const one = gearDims(parseGear('m2 z20 z40 x=1,1')!).pair!;
		expect(one.operatingAngle).toBeCloseTo(27.1931, 4);
		expect(one.a).toBeCloseTo(63.3877, 4);
		expect(one.clearance[0]).toBeCloseTo(-0.1123, 4);
	});
});

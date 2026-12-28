/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の解き方（dyn-solver.ts）。期待値は、教科書の式の手計算か、ここに別に書いた 4 次のルンゲ・クッタ法から取る

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { DynBody, DynDoc, DynPin, DynRod, DynSpring, Vec } from '@/utility/dyn-model.js';
import { emptyDyn, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import { rotateBy } from '@/utility/dyn-geometry.js';
import { DYN_SAMPLES } from '@/utility/dyn-samples.js';
import { DynSim, dynProblems } from '@/utility/dyn-solver.js';

const G = 9.8;
const H = 1 / 960;

const body = (id: string, o: Partial<DynBody> = {}): DynBody => ({ id, shape: { kind: 'circle', r: 0.1 }, x: 0, y: 0, c: 1, s: 0, vx: 0, vy: 0, w: 0, m: 1, fixed: false, mu: 0.5, e: 0, color: 0, ...o });
const doc = (o: Partial<DynDoc>): DynDoc => ({ ...emptyDyn(), g: [0, -G], ...o });
const ground = (x: number, y: number) => ({ body: null, x, y });
const on = (id: string, x = 0, y = 0) => ({ body: id, x, y });
const spring = (id: string, a: DynSpring['a'], b: DynSpring['b'], k: number, c: number, L0: number): DynSpring => ({ id, a, b, k, c, L0 });
const rod = (id: string, a: DynRod['a'], b: DynRod['b'], L: number): DynRod => ({ id, a, b, L });
const pin = (id: string, a: DynPin['a'], b: DynPin['b'], motor: DynPin['motor'] = null): DynPin => ({ id, a, b, motor });
const floor = (o: Partial<DynBody> = {}): DynBody => body('floor', { shape: { kind: 'box', w: 40, h: 1 }, y: -0.5, fixed: true, ...o });

function run(d: DynDoc, seconds: number, each?: (sim: DynSim) => void): DynSim {
	expect(dynProblems(d)).toEqual([]);
	const sim = new DynSim(d);
	for (let i = 0; i < Math.round(seconds * 60); i++) {
		sim.step();
		each?.(sim);
	}
	expect(sim.status).toBe('ok');
	return sim;
}

/** 値が下から上へ 0 を横切る時刻（1 コマの中は、値と速さを使った 3 次の補間） */
function crossings(d: DynDoc, seconds: number, value: (sim: DynSim) => [number, number]): number[] {
	const sim = new DynSim(d);
	const out: number[] = [];
	let [p, dp] = value(sim);
	while (sim.t < seconds) {
		const t0 = sim.t;
		sim.step();
		const [q, dq] = value(sim);
		if (p < 0 && q >= 0) {
			const T = sim.t - t0;
			let lo = 0;
			let hi = 1;
			for (let i = 0; i < 60; i++) {
				const u = (lo + hi) / 2;
				const f = (1 + 2 * u) * (1 - u) ** 2 * p + u * (1 - u) ** 2 * T * dp + u * u * (3 - 2 * u) * q + u * u * (u - 1) * T * dq;
				if (f < 0) lo = u;
				else hi = u;
			}
			out.push(t0 + lo * T);
		}
		p = q;
		dp = dq;
	}
	return out;
}

const period = (times: number[]): number => (times[times.length - 1] - times[0]) / (times.length - 1);
const rel = (a: number, b: number): number => Math.abs(a / b - 1);

/** 4 次のルンゲ・クッタ法（1 歩 1e-4 秒） */
function rk4(y0: number[], f: (y: number[]) => number[], seconds: number): number[] {
	const n = Math.round(seconds * 1e4);
	const h = seconds / n;
	let y = y0;
	const add = (a: number[], b: number[], k: number) => a.map((v, i) => v + k * b[i]);
	for (let i = 0; i < n; i++) {
		const k1 = f(y);
		const k2 = f(add(y, k1, h / 2));
		const k3 = f(add(y, k2, h / 2));
		const k4 = f(add(y, k3, h));
		y = y.map((v, j) => v + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
	}
	return y;
}

describe('自由な運動', () => {
	test('自由落下の位置と速さ', () => {
		const sim = run(doc({ bodies: [body('a', { y: 10, vx: 2 })] }), 1);
		const b = sim.body(0);
		expect(b.y).toBeCloseTo(10 - G / 2, 9);
		expect(b.vy).toBeCloseTo(-G, 9);
		expect(b.x).toBeCloseTo(2, 9);
		expect(b.ay).toBeCloseTo(-G, 9);
		expect(sim.t).toBeCloseTo(1, 12);
	});

	test('重心を外れた力で、回りながら進む', () => {
		// 2 kg、1 × 1 m の板（I = 1/3）の (0, -0.5) を x の向きに 4 N で押す: a = 2、α = 4·0.5/I = 6
		const d = doc({ g: [0, 0], bodies: [body('a', { m: 2, shape: { kind: 'box', w: 1, h: 1 } })], forces: [{ id: 'f', body: 'a', x: 0, y: -0.5, fx: 4, fy: 0, follow: false }] });
		const b = run(d, 1 / 60).body(0);
		expect(b.vx).toBeCloseTo(2 / 60, 9);
		expect(rel(b.w, 6 / 60)).toBeLessThan(1e-5);
		// 一緒に回る力は、物体から見ていつも同じ向き: 力の大きさ 4 の推力で、回らない物体はまっすぐ進む
		const s = Math.SQRT1_2;
		const f = run(doc({ g: [0, 0], bodies: [body('a', { m: 2, c: s, s })], forces: [{ id: 'f', body: 'a', x: 0, y: 0, fx: 4, fy: 0, follow: true }] }), 1).body(0);
		expect(f.x).toBeCloseTo(s, 9);
		expect(f.y).toBeCloseTo(s, 9);
	});

	test('運動量と角運動量が保たれる（ばね・棒・ピン・衝突・摩擦があっても）', () => {
		const bodies = [
			body('a', { shape: { kind: 'box', w: 0.4, h: 0.3 }, x: -2, y: 0.05, vx: 5, w: 3, m: 2, e: 0.5 }),
			body('b', { x: 0, vx: -2, vy: 0.3, e: 0.5 }),
			body('c', { x: 0.5, m: 3 }),
			body('d', { x: 0.5, y: 0.7 }),
			body('e', { shape: { kind: 'box', w: 0.6, h: 0.1 }, x: 0.9, y: 0.7 }),
		];
		const d = doc({
			g: [0, 0], bodies,
			springs: [spring('s', on('b'), on('d'), 80, 1, 0.6)],
			rods: [rod('r', on('b'), on('c'), 0.5)],
			pins: [pin('p', on('d', 0.1), on('e', -0.3))],
		});
		const inertia = [2 * (0.16 + 0.09) / 12, 0.005, 0.015, 0.005, (0.36 + 0.01) / 12];
		const total = (sim: DynSim) => {
			let px = 0;
			let py = 0;
			let l = 0;
			bodies.forEach(({ m }, i) => {
				const b = sim.body(i);
				px += m * b.vx;
				py += m * b.vy;
				l += m * (b.x * b.vy - b.y * b.vx) + inertia[i] * b.w;
			});
			return [px, py, l];
		};
		const before = total(new DynSim(d));
		let hit = false;
		const after = total(run(d, 5, sim => {
			hit ||= sim.body(0).vx < 4;
		}));
		expect(hit).toBe(true);
		expect(after[0]).toBeCloseTo(before[0], 9);
		expect(after[1]).toBeCloseTo(before[1], 9);
		expect(after[2]).toBeCloseTo(before[2], 2);
	});
});

describe('ばねとダンパ', () => {
	test.each([10, 60, 144])('単振動の周期 2π√(m/k)（ω = %d rad/s）', omega => {
		const d = doc({ g: [0, 0], bodies: [body('m', { x: 1.1, m: 2 })], springs: [spring('k', ground(0, 0), on('m'), 2 * omega * omega, 0, 1)] });
		expect(omega * H).toBeLessThanOrEqual(0.15);
		// 速い振動は 1 コマに何回も揺れるので、位相の進みで比べる
		const sim = run(d, 1);
		const b = sim.body(0);
		const phase = Math.atan2(-b.vx / omega, b.x - 1);
		const turns = Math.round((omega - phase) / (2 * Math.PI));
		expect(rel(phase + 2 * Math.PI * turns, omega)).toBeLessThan(1e-3);
	});

	test('減衰振動の対数減衰率と周期', () => {
		// δ = c·T/(2m)、T = 2π/√(k/m − (c/2m)²)
		const c = 0.5;
		const T = 2 * Math.PI / Math.sqrt(100 - (c / 2) ** 2);
		const d = doc({ g: [0, 0], bodies: [body('m', { x: 1.1 })], springs: [spring('k', ground(0, 0), on('m'), 100, c, 1)] });
		const peaks: number[] = [];
		const times = crossings(d, 8, sim => {
			const b = sim.body(0);
			return [-b.vx, -b.ax];
		});
		expect(rel(period(times), T)).toBeLessThan(1e-3);
		let past = [0.1, 0.1];
		run(d, 8, sim => {
			const x = sim.body(0).x - 1;
			const [a, b] = past;
			// 山の高さは 3 点を通る放物線で読む
			if (b > a && b > x && b > 0) peaks.push(b + (x - a) ** 2 / (8 * (2 * b - a - x)));
			past = [b, x];
		});
		expect(rel(Math.log(peaks[0] / peaks[10]) / 10, c * T / 2)).toBeLessThan(3e-3);
	});

	test('とても強いダンパでも発散しない', () => {
		const d = doc({
			bodies: [body('m', { x: 1, m: 0.001 }), body('n', { x: 2 })],
			springs: [spring('a', ground(0, 0), on('m'), 0, 1e6, 1), spring('b', on('n', 0, 0.1), on('m'), 0, 1e6, 1)],
		});
		let high = -Infinity;
		run(d, 5, sim => {
			high = Math.max(high, sim.energy().total);
		});
		expect(high).toBeLessThanOrEqual(1e-9);
	});

	test('2 自由度の固有振動数', () => {
		// 質量 1・2 kg、ばね 30・10・50 N/m。ω² は (40 − ω²)(60 − 2ω²) = 100 の根
		const roots = [35 - Math.sqrt(75), 35 + Math.sqrt(75)];
		for (const q of roots) expect((40 - q) * (60 - 2 * q)).toBeCloseTo(100, 9);
		for (const q of roots) {
			const ratio = (40 - q) / 10;
			const d = doc({
				g: [0, 0],
				bodies: [body('a', { x: 1 + 0.1 }), body('b', { x: 2 + 0.1 * ratio, m: 2 })],
				springs: [spring('1', ground(0, 0), on('a'), 30, 0, 1), spring('2', on('a'), on('b'), 10, 0, 1), spring('3', on('b'), ground(3, 0), 50, 0, 1)],
			});
			expect(rel(period(crossings(d, 20, sim => [sim.body(0).x - 1, sim.body(0).vx])), 2 * Math.PI / Math.sqrt(q))).toBeLessThan(1e-3);
		}
	});

	test('ばねの力の読み', () => {
		const sim = new DynSim(doc({ bodies: [body('m', { y: -1.5, vy: -2 })], springs: [spring('k', ground(0, 0), on('m', 0, 0.1), 40, 3, 1)] }));
		const s = sim.springState(0);
		expect(s.length).toBeCloseTo(1.4, 12);
		expect(s.force).toBeCloseTo(40 * 0.4 + 3 * 2, 12);
		expect(sim.energy().spring).toBeCloseTo(40 * 0.4 ** 2 / 2, 12);
	});
});

describe('棒とピン', () => {
	const pendulum = (angle: number) => doc({ bodies: [body('m', { x: Math.sin(angle), y: -Math.cos(angle) })], rods: [rod('r', ground(0, 0), on('m'), 1)] });

	test.each([
		// K(k) は算術幾何平均で π/(2·M(1, cos(θ/2)))。90° のとき T/T0 = 1.18034
		[1, 1.0000190],
		[90, 1.1803406],
		[150, 1.7622037],
	])('振り子の周期（振れ %d°）', (deg, factor) => {
		const angle = deg * Math.PI / 180;
		let a = 1;
		let b = Math.cos(angle / 2);
		for (let i = 0; i < 20; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
		expect(1 / a).toBeCloseTo(factor, 6);
		const T = 2 * Math.PI / Math.sqrt(G) / a;
		expect(rel(period(crossings(pendulum(angle), 20, sim => [sim.body(0).x, sim.body(0).vx])), T)).toBeLessThan(1e-3);
	});

	test('端をピンで留めた棒（I = mL²/3）の周期と、支える力', () => {
		const [c, s] = [Math.cos(-Math.PI / 2 + 0.02), Math.sin(-Math.PI / 2 + 0.02)];
		const L = 0.8;
		const d = doc({ bodies: [body('b', { m: 3, shape: { kind: 'box', w: L, h: 0.01 }, x: c * L / 2, y: s * L / 2, c, s })], pins: [pin('p', ground(0, 0), on('b', -L / 2))] });
		const T = 2 * Math.PI * Math.sqrt((L * L + 0.0001) / 12 + L * L / 4) / Math.sqrt(G * L / 2);
		expect(rel(period(crossings(d, 20, sim => [sim.body(0).x, sim.body(0).vx])), T)).toBeLessThan(1e-3);
		const rest = doc({ bodies: [body('b', { m: 3, y: -0.4 })], pins: [pin('p', ground(0, 0), on('b', 0, 0.4))], rods: [] });
		expect(run(rest, 1).jointState('pin', 0).force).toBeCloseTo(3 * G, 6);
		const hang = run(doc({ bodies: [body('b', { m: 3, y: -1 })], rods: [rod('r', ground(0, 0), on('b'), 1)] }), 1);
		expect(hang.jointState('rod', 0).force).toBeCloseTo(3 * G, 6);
	});

	test('二重振り子の軌跡が、別に解いた運動方程式と合う', () => {
		// 質点 2 つ（1 kg・2 kg）、長さ 1 m・0.7 m。角度は真下から
		const [m1, m2, l1, l2] = [1, 2, 1, 0.7];
		const f = ([a, b, p, q]: number[]): number[] => {
			const D = a - b;
			const den = 2 * m1 + m2 - m2 * Math.cos(2 * D);
			return [
				p, q,
				(-G * (2 * m1 + m2) * Math.sin(a) - m2 * G * Math.sin(a - 2 * b) - 2 * Math.sin(D) * m2 * (q * q * l2 + p * p * l1 * Math.cos(D))) / (l1 * den),
				2 * Math.sin(D) * (p * p * l1 * (m1 + m2) + G * (m1 + m2) * Math.cos(a) + q * q * l2 * m2 * Math.cos(D)) / (l2 * den),
			];
		};
		const [a0, b0] = [1.2, 2];
		const x1 = l1 * Math.sin(a0);
		const y1 = -l1 * Math.cos(a0);
		const d = doc({
			bodies: [body('a', { m: m1, x: x1, y: y1 }), body('b', { m: m2, x: x1 + l2 * Math.sin(b0), y: y1 - l2 * Math.cos(b0) })],
			rods: [rod('1', ground(0, 0), on('a'), l1), rod('2', on('a'), on('b'), l2)],
		});
		for (const t of [1, 3]) {
			const [a, b] = rk4([a0, b0, 0, 0], f, t);
			const p = run(d, t).body(1);
			expect(p.x).toBeCloseTo(l1 * Math.sin(a) + l2 * Math.sin(b), 2);
			expect(p.y).toBeCloseTo(-l1 * Math.cos(a) - l2 * Math.cos(b), 2);
		}
	});

	test('モーターは上限のトルクで加速し、決めた速さで回る', () => {
		const I = (0.16 + 0.01) / 12;
		for (const w of [10, 200]) {
			const d = doc({ g: [0, 0], bodies: [body('m', { shape: { kind: 'box', w: 0.4, h: 0.1 } })], pins: [pin('p', ground(0, 0), on('m'), { w, T: 1 })] });
			const first = run(d, 1 / 60);
			expect(first.body(0).w).toBeCloseTo(Math.min(w, 1 / I / 60), 6);
			if (w === 200) expect(first.jointState('pin', 0).torque).toBeCloseTo(1, 9);
			// 加速に w·I/T 秒かかる
			const sim = run(d, 10);
			expect(sim.body(0).w).toBeCloseTo(w, 9);
			expect(sim.body(0).turn).toBeCloseTo(w * 10 - w * w * I / 2, 6);
			// 向きの組が、回した角度と合っている
			const { c, s, turn } = sim.body(0);
			expect(c).toBeCloseTo(Math.cos(turn), 8);
			expect(s).toBeCloseTo(Math.sin(turn), 8);
		}
	});

	test('3,000 rpm で 60 秒回しても、向きが遅れない', () => {
		const step = 100 * Math.PI * H;
		let c = 1;
		let s = 0;
		for (let i = 0; i < 57600; i++) [c, s] = rotateBy(c, s, step);
		// 3,000 回転ちょうどで元に戻る
		expect(c).toBeCloseTo(1, 12);
		expect(Math.abs(s)).toBeLessThan(1e-8);
	});

	test('伸びきった 3 本の板・余分な棒のある形・長い鎖でも壊れない', () => {
		const bar = (i: number) => body(`t${i}`, { shape: { kind: 'box', w: 1, h: 0.02 }, x: 0.5 + i });
		const taut = doc({ bodies: [0, 1, 2].map(bar), pins: [0, 1, 2, 3].map(i => pin(`p${i}`, i > 0 ? on(`t${i - 1}`, 0.5) : ground(0, 0), i < 3 ? on(`t${i}`, -0.5) : ground(3, 0))) });
		const sim = run(taut, 10);
		expect(Math.abs(sim.body(1).y)).toBeLessThan(0.01);

		// 4 点を 6 本の棒で結んだ枠（1 本多い）を 1 点でつるす
		const p: Vec[] = [[0, 0], [1, 0], [0.5, 0.8], [1.5, 0.8]];
		const edges = [[0, 1], [1, 2], [2, 0], [1, 3], [2, 3], [0, 3]];
		const frame = doc({
			bodies: p.map(([x, y], i) => body(`v${i}`, { x, y, shape: { kind: 'circle', r: 0.05 } })),
			rods: [...edges.map(([i, j], k) => rod(`e${k}`, on(`v${i}`), on(`v${j}`), Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]))), rod('h', ground(0, 1), on('v0'), 1)],
		});
		energyCheck(frame, 20);

		// 水平から放した 20 個の鎖（先が鞭のように振れる）。衝突でエネルギーは減るが、増えない
		const chain = doc({ bodies: Array.from({ length: 20 }, (_, i) => body(`c${i}`, { m: 0.1, shape: { kind: 'circle', r: 0.01 }, x: 0.2 * (i + 1) })), rods: Array.from({ length: 20 }, (_, i) => rod(`j${i}`, i > 0 ? on(`c${i - 1}`) : ground(0, 0), on(`c${i}`), 0.2)) });
		let high = -Infinity;
		run(chain, 20, v => {
			high = Math.max(high, v.energy().total);
		});
		// 位置エネルギーの幅は 0.1·9.8·0.2·(1 + … + 20) = 41 J
		expect(high).toBeLessThan(0.05);
	});
});

/** エネルギーのずれ（いちばん大きい運動エネルギーに比べて 1% 以内）と、棒・ピンのずれ（0.1% 以内） */
function energyCheck(d: DynDoc, seconds: number): void {
	const start = new DynSim(d).energy().total;
	let off = 0;
	let kinetic = 0;
	let gap = 0;
	run(d, seconds, sim => {
		const e = sim.energy();
		off = Math.max(off, Math.abs(e.total - start));
		kinetic = Math.max(kinetic, e.kinetic);
		gap = Math.max(gap, jointGap(d, sim));
	});
	expect(off / kinetic).toBeLessThan(0.01);
	expect(gap).toBeLessThan(0.001);
}

/** 棒の長さのずれ（長さに比べて）と、ピンのずれ（取り付けた物体の腕の長さに比べて）の最大 */
function jointGap(d: DynDoc, sim: DynSim): number {
	let gap = 0;
	d.rods.forEach((r, i) => {
		const j = sim.jointState('rod', i);
		gap = Math.max(gap, Math.abs(Math.hypot(j.bx - j.ax, j.by - j.ay) / r.L - 1));
	});
	d.pins.forEach((p, i) => {
		const j = sim.jointState('pin', i);
		const arm = Math.max(...[p.a, p.b].filter(v => v.body != null).map(v => Math.hypot(v.x, v.y)), 0.1);
		gap = Math.max(gap, Math.hypot(j.bx - j.ax, j.by - j.ay) / arm);
	});
	return gap;
}

describe('60 秒でのエネルギーのずれと、棒・ピンのずれ', () => {
	test.each(['mass', 'coupled', 'pendulum', 'cradle'] as const)('見本 %s', key => {
		const d = DYN_SAMPLES.find(v => v.key === key)!.make();
		energyCheck(d, 60);
	});

	test.each([30, 90, 120, 170])('二重振り子（%d° から）', deg => {
		const a = deg * Math.PI / 180;
		const [x, y] = [Math.sin(a), -Math.cos(a)];
		energyCheck(doc({ bodies: [body('p', { x, y }), body('q', { x: 2 * x, y: 2 * y })], rods: [rod('1', ground(0, 0), on('p'), 1), rod('2', on('p'), on('q'), 1)] }), 60);
	});

	test('ピンでつないだ 2 本の板', () => {
		const shape = { kind: 'box' as const, w: 1, h: 0.1 };
		energyCheck(doc({ bodies: [body('p', { shape, x: 0.5 }), body('q', { shape, x: 1.5 })], pins: [pin('1', ground(0, 0), on('p', -0.5)), pin('2', on('p', 0.5), on('q', -0.5))] }), 60);
	});

	test('はね返り係数 1 の床で跳ね続ける球', () => {
		energyCheck(doc({ bodies: [floor({ e: 1 }), body('b', { y: 2.1, e: 1 })] }), 60);
	});
});

describe('接触', () => {
	test('斜面は tan⁻¹μ で滑り出す', () => {
		const mu = 0.5;
		const slide = (tan: number, m: number): number => {
			const c = 1 / Math.sqrt(1 + tan * tan);
			const s = tan * c;
			const d = doc({ bodies: [floor({ c, s, x: 0.5 * s, y: -0.5 * c, mu }), body('b', { m, shape: { kind: 'box', w: 0.4, h: 0.2 }, c, s, x: -0.1 * s, y: 0.1 * c, mu })] });
			const b = run(d, 1).body(1);
			return Math.hypot(b.x + 0.1 * s, b.y - 0.1 * c);
		};
		expect(slide(0.99 * mu, 1)).toBeLessThan(1e-9);
		expect(slide(1.01 * mu, 1)).toBeGreaterThan(0.01);
		// 加速度 g(sinθ − μcosθ)。質量によらない
		for (const m of [0.1, 50]) {
			const tan = 0.8;
			const c = 1 / Math.sqrt(1 + tan * tan);
			expect(rel(slide(tan, m), G * (tan * c - mu * c) / 2)).toBeLessThan(1e-4);
		}
	});

	test('2 つの物体の摩擦係数は相乗平均', () => {
		// v²/(2μg) で止まる
		const d = doc({ bodies: [floor({ mu: 0.8 }), body('b', { shape: { kind: 'box', w: 0.4, h: 0.1 }, y: 0.05, vx: 3, mu: 0.2 })] });
		const sim = run(d, 3);
		expect(rel(sim.body(1).x, 9 / (2 * 0.4 * G))).toBeLessThan(2e-3);
		expect(Math.abs(sim.body(1).vx)).toBeLessThan(1e-6);
	});

	test('円板は斜面を転がる（加速度 (2/3)g sinθ）', () => {
		const [c, s] = [Math.cos(0.3), Math.sin(0.3)];
		const sim = run(doc({ bodies: [floor({ c, s, x: 0.5 * s, y: -0.5 * c }), body('b', { x: -0.1 * s, y: 0.1 * c })] }), 1);
		const b = sim.body(1);
		expect(rel(Math.hypot(b.x + 0.1 * s, b.y - 0.1 * c), G * s / 3)).toBeLessThan(1e-3);
	});

	test.each([0, 0.5, 1])('正面衝突の速さ（はね返り係数 %d）', e => {
		const d = doc({ g: [0, 0], bodies: [body('a', { x: -1, vx: 3, m: 2, e }), body('b', { x: 0, e })] });
		const sim = run(d, 1);
		// v1 = (m1 − e·m2)v/(m1 + m2)、v2 = (1 + e)m1·v/(m1 + m2)
		expect(sim.body(0).vx).toBeCloseTo((2 - e) * 3 / 3, 6);
		expect(sim.body(1).vx).toBeCloseTo((1 + e) * 2 * 3 / 3, 6);
	});

	test('落とした球は e² 倍の高さまで跳ねる', () => {
		const d = doc({ bodies: [floor({ e: 0.8 }), body('b', { y: 1.1, e: 0.8 })] });
		let top = 0;
		let landed = false;
		run(d, 1.2, sim => {
			const b = sim.body(1);
			landed ||= b.vy > 0;
			if (landed) top = Math.max(top, b.y - 0.1);
		});
		expect(rel(top, 0.64)).toBeLessThan(0.01);
	});

	test('5 段に積んだ箱が 20 秒立っている', () => {
		const boxes = Array.from({ length: 5 }, (_, i) => body(`b${i}`, { shape: { kind: 'box', w: 0.5, h: 0.5 }, y: 0.25 + 0.5 * i }));
		const d = doc({ bodies: [floor(), ...boxes] });
		const start = new DynSim(d).energy().total;
		const sim = run(d, 20, v => {
			expect(v.energy().total).toBeLessThan(start + 1e-6);
		});
		boxes.forEach((b, i) => {
			const now = sim.body(i + 1);
			expect(Math.abs(now.x)).toBeLessThan(1e-3);
			expect(Math.abs(now.y - b.y)).toBeLessThan(1e-3);
			expect(Math.abs(now.s)).toBeLessThan(1e-3);
		});
		// いちばん下の接触は 5 個分の重さを受ける
		const load = sim.contacts().filter(c => c.y < 0.1).reduce((sum, c) => sum + c.force, 0);
		expect(rel(load, 5 * G)).toBeLessThan(1e-3);
	});

	test('重なって置かれても、エネルギーを増やさずに離れる', () => {
		const d = doc({ g: [0, 0], bodies: [body('a', { x: -0.05, shape: { kind: 'box', w: 0.3, h: 0.3 } }), body('b', { x: 0.05, shape: { kind: 'box', w: 0.3, h: 0.3 } })] });
		const sim = run(d, 2);
		expect(sim.energy().total).toBeLessThan(1e-9);
		expect(sim.body(1).x - sim.body(0).x).toBeGreaterThan(0.2998);
	});

	test('速い小さな球が、薄い壁を抜けない', () => {
		const d = doc({ g: [0, 0], bodies: [body('wall', { fixed: true, x: 5, e: 1, shape: { kind: 'box', w: 0.01, h: 2 } }), body('b', { vx: 100, vy: 90, e: 1, mu: 0, y: -4.5, shape: { kind: 'circle', r: 0.01 } })] });
		const b = run(d, 0.1).body(1);
		expect(b.x).toBeLessThan(5);
		expect(b.vx).toBeCloseTo(-100, 6);
	});

	test('棒やピンでつないだ物どうしは当たらない', () => {
		const at = { shape: { kind: 'box' as const, w: 0.4, h: 0.4 } };
		const d = doc({ g: [0, 0], bodies: [body('a', at), body('b', { ...at, x: 0.2 }), body('c', { ...at, y: 3 }), body('d', { ...at, x: 0.2, y: 3 })], rods: [rod('r', on('a'), on('b'), 0.2)], pins: [pin('p', on('c', 0.1), on('d', -0.1))] });
		const sim = run(d, 1);
		expect(sim.contacts()).toEqual([]);
		expect(sim.body(1).x).toBeCloseTo(0.2, 9);
	});

	test('ゆりかごは、1 個当てると端の 1 個だけが、ほぼ同じ速さで飛ぶ', () => {
		const d = DYN_SAMPLES.find(v => v.key === 'cradle')!.make();
		// 最下点の速さ √(2gL(1 − cos 0.65))
		const v = Math.sqrt(2 * G * (1 - Math.cos(0.65)));
		const sim = new DynSim(d);
		const top = d.bodies.map(() => 0);
		// 4 分の 1 周期のあとに当たり、端の球が上がりきるまで
		let flew = false;
		while (sim.t < 0.95) {
			sim.step();
			flew ||= sim.body(4).vx > 0.1;
			if (flew) d.bodies.forEach((_, i) => {
				const b = sim.body(i);
				top[i] = Math.max(top[i], Math.hypot(b.vx, b.vy));
			});
		}
		expect(rel(top[4], v)).toBeLessThan(0.02);
		for (const i of [0, 1, 2, 3]) expect(top[i]).toBeLessThan(0.03 * v);
	});
});

describe('決まりどおりに止まる・同じ結果になる', () => {
	test('同じ入力なら、ビットまで同じ結果になる（途中で値を読んでも、ファイルを通しても）', () => {
		for (const { make } of DYN_SAMPLES) {
			const read = parseDyn(serializeDyn(make()));
			if (!read.ok) throw new Error(read.reason);
			const a = new DynSim(make());
			const b = new DynSim(read.doc);
			for (let i = 0; i < 300; i++) {
				a.step();
				b.step();
				b.energy();
				b.contacts();
				make().bodies.forEach((_, k) => b.body(k));
			}
			const all = (sim: DynSim) => make().bodies.map((_, k) => sim.body(k));
			// toEqual は 0 と −0 を分けないので、数のビットで比べる
			const bits = (sim: DynSim) => new BigUint64Array(Float64Array.from(all(sim).flatMap(v => Object.values(v))).buffer);
			expect(bits(a)).toEqual(bits(b));
		}
	});

	test('時間を進める部品は、+ − × ÷ と平方根のほかを使わない', () => {
		const source = (name: string) => readFileSync(resolve(import.meta.dirname, `../../src/utility/${name}.ts`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
		const used = (text: string) => new Set([...text.matchAll(/Math\.(\w+)/g)].map(m => m[1]));
		for (const name of ['dyn-solver', 'dyn-collide']) {
			for (const f of used(source(name))) expect(['sqrt', 'abs', 'min', 'max']).toContain(f);
		}
		// 角度を入れたときの round と、表示用の atan2 は、時間を進めるときには呼ばない
		const geometry = source('dyn-geometry');
		for (const f of used(geometry)) expect(['sqrt', 'abs', 'min', 'max', 'PI', 'round', 'atan2']).toContain(f);
		expect(source('dyn-solver')).not.toMatch(/dynAngle|dynRotation|shapeArea/);
		for (const text of [geometry, source('dyn-solver'), source('dyn-collide')]) {
			expect(text).not.toMatch(/\*\*|\bDate\b|performance|Math\s*\[|=\s*Math\b(?!\.)|\.sort\(\)|random/);
		}
	});

	test('止める条件', () => {
		const push = (o: Partial<DynDoc>) => {
			const sim = new DynSim(doc({ g: [0, 0], ...o }));
			for (let i = 0; i < 1200 && sim.status === 'ok'; i++) sim.step();
			return sim;
		};
		const fast = push({ bodies: [body('a')], forces: [{ id: 'f', body: 'a', x: 0, y: 0, fx: 100, fy: 0, follow: false }] });
		expect(fast.status).toBe('fast');
		expect(fast.t).toBeCloseTo(2, 1);
		const t = fast.t;
		fast.step();
		expect(fast.t).toBe(t);
		expect(push({ bodies: [body('a')], forces: [{ id: 'f', body: 'a', x: 0, y: 0.1, fx: 100, fy: 0, follow: true }, { id: 'g', body: 'a', x: 0, y: -0.1, fx: -100, fy: 0, follow: true }] }).status).toBe('fast');
		expect(push({ bodies: [body('a', { vx: 99 })] }).status).toBe('far');
		const broken = new DynSim(doc({ bodies: [body('a', { vx: Number.NaN })] }));
		broken.step();
		expect(broken.status).toBe('nan');
		expect(broken.body(0).x).toBe(0);
	});

	test('値の範囲の端でも、数が壊れたまま続かない', () => {
		const d = doc({
			g: [0, -100],
			bodies: [body('a', { m: 0.001, shape: { kind: 'circle', r: 0.01 } }), body('b', { m: 1e5, x: 1 }), body('c', { m: 0.001, x: 2, w: 200, vx: 100 })],
			springs: [spring('k', on('a'), on('b', 50, 50), 1e7, 1e6, 0)],
			pins: [pin('p', on('b'), on('c', -1), { w: 200, T: 1e6 })],
			forces: [{ id: 'f', body: 'a', x: 0, y: 0, fx: 1e6, fy: -1e6, follow: true }],
		});
		const sim = new DynSim(d);
		for (let i = 0; i < 60; i++) sim.step();
		expect(sim.status).not.toBe('ok');
		for (const i of [0, 1, 2]) for (const v of Object.values(sim.body(i))) expect(Number.isFinite(v)).toBe(true);
	});
});

describe('始める前の確かめ', () => {
	test('同じ物体につながるばねは、合わせて硬さを見る', () => {
		// ω·h = √(n·k/m)/960。1 本では 0.052、60 本で 0.403
		const springs = Array.from({ length: 60 }, (_, i) => spring(`k${i}`, ground(1, i / 100), on('m'), 2500, 0, 1));
		expect(dynProblems(doc({ bodies: [body('m')], springs: springs.slice(0, 1) }))).toEqual([]);
		expect(dynProblems(doc({ bodies: [body('m')], springs }))).toEqual([{ kind: 'stiff', id: 'm' }]);
		// 0.3 の境目: k = (0.3·960)² = 82944
		const one = (k: number) => dynProblems(doc({ bodies: [body('m')], springs: [spring('k', ground(1, 0), on('m'), k, 0, 1)] }));
		expect(one(82900)).toEqual([]);
		expect(one(83000)).toEqual([{ kind: 'stiff', id: 'm' }]);
		// 両端が動くときは換算質量（1 kg どうしなら 0.5 kg）、重心を外れた点は回りやすさ（1/m + r²/I）も数える
		const two = (k: number) => dynProblems(doc({ bodies: [body('m'), body('n', { x: 1 })], springs: [spring('k', on('m'), on('n'), k, 0, 1)] }));
		expect(two(41400)).toEqual([]);
		expect(two(41500).map(v => v.kind)).toEqual(['stiff', 'stiff']);
		const off = (k: number) => dynProblems(doc({ bodies: [body('m')], springs: [spring('k', ground(1, 0), on('m', 0, 0.1), k, 0, 1)] }));
		expect(off(82944 / 3 - 10)).toEqual([]);
		expect(off(82944 / 3 + 10)).toEqual([{ kind: 'stiff', id: 'm' }]);
	});

	test('つながらない部品', () => {
		const bodies = [body('a'), body('b', { x: 1 }), body('w', { x: 5, fixed: true })];
		const kinds = (o: Partial<DynDoc>) => dynProblems(doc({ bodies, ...o })).map(v => `${v.kind}:${v.id}`);
		expect(kinds({ rods: [rod('r', on('a'), on('b'), 1)] })).toEqual([]);
		expect(kinds({ rods: [rod('r', on('a'), on('b'), 1.01)] })).toEqual(['rodGap:r']);
		expect(kinds({ rods: [rod('r', on('a', 0.5), on('b', -0.5), 0)] })).toEqual(['rodShort:r']);
		expect(kinds({ pins: [pin('p', on('a', 0.5), on('b', -0.5))] })).toEqual([]);
		expect(kinds({ pins: [pin('p', on('a', 0.5), on('b', -0.49))] })).toEqual(['pinGap:p']);
		expect(kinds({ springs: [spring('s', ground(0, 0), on('w'), 1, 0, 1)] })).toEqual(['fixedEnds:s']);
		expect(kinds({ pins: [pin('p', on('a'), on('a'))] })).toEqual(['sameBody:p']);
	});
});

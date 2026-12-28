/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の、先が重い二重振り子のエネルギーと、止まったときの記録・読み（Mech-Misskey で追加）

import { describe, expect, test, vi } from 'vitest';
import type { DynBody, DynDoc } from '@/utility/dyn-model.js';
import { emptyDyn } from '@/utility/dyn-file.js';
import { DynPlayer, DynRecorder } from '@/utility/dyn-play.js';
import { DynSim, dynProblems } from '@/utility/dyn-solver.js';

const G = 9.8;
const body = (id: string, o: Partial<DynBody> = {}): DynBody => ({ id, shape: { kind: 'circle', r: 0.1 }, x: 0, y: 0, c: 1, s: 0, vx: 0, vy: 0, w: 0, m: 1, fixed: false, mu: 0.5, e: 0, color: 0, ...o });
const ground = { body: null, x: 0, y: 0 };
const on = (id: string) => ({ body: id, x: 0, y: 0 });

describe('先が重い二重振り子は、60 秒たってもエネルギーがほとんど減らない', () => {
	// 1 m の棒 2 本、1 kg の球の先におもり。真下からの角度 deg でまっすぐ伸ばして放す。摩擦が無いので、エネルギーは変わらないはず
	test.each([
		[30, 70, 0.02], [30, 90, 0.02], [30, 100, 0.02], [30, 120, 0.02],
		[100, 90, 0.1], [100, 120, 0.1],
	])('おもり %d kg、%d° から', (heavy, deg, limit) => {
		const [x, y] = [Math.sin(deg * Math.PI / 180), -Math.cos(deg * Math.PI / 180)];
		const L = Math.hypot(x, y);
		const d: DynDoc = {
			...emptyDyn(), g: [0, -G],
			bodies: [body('a', { x, y }), body('b', { x: 2 * x, y: 2 * y, m: heavy })],
			rods: [{ id: '1', a: ground, b: on('a'), L }, { id: '2', a: on('a'), b: on('b'), L }],
		};
		expect(dynProblems(d)).toEqual([]);
		const sim = new DynSim(d);
		const start = sim.energy().total;
		// 水平から真下までの位置エネルギーの差
		const scale = G * (1 + 2 * heavy);
		let high = 0;
		for (let i = 0; i < 3600; i++) {
			sim.step();
			high = Math.max(high, sim.energy().total - start);
		}
		expect(sim.status).toBe('ok');
		expect((start - sim.energy().total) / scale).toBeLessThan(limit);
		expect(high / scale).toBeLessThan(1e-3);
	});
});

test('速いモーターが同じ場面にあっても、積み箱の接触の反復は 1 コマ 2,000 回まで。箱はずれない', () => {
	const d: DynDoc = {
		...emptyDyn(), g: [0, -G],
		bodies: [
			body('floor', { shape: { kind: 'box', w: 60, h: 1 }, y: -0.5, fixed: true }),
			...Array.from({ length: 12 }, (_, i) => body(`s${i}`, { shape: { kind: 'box', w: 0.4, h: 0.3 }, x: 1 + (i % 4) * 0.45, y: 0.15 + 0.3 * Math.floor(i / 4) })),
			body('rotor', { shape: { kind: 'box', w: 1, h: 0.05 }, x: -6, y: 3 }),
		],
		pins: [{ id: 'm', a: { body: null, x: -6.5, y: 3 }, b: { body: 'rotor', x: -0.5, y: 0 }, motor: { w: 45, T: 100 } }],
	};
	expect(dynProblems(d)).toEqual([]);
	const sim = new DynSim(d);
	const fix = vi.spyOn(DynSim.prototype as unknown as { fixContact(k: number, h: number): void }, 'fixContact');
	let most = 0;
	for (let i = 0; i < 120; i++) {
		fix.mockClear();
		sim.step();
		// 1 つ目の接触を何回直したか
		most = Math.max(most, fix.mock.calls.filter(c => c[0] === 0).length);
	}
	fix.mockRestore();
	expect(sim.status).toBe('ok');
	expect(sim.body(13).w).toBeCloseTo(45, 1);
	expect(most).toBeGreaterThan(0);
	expect(most).toBeLessThanOrEqual(2000);
	for (let i = 1; i <= 12; i++) expect(Math.hypot(sim.body(i).x - d.bodies[i].x, sim.body(i).y - d.bodies[i].y)).toBeLessThan(1e-5);
});

/** 床の上の箱と、先に重いおもりの付いた軽い鎖（水平から放すと、振り切れて棒がずれる） */
function whip(): DynDoc {
	const n = 10;
	return {
		...emptyDyn(), g: [0, -G],
		bodies: [
			body('floor', { shape: { kind: 'box', w: 4, h: 0.2 }, x: 6, y: -1, fixed: true }),
			body('box', { shape: { kind: 'box', w: 0.4, h: 0.4 }, x: 6, y: -0.7, m: 3 }),
			...Array.from({ length: n }, (_, i) => body(`c${i}`, { shape: { kind: 'circle', r: 0.02 }, x: 0.2 * (i + 1), m: i === n - 1 ? 1000 : 0.01 })),
		],
		rods: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, a: i > 0 ? on(`c${i - 1}`) : ground, b: on(`c${i}`), L: 0.2 })),
	};
}

/** 床の上の箱と、横に押され続ける球 */
const pushed = (fx: number, vx: number): DynDoc => ({
	...emptyDyn(), g: [0, -G],
	bodies: [...whip().bodies.slice(0, 2), body('ball', { y: 20, vx })],
	forces: [{ id: 'f', body: 'ball', x: 0, y: 0, fx, fy: G, follow: false }],
});

describe('途中で止まったとき', () => {
	test.each([['strain', whip()], ['fast', pushed(150, 0)], ['far', pushed(0, 180)]] as const)('%s: 時刻・形・力の読みは、最後に進んだコマのまま。記録の終わりも同じ時刻', (status, d) => {
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
		expect(dynProblems(d)).toEqual([]);
		const sim = new DynSim(d);
		const rec = new DynRecorder(d.bodies.length);
		rec.push(sim);
		const player = new DynPlayer(sim, d.bodies.length, { onStep: () => rec.push(sim), onFrame: () => {} });
		const read = () => ({
			t: sim.t, energy: sim.energy(), contacts: sim.contacts(),
			bodies: d.bodies.map((_, i) => sim.body(i)), rods: d.rods.map((_, i) => sim.jointState('rod', i)),
		});
		let before = read();
		for (let i = 0; i < 1000; i++) {
			player.stepOnce();
			if (sim.status !== 'ok') break;
			before = read();
		}
		expect(sim.status).toBe(status);
		expect(before.t).toBeGreaterThan(0.2);
		expect(read()).toEqual(before);
		// 箱は 3 kg の重さで床を押している
		expect(sim.contacts().reduce((sum, c) => sum + c.force, 0) / (3 * G)).toBeCloseTo(1, 6);
		expect((rec.count - 1) / 60).toBeCloseTo(sim.t, 9);
		expect(rec.value(2, 'x', rec.count - 1)).toBe(sim.body(2).x);
		// 止まったあとに押しても増えない
		const { count } = rec;
		player.stepOnce();
		expect(rec.count).toBe(count);
		vi.restoreAllMocks();
	});
});

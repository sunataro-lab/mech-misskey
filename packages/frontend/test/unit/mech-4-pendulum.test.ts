/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[pendulum …]（倒立振子）の試験

import { assert, describe, test } from 'vitest';
import { DEFAULT_PLANT, FALLEN_ANGLE, initialState, minimumKp, parsePendulum, stepPendulum } from '@/utility/pendulum.js';
import type { PendulumGains, PendulumState } from '@/utility/pendulum.js';

const DT = 1 / 240;

function run(gains: PendulumGains, angle: number, fmax: number, seconds: number): { state: PendulumState; fellAt: number | null; maxForce: number } {
	let s = initialState(angle);
	let maxForce = 0;
	while (s.t < seconds) {
		const r = stepPendulum(s, gains, fmax, DT);
		s = r.state;
		maxForce = Math.max(maxForce, Math.abs(r.force));
		if (Math.abs(s.theta) >= FALLEN_ANGLE) return { state: s, fellAt: s.t, maxForce };
	}
	return { state: s, fellAt: null, maxForce };
}

describe('倒立振子', () => {
	test('既定のゲインで立つ', () => {
		const r = run({ kp: 40, ki: 0, kd: 8 }, 6, 20, 10);
		assert.isNull(r.fellAt);
		assert.isTrue(Math.abs(r.state.theta) < 1e-3, `θ = ${r.state.theta}`);
		assert.isTrue(Math.abs(r.state.omega) < 1e-3);
		// 角度だけの制御なので、台車は流れたまま（速さが残る）
		assert.isTrue(Math.abs(r.state.v) > 1e-3);
	});

	test('制御しなければ倒れる（倒れる向きは傾いた向き）', () => {
		const r = run({ kp: 0, ki: 0, kd: 0 }, 6, 20, 10);
		assert.isNotNull(r.fellAt);
		assert.isTrue(r.state.theta > 0);
	});

	test('Kp が (M + m)g より小さいと倒れる', () => {
		const min = minimumKp();
		assert.isTrue(Math.abs(min - (DEFAULT_PLANT.cartMass + DEFAULT_PLANT.poleMass) * DEFAULT_PLANT.g) < 1e-12);
		assert.isNotNull(run({ kp: min * 0.8, ki: 0, kd: 5 }, 6, 100, 10).fellAt);
		assert.isNull(run({ kp: min * 2, ki: 0, kd: 5 }, 6, 100, 10).fellAt);
	});

	test('力の上限が小さいと、大きく傾いたところからは戻せない', () => {
		assert.isNotNull(run({ kp: 40, ki: 0, kd: 8 }, 30, 2, 10).fellAt);
		const r = run({ kp: 40, ki: 0, kd: 8 }, 30, 100, 10);
		assert.isNull(r.fellAt);
		assert.isTrue(r.maxForce <= 100 + 1e-9);
	});

	test('制御しないときは力学的エネルギーが保たれる（摩擦なし）', () => {
		const p = DEFAULT_PLANT;
		// 一様な棒（長さ 2l）の、台車と一緒に動く系のエネルギー
		const energy = (s: PendulumState) => {
			const m = p.poleMass;
			const l = p.halfLength;
			const vx = s.v + l * s.omega * Math.cos(s.theta);
			const vy = -l * s.omega * Math.sin(s.theta);
			return 0.5 * p.cartMass * s.v ** 2 + 0.5 * m * (vx ** 2 + vy ** 2) + 0.5 * (m * (2 * l) ** 2 / 12) * s.omega ** 2 + m * p.g * l * Math.cos(s.theta);
		};
		let s = initialState(1);
		const e0 = energy(s);
		for (let i = 0; i < 240 * 1.5; i++) s = stepPendulum(s, { kp: 0, ki: 0, kd: 0 }, 20, DT).state;
		assert.isTrue(Math.abs(energy(s) - e0) < 1e-6 * Math.abs(e0), `${energy(s)} vs ${e0}`);
	});
});

describe('$[pendulum …] の中身', () => {
	test('書き方と既定の値', () => {
		assert.deepEqual(parsePendulum(''), { kp: 40, ki: 0, kd: 8, angle: 6, fmax: 20 });
		assert.deepEqual(parsePendulum('kp=60 KD=12 angle=-10'), { kp: 60, ki: 0, kd: 12, angle: -10, fmax: 20 });
	});

	test('読めないもの', () => {
		assert.isNull(parsePendulum('kp=40 kp=50'));
		assert.isNull(parsePendulum('kp=-1'));
		assert.isNull(parsePendulum('angle=60'));
		assert.isNull(parsePendulum('foo=1'));
		assert.isNull(parsePendulum('kp'));
	});
});

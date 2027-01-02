/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケットの打ち上げの運動の試験。閉じた式がある場合と、刻みを変えた場合で確かめる

import { describe, expect, test } from 'vitest';
import type { RocketDesign } from '@/utility/model-rocket.js';
import type { FlightInput } from '@/utility/model-rocket-flight.js';
import { DEFAULT_ROCKET, ENGINES, ROCKET_MATERIAL, buildRocket } from '@/utility/model-rocket.js';
import { ROCKET_FLIGHT, flyRocket, impulseAt, rocketSampleAt, thrustAt } from '@/utility/model-rocket-flight.js';

const g = 9.80665;

function input(p: Partial<FlightInput> = {}): FlightInput {
	return { launch: { mass: 0.05 }, burnout: { mass: 0.04 }, refArea: 5e-4, cd: 0.6, delay: 100, tilt: 0, margin: 1.5, tumbleArea: 0.01, engine: { curve: [[0, 6], [1, 6]] }, ...p };
}

function launch(p: Partial<RocketDesign> = {}) {
	const b = buildRocket({ ...DEFAULT_ROCKET, ...p });
	if (typeof b === 'string') throw new Error(b);
	return flyRocket(b)!;
}

describe('閉じた式との比較', () => {
	test('空気なし・真上・推力一定: ツィオルコフスキーの式を積分した高さ', () => {
		const m0 = 0.05;
		const m1 = 0.04;
		const F = 6;
		const tb = 1;
		const f = flyRocket(input(), { density: () => 0 })!;
		// 噴く速さ c = F / (dm/dt)。v = c ln(m0/m1) − g t、h = c t (1 − ln(m0/m1) · m1/(m0 − m1)) − g t²/2
		const c = F * tb / (m0 - m1);
		const v = c * Math.log(m0 / m1) - g * tb;
		const h = c * tb * (1 - Math.log(m0 / m1) * m1 / (m0 - m1)) - g * tb * tb / 2;
		expect(f.burnout!.speed).toBeCloseTo(v, 6);
		expect(f.burnout!.y).toBeCloseTo(h, 6);
		// あとは v²/2g だけ上がり（エネルギー）、同じ高さの自由落下で落ちる
		const top = h + v * v / (2 * g);
		expect(f.apogee.y).toBeCloseTo(top, 5);
		expect(f.apogee.t).toBeCloseTo(tb + v / g, 5);
		expect(f.landing.speed).toBeCloseTo(Math.sqrt(2 * g * top), 5);
		expect(f.crashed).toBe(true);
	});

	test('空気なし・傾き 20°: 燃え尽きたあとは放物線', () => {
		const f = flyRocket(input({ tilt: 20 * Math.PI / 180 }), { density: () => 0 })!;
		const b = f.samples.find(s => s.t >= 1)!;
		for (const s of f.samples.filter(q => q.t > b.t)) {
			const t = s.t - b.t;
			expect(s.x).toBeCloseTo(b.x + b.vx * t, 6);
			expect(s.y).toBeCloseTo(Math.max(0, b.y + b.vy * t - g * t * t / 2), 6);
		}
		// レールの上では、傾きが一定
		const exit = f.railExit!;
		expect(Math.hypot(exit.x, exit.y)).toBeCloseTo(ROCKET_FLIGHT.rail, 9);
		expect(exit.x / exit.y).toBeCloseTo(Math.tan(20 * Math.PI / 180), 9);
	});

	test('抗力あり・真上の惰行: m/(2k) ln(1 + k v²/(m g))、かかる時間は √(m/(k g)) atan(v √(k/(m g)))', () => {
		const rho = 1.2;
		for (const cd of [0.3, 0.6, 1.2]) {
			const f = flyRocket(input({ cd }), { density: () => rho })!;
			const k = rho * cd * 5e-4 / 2;
			const m = 0.04;
			const v = f.burnout!.speed;
			expect(f.apogee.y - f.burnout!.y).toBeCloseTo(m / (2 * k) * Math.log(1 + k * v * v / (m * g)), 5);
			expect(f.apogee.t - f.burnout!.t).toBeCloseTo(Math.sqrt(m / (k * g)) * Math.atan(v * Math.sqrt(k / (m * g))), 6);
		}
	});

	test('パラシュートで降りる速さは √(2 m g / (ρ Cd A))（本体の抗力も足す）', () => {
		const f = flyRocket(input({ delay: 5 }), { density: () => 1.2 })!;
		const area = ROCKET_MATERIAL.chuteCd * Math.PI * ROCKET_MATERIAL.chuteDiameter ** 2 / 4 + 0.6 * 5e-4;
		expect(f.crashed).toBe(false);
		expect(f.landing.speed).toBeCloseTo(Math.sqrt(2 * 0.04 * g / (1.2 * area)), 6);
	});
});

describe('推力', () => {
	test('間は直線、外は 0。力積は台形の面積', () => {
		const c = [[0, 0], [0.2, 12], [0.3, 4.5], [1, 4.5]] as const;
		expect([-1, 0.1, 0.25, 0.5, 1, 1.01].map(t => thrustAt(c, t))).toEqual([0, 6, 8.25, 4.5, 4.5, 0].map(v => expect.closeTo(v, 9)));
		expect(impulseAt(c, 0.1)).toBeCloseTo(0.3, 12);
		expect(impulseAt(c, 9)).toBeCloseTo(1.2 + 0.825 + 3.15, 12);
		expect(thrustAt([], 0)).toBe(0);
	});
});

describe('刻み', () => {
	test('半分にしても、高さ・時刻・着地の位置が変わらない', () => {
		for (const p of [{}, { engine: 'A' }, { engine: 'C', tilt: 20, delay: 2 }, { engine: 'C', diameter: 20, bodyLength: 150, cd: 0.2, tilt: 29 }, { ballast: 200 }] as Partial<RocketDesign>[]) {
			const b = buildRocket({ ...DEFAULT_ROCKET, ...p });
			if (typeof b === 'string') throw new Error(b);
			const coarse = flyRocket(b)!;
			const fine = flyRocket(b, { dt: ROCKET_FLIGHT.dt / 2 })!;
			expect(Math.abs(coarse.apogee.y - fine.apogee.y)).toBeLessThan(0.005);
			expect(Math.abs(coarse.apogee.t - fine.apogee.t)).toBeLessThan(0.001);
			expect(Math.abs(coarse.landing.x - fine.landing.x)).toBeLessThan(0.005);
		}
	});
});

describe('打ち上げの種類', () => {
	test('ふつうの機体の高さは、級ごとにおおよその範囲に入る', () => {
		const h = (['A', 'B', 'C'] as const).map(engine => launch({ engine }).apogee.y);
		// 別に作った試しの計算: 力積 2〜2.5 N·s で 72〜79 m、3〜5 N·s で 180〜221 m、8.8 N·s で 311〜400 m（重さと推力の形は同じではない）
		expect(h[0]).toBeGreaterThan(60);
		expect(h[0]).toBeLessThan(110);
		expect(h[1]).toBeGreaterThan(170);
		expect(h[1]).toBeLessThan(235);
		expect(h[2]).toBeGreaterThan(300);
		expect(h[2]).toBeLessThan(430);
	});

	test('推力が重さに勝てないと、離れられない', () => {
		const heavy = flyRocket(input({ launch: { mass: 2.01 }, burnout: { mass: 2 } }))!;
		expect(heavy).toMatchObject({ status: 'noLiftoff', railExit: null, maxSpeed: 0, landing: { x: 0, y: 0, speed: 0 } });
		// 一度は動いても、レールの先まで届かず戻る
		const short = flyRocket(input({ launch: { mass: 0.5 }, burnout: { mass: 0.49 }, engine: { curve: [[0, 0], [0.2, 12], [0.3, 0]] } }))!;
		expect(short).toMatchObject({ status: 'noLiftoff', railExit: null });
		expect(short.maxSpeed).toBeGreaterThan(0);
		expect(short.landing.y).toBe(0);
	});

	test('安定しない機体は tumble で、離れた所から低い所に落ちる', () => {
		const f = launch({ finSpan: 10 });
		expect(f.status).toBe('tumble');
		expect(f.apogee.y).toBeLessThan(40);
		expect(f.landing.y).toBeCloseTo(0, 6);
	});

	test('頂点より前に開くと、届く高さが低くなる。頂点のあとなら変わらない', () => {
		const c = (delay: number) => launch({ engine: 'C', delay });
		const late = c(8);
		expect(late.early).toBe(false);
		expect(c(7).apogee.y).toBeCloseTo(late.apogee.y, 9);
		expect(c(1).early).toBe(true);
		expect(c(1).apogee.y).toBeLessThan(late.apogee.y - 50);
		expect(c(1).ejection!.t).toBeCloseTo(ENGINES.C.burnTime + 1, 9);
	});

	test('早すぎると言うのは、あと 1 m 以上上がれたときだけ', () => {
		// 初めの機体は、頂点の 0.2 秒ほど前に開く。高さの差は 0.2 m ほど
		const f = launch();
		expect(f.ejection!.t).toBeLessThan(f.apogee.t);
		expect(f.apogee.y - f.ejection!.y).toBeLessThan(1);
		expect(f.early).toBe(false);
		expect(launch({ delay: 4 }).early).toBe(true);
	});

	test('延時が長すぎると、開く前に地面に着く', () => {
		const f = launch({ engine: 'A', delay: 10 });
		expect(f).toMatchObject({ status: 'ok', crashed: true, ejection: null });
		expect(f.landing.speed).toBeGreaterThan(20);
	});

	test('傾けると低く、遠くなる。真上なら横に動かない', () => {
		const a = launch({ tilt: 0 });
		const b = launch({ tilt: 25 });
		expect(a.landing.x).toBe(0);
		expect(b.apogee.y).toBeLessThan(a.apogee.y);
		expect(b.landing.x).toBeGreaterThan(50);
	});

	test('数でない値や、質量が 0 以下のときは null', () => {
		expect(flyRocket(input({ cd: NaN }))).toBeNull();
		expect(flyRocket(input({ tilt: Infinity }))).toBeNull();
		expect(flyRocket(input({ burnout: { mass: 0 } }))).toBeNull();
		expect(flyRocket(input({ launch: { mass: 0.01 } }))).toBeNull();
		expect(flyRocket(input({ engine: { curve: [] } }))).toBeNull();
		expect(flyRocket(input(), { density: () => NaN })).toBeNull();
	});
});

describe('残した点', () => {
	test('時刻の順で、間は直線でつなぐ', () => {
		const { samples } = launch();
		expect(samples.every((s, i) => i === 0 || s.t >= samples[i - 1].t)).toBe(true);
		expect(samples.length).toBeLessThan(2000);
		const [a, b] = [samples[10], samples[11]];
		expect(rocketSampleAt(samples, (a.t + b.t) / 2).y).toBeCloseTo((a.y + b.y) / 2, 9);
		expect(rocketSampleAt(samples, -1)).toBe(samples[0]);
		expect(rocketSampleAt(samples, 1e9)).toBe(samples.at(-1));
	});
});

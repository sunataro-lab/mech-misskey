/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の着陸のゲーム MECH LANDER と、着陸のパズル（-mech.7）の計算の芯の試験

import { describe, expect, test } from 'vitest';
import {
	EXHAUST_VELOCITY, LANDER, LANDER_BODIES, LANDER_GAME, LANDING, advance, groundHeight, initialState, landerMass, makeTerrain,
	normalizeSeed, remainingDv, score, step, thrustToWeight,
} from '@/utility/lander-game.js';
import type { LanderState, Terrain } from '@/utility/lander-game.js';
import {
	LANDER_PUZZLES, LANDER_PUZZLE_INPUT, LANDER_PUZZLE_KEYS, LANDER_PUZZLE_MAX_PATH, emptyPlan, flyLanderPuzzle, landerPuzzlePar,
	landerPuzzleStar, puzzleIndexOf, puzzleWorld, validPlan,
} from '@/utility/lander-puzzles.js';
import { BODIES, G0 } from '@/utility/aerospace.js';

const DEG = Math.PI / 180;
const off = { throttle: 0, turn: 0 };

/** 着地点の真ん中の上、高さ h の状態 */
function abovePad(t: Terrain, h: number, extra: Partial<LanderState> = {}): LanderState {
	const pad = t.pads[0];
	return { ...initialState(t, { x: (pad.x0 + pad.x1) / 2, y: pad.y + h, vx: 0, vy: 0 }), ...extra };
}

function run(s0: LanderState, t: Terrain, input: { throttle: number; turn: number; targetAngle?: number }, dt: number = LANDER_GAME.dt, max = 100000): LanderState {
	let s = s0;
	for (let i = 0; i < max && s.status === 'flying'; i++) s = step(s, input, t, dt);
	return s;
}

describe('天体と着陸船', () => {
	test('g = μ/R²（月 1.62・火星 3.73 前後）', () => {
		expect(LANDER_BODIES.moon.g).toBeCloseTo(BODIES.moon.mu * 1e9 / (BODIES.moon.R * 1e3) ** 2, 10);
		expect(LANDER_BODIES.mars.g).toBeCloseTo(BODIES.mars.mu * 1e9 / (BODIES.mars.R * 1e3) ** 2, 10);
		expect(LANDER_BODIES.moon.g).toBeCloseTo(1.624, 3);
		expect(LANDER_BODIES.mars.g).toBeCloseTo(3.728, 3);
	});

	test('満タンでも火星で推力重量比が 2 を超え、Δv は 1,500 m/s ほど', () => {
		expect(thrustToWeight('mars', { fuel: LANDER.fuel })).toBeGreaterThan(2);
		expect(thrustToWeight('moon', { fuel: LANDER.fuel })).toBeGreaterThan(4.5);
		const dv = remainingDv({ fuel: LANDER.fuel });
		expect(dv).toBeCloseTo(LANDER.isp * G0 * Math.log((LANDER.dry + LANDER.fuel) / LANDER.dry), 6);
		expect(dv).toBeGreaterThan(1500);
	});
});

describe('運動と燃料', () => {
	for (const body of ['moon', 'mars'] as const) {
		test(`推力 0 の自由落下は解析解と合う（${body}）`, () => {
			const t = makeTerrain(3, body);
			const s0 = initialState(t, { x: 500, y: 2500, vx: 3, vy: 10 });
			const g = LANDER_BODIES[body].g;
			let s = s0;
			for (let i = 0; i < 200; i++) s = step(s, off, t);
			const tt = s.t;
			expect(tt).toBeCloseTo(10, 9);
			expect(s.y).toBeCloseTo(2500 + 10 * tt - g * tt * tt / 2, 8);
			expect(s.vy).toBeCloseTo(10 - g * tt, 9);
			expect(s.x).toBeCloseTo(500 + 3 * tt, 9);
			expect(s.vx).toBe(3);
			expect(s.fuel).toBe(LANDER.fuel);
		});
	}

	test('一定の推力で dm/dt = −T/(Isp·g0)', () => {
		const t = makeTerrain(3, 'moon');
		let s = initialState(t, { x: 1000, y: 2000, vx: 0, vy: -40 });
		for (let i = 0; i < 100; i++) s = step(s, { throttle: 0.5, turn: 0 }, t);
		expect(s.fuel).toBeCloseTo(LANDER.fuel - 0.5 * LANDER.thrust / (LANDER.isp * G0) * 5, 9);
		expect(EXHAUST_VELOCITY).toBeCloseTo(LANDER.isp * G0, 12);
	});

	test('全開の速度の変化はツィオルコフスキーの式（重力の分を除いて）と合い、燃料が尽きたら推力 0', () => {
		const t = makeTerrain(3, 'moon');
		const fuel = 50;
		const g = LANDER_BODIES.moon.g;
		const pad = t.pads[0];
		let s = initialState(t, { x: (pad.x0 + pad.x1) / 2, y: pad.y + 300, vx: 0, vy: 0, fuel });
		const burnTime = fuel / (LANDER.thrust / EXHAUST_VELOCITY);
		const n = Math.ceil(burnTime / LANDER_GAME.dt);
		for (let i = 0; i < n; i++) s = step(s, { throttle: 1, turn: 0 }, t);
		expect(s.status).toBe('flying');
		expect(s.fuel).toBe(0);
		const ideal = EXHAUST_VELOCITY * Math.log((LANDER.dry + fuel) / LANDER.dry);
		// 最後の刻みの燃料が尽きた後の分も重力で減る
		expect(s.vy + g * s.t).toBeCloseTo(ideal, 6);
		// 尽きた後はスロットルを開けても重力だけ
		const before = s.vy;
		s = step(s, { throttle: 1, turn: 0 }, t);
		expect(s.vy).toBeCloseTo(before - g * LANDER_GAME.dt, 10);
		expect(landerMass(s)).toBe(LANDER.dry);
	});

	test('姿勢は一定の速さで回り、目標の角度で止まる。±90° を超えない', () => {
		const t = makeTerrain(3, 'moon');
		let s = initialState(t, { x: 1000, y: 2500, vx: 0, vy: 0 });
		for (let i = 0; i < 20; i++) s = step(s, { throttle: 0, turn: 1 }, t);
		expect(s.angle).toBeCloseTo(LANDER.turnRate * 1, 10);
		for (let i = 0; i < 200; i++) s = step(s, { throttle: 0, turn: 1 }, t);
		expect(s.angle).toBeCloseTo(LANDER.maxAngle, 10);
		for (let i = 0; i < 200; i++) s = step(s, { throttle: 0, turn: 0, targetAngle: -20 * DEG }, t);
		expect(s.angle).toBeCloseTo(-20 * DEG, 10);
	});

	test('右へ傾けると推力は +x へ向く', () => {
		const t = makeTerrain(3, 'moon');
		let s = initialState(t, { x: 1000, y: 2500, vx: 0, vy: 0, angle: 30 * DEG });
		s = step(s, { throttle: 1, turn: 0 }, t);
		expect(s.vx).toBeGreaterThan(0);
	});
});

describe('地形', () => {
	test('同じ seed で同じ地形、違う seed で違う地形', () => {
		expect(makeTerrain(42, 'moon')).toEqual(makeTerrain(42, 'moon'));
		expect(makeTerrain(42, 'moon').heights).not.toEqual(makeTerrain(43, 'moon').heights);
		expect(makeTerrain(42, 'moon').heights).not.toEqual(makeTerrain(42, 'mars').heights);
	});

	test('着地点は 1〜2 か所で平ら、幅は船の幅の 6 倍以上、端から離れている', () => {
		for (const body of ['moon', 'mars'] as const) {
			for (let seed = 0; seed < 60; seed++) {
				const t = makeTerrain(seed, body);
				expect(t.heights.length).toBe(LANDER_GAME.segments + 1);
				expect(t.pads.length).toBeGreaterThanOrEqual(1);
				expect(t.pads.length).toBeLessThanOrEqual(2);
				for (const pad of t.pads) {
					expect(pad.x1 - pad.x0).toBeGreaterThanOrEqual(LANDER.width * 6);
					expect(pad.x0).toBeGreaterThan(t.width * 0.1);
					expect(pad.x1).toBeLessThan(t.width * 0.9);
					for (let x = pad.x0; x <= pad.x1; x += 2.5) expect(groundHeight(t, x)).toBeCloseTo(pad.y, 9);
				}
				expect(Math.min(...t.heights)).toBeGreaterThanOrEqual(0);
				expect(Math.max(...t.heights)).toBeLessThan(LANDER_GAME.startY - 500);
			}
		}
	});

	test('seed は整数にそろえる（数でなければ 0）', () => {
		expect(normalizeSeed(7.9)).toBe(7);
		expect(normalizeSeed(-1)).toBe(4294967295);
		expect(normalizeSeed(Number.NaN)).toBe(0);
		expect(normalizeSeed(Number.POSITIVE_INFINITY)).toBe(0);
		expect(makeTerrain(Number.NaN).seed).toBe(0);
		expect(makeTerrain(1e300).heights.every(Number.isFinite)).toBe(true);
		expect(makeTerrain(1, 'venus' as never).body).toBe('moon');
	});
});

describe('着地の判定', () => {
	const t = makeTerrain(5, 'moon');
	const pad = t.pads[0];

	test('遅く真っすぐ着地点に降りると landed', () => {
		const s = run(abovePad(t, 3, { vy: -2 }), t, off);
		expect(s.status).toBe('landed');
		expect(s.reason).toBeNull();
		expect(s.y).toBeCloseTo(pad.y, 6);
		expect(s.impact?.vy).toBeLessThan(0);
		expect(-(s.impact?.vy ?? 0)).toBeLessThanOrEqual(LANDING.vy);
		expect(score(s).stars).toBe(3);
	});

	test('速すぎ・横に速すぎ・傾きは crashed とその理由', () => {
		expect(run(abovePad(t, 3, { vy: -8 }), t, off).reason).toBe('tooFast');
		expect(run(abovePad(t, 3, { vy: -2, vx: 4 }), t, off).reason).toBe('sideways');
		const tilted = run(abovePad(t, 3, { vy: -2, angle: 20 * DEG }), t, off);
		expect(tilted.status).toBe('crashed');
		expect(tilted.reason).toBe('tilt');
	});

	test('着地点の外は、ゆっくりなら offPad、速ければ terrain', () => {
		const x = pad.x0 > t.width / 2 ? pad.x0 - 200 : pad.x1 + 200;
		const gy = groundHeight(t, x);
		const slow = run(initialState(t, { x, y: gy + 2, vx: 0, vy: -1 }), t, off);
		expect(slow.status).toBe('crashed');
		expect(slow.reason).toBe('offPad');
		const fast = run(initialState(t, { x, y: gy + 50, vx: 0, vy: -30 }), t, off);
		expect(fast.reason).toBe('terrain');
		// 脚の片方だけ着地点に乗っても外
		const edge = run(initialState(t, { x: pad.x0 + 1, y: pad.y + 2, vx: 0, vy: -1 }), t, off);
		expect(edge.status).toBe('crashed');
	});

	test('刻みが粗くても地面をすり抜けない（縦にも横にも）', () => {
		for (const dt of [0.5, 2, 5, 60]) {
			const s = run(abovePad(t, 200, { vy: -150 }), t, off, dt);
			expect(s.status).toBe('crashed');
			expect(s.reason).toBe('tooFast');
			expect(s.y).toBeGreaterThanOrEqual(pad.y - 1e-6);
			expect(s.y).toBeCloseTo(pad.y, 3);
		}
		// 低く横へ飛んで、山の斜面にぶつかる
		let hx = 0;
		for (let i = 1; i < t.heights.length; i++) if (t.heights[i] > t.heights[hx]) hx = i;
		const peakX = hx * t.dx;
		const startX = peakX > t.width / 2 ? peakX - 300 : peakX + 300;
		const y = t.heights[hx] - 5;
		if (groundHeight(t, startX) < y - 10) {
			const s = step(initialState(t, { x: startX, y, vx: Math.sign(peakX - startX) * 400, vy: 0 }), off, t, 5);
			expect(s.status).toBe('crashed');
			expect(s.y).toBeGreaterThanOrEqual(groundHeight(t, s.x) - 1e-6);
		}
	});

	test('左右の外と、上へ飛び去るのは lost', () => {
		const side = run(initialState(t, { x: 20, y: 1500, vx: -50, vy: 0 }), t, off);
		expect(side.status).toBe('lost');
		expect(side.reason).toBe('side');
		const top = run(initialState(t, { x: 1000, y: 2900, vx: 0, vy: 0 }), t, { throttle: 1, turn: 0 });
		expect(top.status).toBe('lost');
		expect(top.reason).toBe('top');
	});

	test('終わった状態は進めても変わらない', () => {
		const s = run(abovePad(t, 3, { vy: -2 }), t, off);
		expect(step(s, { throttle: 1, turn: 1 }, t)).toBe(s);
		expect(advance(s, { throttle: 1, turn: 1 }, t, 1)).toBe(s);
	});
});

describe('早送り', () => {
	const t = makeTerrain(5, 'moon');

	test('固定の刻みに分け、端は持ち越す', () => {
		let s = initialState(t, { x: 1000, y: 2000, vx: 0, vy: 0 });
		s = advance(s, off, t, 0.02);
		s = advance(s, off, t, 0.02);
		expect(s.t).toBe(0);
		s = advance(s, off, t, 0.02);
		expect(s.t).toBeCloseTo(0.05, 12);
		expect(s.carry).toBeCloseTo(0.01, 12);
	});

	test('1 回の刻みの数に上限がある', () => {
		const s = advance(initialState(t, { x: 1000, y: 2500, vx: 0, vy: 0 }), off, t, 1e9);
		expect(s.t).toBeCloseTo(LANDER_GAME.maxSteps * LANDER_GAME.dt, 9);
		expect(s.carry).toBe(0);
	});

	test('簡単な自動操縦で、両方の天体の始めの状態から着地点に降りられる（★2 以上）', () => {
		for (const body of ['moon', 'mars'] as const) {
			for (const seed of [1, 2, 3]) {
				const tr = makeTerrain(seed, body);
				const g = LANDER_BODIES[body].g;
				const pad = tr.pads[0];
				const cx = (pad.x0 + pad.x1) / 2;
				let s = initialState(tr);
				for (let i = 0; i < 40000 && s.status === 'flying'; i++) {
					const amax = LANDER.thrust / landerMass(s);
					const dxp = cx - s.x;
					const vxd = Math.sign(dxp) * Math.min(40, Math.sqrt(2 * Math.abs(dxp)));
					const ax = Math.max(-3, Math.min(3, vxd - s.vx));
					const h = s.y - pad.y;
					const vyd = -Math.min(80, Math.sqrt(2 * 0.3 * (amax - g) * Math.max(0, h - 0.3))) - 1.5;
					let ay = Math.max(0, g + (vyd - s.vy) * 3);
					if (Math.abs(dxp) > 20 && h < 150) ay = Math.max(ay, g - s.vy * 3);
					let angle = Math.max(-0.6, Math.min(0.6, Math.atan2(ax, Math.max(ay, g))));
					let thr = ay > 0
						? Math.max(ay / Math.cos(angle), Math.abs(ax) / Math.max(0.05, Math.abs(Math.sin(angle)))) / amax
						: Math.abs(ax) > 0.3 ? Math.abs(ax) / Math.max(0.2, Math.abs(Math.sin(angle))) / amax : 0;
					if (h < 15) angle = 0;
					thr = Math.min(1, thr);
					s = advance(s, { throttle: thr, turn: 0, targetAngle: angle }, tr, LANDER_GAME.dt);
				}
				expect(s.status).toBe('landed');
				expect(score(s).stars).toBeGreaterThanOrEqual(2);
			}
		}
	});
});

describe('着陸のパズル', () => {
	test('10 問で鍵は重ならず、区間は 1〜3、月と火星の両方がある', () => {
		expect(LANDER_PUZZLES.length).toBe(10);
		expect(new Set(LANDER_PUZZLE_KEYS).size).toBe(10);
		expect(LANDER_PUZZLES.every(p => p.segments >= 1 && p.segments <= LANDER_PUZZLE_INPUT.maxSegments)).toBe(true);
		expect(LANDER_PUZZLES.some(p => p.body === 'moon')).toBe(true);
		expect(LANDER_PUZZLES.some(p => p.body === 'mars')).toBe(true);
		expect(LANDER_PUZZLES.every(p => p.fuel > 0 && p.fuel <= LANDER.fuel)).toBe(true);
	});

	for (const p of LANDER_PUZZLES) {
		test(`${p.key}: 始めは範囲の内で地面より上、解き方の一例は着地し、何もしないと墜落する`, () => {
			const w = puzzleWorld(p);
			expect(w.terrain.pads.length).toBeGreaterThan(p.pad);
			expect(w.state.x).toBeGreaterThan(0);
			expect(w.state.x).toBeLessThan(w.terrain.width);
			expect(w.state.y - groundHeight(w.terrain, w.state.x)).toBeGreaterThan(500);

			expect(validPlan(p, p.plan)).toBe(true);
			const good = flyLanderPuzzle(p, p.plan);
			expect(good.failure).toBeNull();
			expect(good.status).toBe('landed');
			// 判定の上限に余裕を持って着地する
			expect(-(good.touchdown?.vy ?? -99)).toBeLessThanOrEqual(LANDING.vy * 0.8);
			expect(Math.abs(good.touchdown?.vx ?? 99)).toBeLessThanOrEqual(LANDING.vx * 0.8);
			expect(good.fuelUsed).toBeGreaterThan(0);
			expect(good.fuelLeft).toBeGreaterThanOrEqual(0);
			expect(good.path.length).toBeLessThanOrEqual(LANDER_PUZZLE_MAX_PATH);
			expect(landerPuzzleStar(p, good)).toBe(true);
			expect(landerPuzzlePar(p)).toBe(Math.ceil(good.fuelUsed * 1.05));
			expect(landerPuzzlePar(p)).toBeLessThanOrEqual(p.fuel);
			expect(good.starts.every(v => v != null)).toBe(true);

			const none = flyLanderPuzzle(p, emptyPlan(p));
			expect(none.failure).toBeNull();
			expect(none.status).toBe('crashed');
			expect(none.landed).toBe(false);
			expect(landerPuzzleStar(p, none)).toBe(false);
		});
	}

	test('入力の範囲の外は断る', () => {
		const p = LANDER_PUZZLES[1];
		const ok = p.plan;
		const bad = [
			[],
			[...ok, { height: 0, throttle: 0, angle: 0 }],
			ok.map((s, i) => i === 0 ? { ...s, throttle: Number.NaN } : s),
			ok.map((s, i) => i === 0 ? { ...s, height: Number.POSITIVE_INFINITY } : s),
			ok.map((s, i) => i === 0 ? { ...s, height: -1 } : s),
			ok.map((s, i) => i === 0 ? { ...s, angle: 91 } : s),
			ok.map((s, i) => i === 0 ? { ...s, throttle: 101 } : s),
			ok.map((s, i) => i === 0 ? { ...s, throttle: (p.maxThrottle ?? 100) + 1 } : s),
			// 高さが上がっていく順
			[{ ...ok[0], height: 10 }, { ...ok[1], height: 20 }],
			null as never,
		];
		for (const plan of bad) {
			expect(validPlan(p, plan)).toBe(false);
			const r = flyLanderPuzzle(p, plan);
			expect(r.failure).toBe('input');
			expect(r.landed).toBe(false);
		}
	});

	test('上へ動き出したらエンジンが止まり、そのあとは落ちるだけ', () => {
		const p = LANDER_PUZZLES[0];
		const r = flyLanderPuzzle(p, [{ height: p.start.height, throttle: 100, angle: 0 }]);
		expect(r.cutAt).not.toBeNull();
		expect(r.status).toBe('crashed');
		expect(r.fuelLeft).toBeGreaterThan(0);
	});

	test('URL の鍵', () => {
		expect(puzzleIndexOf(undefined)).toBe(-1);
		expect(puzzleIndexOf(LANDER_PUZZLES[3].key)).toBe(3);
		expect(puzzleIndexOf('nope')).toBe(0);
	});
});

describe('壊れた入力でも例外を投げない・固まらない', () => {
	const t = makeTerrain(5, 'mars');
	const s0 = initialState(t, { x: 1000, y: 2000, vx: 0, vy: 0 });

	test('入力と刻み', () => {
		const weird = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e300, -1e300];
		for (const v of weird) {
			const a = step(s0, { throttle: v, turn: v, targetAngle: v }, t);
			expect([a.x, a.y, a.vx, a.vy, a.angle, a.fuel].every(Number.isFinite)).toBe(true);
			const b = step(s0, off, t, v);
			expect([b.x, b.y, b.vx, b.vy].every(Number.isFinite)).toBe(true);
			const c = advance(s0, { throttle: v, turn: v }, t, v);
			expect([c.x, c.y, c.vx, c.vy].every(Number.isFinite)).toBe(true);
			expect(Number.isFinite(groundHeight(t, v))).toBe(true);
		}
	});

	test('数でない状態は lost（invalid）にする', () => {
		const s = step({ ...s0, vy: Number.NaN }, off, t);
		expect(s.status).toBe('lost');
		expect(s.reason).toBe('invalid');
		expect(score(s).stars).toBe(0);
		expect(score({ ...s0, fuel: Number.NaN }).fuelLeft).toBe(0);
	});

	test('極端な始めの状態のパズルも終わる', () => {
		const p = { ...LANDER_PUZZLES[0], start: { offset: 0, height: 1e6, vx: 1e6, vy: -1e6 } };
		const r = flyLanderPuzzle(p, p.plan);
		expect(r.landed).toBe(false);
	});
});

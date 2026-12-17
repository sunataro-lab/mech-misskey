/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の軌道に乗せるゲームと、ホーマン遷移のパズル（mech.7）の計算の芯の試験

import { describe, expect, test } from 'vitest';
import {
	GAME, PLANET, ROCKET, advance, altitude, elements, energy, initialState, localVelocity, mass, remainingDv, score, separate, step,
} from '@/utility/orbit-game.js';
import type { GameState } from '@/utility/orbit-game.js';
import { ORBIT_PUZZLES, PUZZLE_BODIES, PUZZLE_TOL, bestPlan, flyPuzzle, hohmannTotal, puzzleIndexOf, puzzlePar, puzzleStar } from '@/utility/orbit-puzzles.js';
import { G0 } from '@/utility/aerospace.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

/** 円軌道（高さ h）を、エンジンを止めた状態で作る */
function circular(h: number): GameState {
	const r = PLANET.R + h;
	return { ...initialState(), y: r, vx: Math.sqrt(PLANET.mu / r), status: 'flying', maxAlt: h };
}

/** 案内どおりの飛び方（垂直に上がり、高さで傾けていき、遠点がねらいに届いたら止め、遠点で横に吹いて円にする） */
function autopilot(turnStart: number, turnEnd: number): GameState {
	let s = initialState();
	let phase: 'ascent' | 'coast' | 'circ' = 'ascent';
	while (s.t < GAME.maxTime && (s.status === 'pad' || s.status === 'flying')) {
		const h = altitude(s);
		let want = h > turnStart ? Math.min(Math.PI / 2, (h - turnStart) / (turnEnd - turnStart) * Math.PI / 2) : 0;
		const el = elements(s);
		let throttle = 0;
		if (phase === 'ascent') {
			throttle = 1;
			if (el.bound && el.ra - PLANET.R >= GAME.target) phase = 'coast';
		}
		if (phase === 'coast' && h > PLANET.atmTop && localVelocity(s).up <= 5) phase = 'circ';
		if (phase === 'circ') {
			want = Math.PI / 2;
			throttle = 1;
			if (el.bound && el.rp - PLANET.R >= GAME.target - 3000) break;
		}
		if (s.prop[s.stage] <= 0 && s.stage === 0) s = separate(s);
		const turn = Math.abs(want - s.tilt) < 0.01 ? 0 : Math.sign(want - s.tilt);
		s = advance(s, { throttle, turn }, 0.1);
	}
	return s;
}

describe('軌道に乗せるゲーム', () => {
	test('台の上ではエンジンを点けるまで動かない', () => {
		let s = initialState();
		for (let i = 0; i < 50; i++) s = step(s, { throttle: 0, turn: 0 }, 0.1);
		expect(s.status).toBe('pad');
		expect(altitude(s)).toBeCloseTo(0, 6);
	});

	test('1 段目の推力は重さより大きく、上がり始める', () => {
		const s0 = initialState();
		expect(ROCKET.stages[0].thrust).toBeGreaterThan(mass(s0) * PLANET.mu / PLANET.R ** 2);
		let s = s0;
		for (let i = 0; i < 100; i++) s = step(s, { throttle: 1, turn: 0 }, 0.1);
		expect(s.status).toBe('flying');
		expect(altitude(s)).toBeGreaterThan(100);
	});

	test('エンジンを止めた円軌道は 1 周しても高さとエネルギーがほとんど変わらない（RK4、ステップ 0.1 s）', () => {
		const s0 = circular(GAME.target);
		const e0 = energy(s0);
		const el0 = elements(s0);
		expect(el0.bound).toBe(true);
		if (!el0.bound) return;
		let s = s0;
		const n = Math.ceil(el0.period / 0.1);
		for (let i = 0; i < n; i++) s = step(s, { throttle: 0, turn: 0 }, 0.1);
		expect(rel(energy(s), e0)).toBeLessThan(1e-6);
		expect(Math.abs(altitude(s) - GAME.target)).toBeLessThan(5);
	});

	test('軌道の要素: 円は e = 0、遠点を上げると近点はそのまま', () => {
		const el = elements(circular(100e3));
		expect(el.bound && el.e).toBeLessThan(1e-9);
		const s = circular(100e3);
		const el2 = elements({ ...s, vx: s.vx * 1.05 });
		expect(el2.bound).toBe(true);
		if (!el2.bound) return;
		expect(el2.rp - PLANET.R).toBeCloseTo(100e3, -1);
		expect(el2.ra - PLANET.R).toBeGreaterThan(100e3);
		// 脱出速度を超えれば bound でない
		expect(elements({ ...s, vx: s.vx * 1.5 }).bound).toBe(false);
	});

	test('推進剤の使い方はロケット方程式に合う（真空で前へ吹き切る）', () => {
		const s0 = circular(200e3);
		const dv0 = remainingDv(s0);
		// 残りの Δv は段ごとのツィオルコフスキーの和
		const [a, b] = ROCKET.stages;
		const mTotal = ROCKET.payload + a.dry + a.prop + b.dry + b.prop;
		const expected = a.isp * G0 * Math.log(mTotal / (mTotal - a.prop)) + b.isp * G0 * Math.log((ROCKET.payload + b.dry + b.prop) / (ROCKET.payload + b.dry));
		expect(rel(dv0, expected)).toBeLessThan(1e-12);
		let s = separate(s0);
		expect(s.stage).toBe(1);
		// 円軌道で前（東）へ 20 秒吹くと、速さの増しは ve·ln(m0/m1) に近い（重力は速さに直角なので、短い噴射ではほぼ効かない）
		s = { ...s, tilt: Math.PI / 2 };
		const v0 = Math.hypot(s.vx, s.vy);
		const m0 = mass(s);
		for (let i = 0; i < 400 && s.status === 'flying'; i++) s = step(s, { throttle: 1, turn: 0 }, 0.05);
		const m1 = mass(s);
		expect(m1).toBeLessThan(m0);
		expect(rel(m0 - m1, b.thrust / (b.isp * G0) * 20)).toBeLessThan(1e-9);
		expect(rel(Math.hypot(s.vx, s.vy) - v0, b.isp * G0 * Math.log(m0 / m1))).toBeLessThan(0.02);
	});

	test('最後の段は切り離せない', () => {
		const s = separate(separate(initialState()));
		expect(s.stage).toBe(ROCKET.stages.length - 1);
		expect(separate(s)).toBe(s);
	});

	test('大気の中を速く飛ぶと抗力でエネルギーが減る', () => {
		const r = PLANET.R + 10e3;
		const s0: GameState = { ...initialState(), y: r, vx: 1500, status: 'flying', maxAlt: 10e3 };
		const s1 = step(s0, { throttle: 0, turn: 0 }, 0.1);
		expect(energy(s1)).toBeLessThan(energy(s0) - 1);
	});

	test('地面に速く当たると墜落、墜落の後は進まない', () => {
		let s: GameState = { ...initialState(), y: PLANET.R + 200, vy: -100, status: 'flying', maxAlt: 500 };
		for (let i = 0; i < 40 && s.status === 'flying'; i++) s = step(s, { throttle: 0, turn: 0 }, 0.1);
		expect(s.status).toBe('crashed');
		expect(step(s, { throttle: 1, turn: 1 }, 0.1)).toBe(s);
		expect(score(s).stars).toBe(0);
	});

	test('1 コマで積むのは maxSubsteps 回まで、ステップは maxDt まで', () => {
		const s0 = circular(GAME.target);
		const s1 = advance(s0, { throttle: 0, turn: 0 }, 100);
		expect(s1.t - s0.t).toBeCloseTo(GAME.maxSubsteps * GAME.maxDt, 9);
		const s2 = advance(s0, { throttle: 0, turn: 0 }, 0.25);
		expect(s2.t - s0.t).toBeCloseTo(0.25, 9);
	});

	test('案内どおりに飛ぶと、ねらいの軌道に Δv を残して乗れる（★3 が取れる）', () => {
		const s = autopilot(200, 25000);
		const sc = score(s);
		expect(s.status).toBe('flying');
		expect(sc.inOrbit).toBe(true);
		expect(sc.stars).toBe(3);
		expect(sc.dvLeft).toBeGreaterThan(GAME.reserveDv);
		// 星 3 つの基準は、よい飛び方で残る量より十分小さい（遊べる幅）が、全部を残せるほどではない
		expect(sc.dvLeft).toBeLessThan(GAME.reserveDv + 800);
	});

	test('傾け始めが遅すぎると軌道に乗れない（遠点ばかり上がる）', () => {
		const sc = score(autopilot(2000, 60000));
		expect(sc.stars).toBeLessThan(3);
	});
});

describe('ホーマン遷移のパズル', () => {
	test('10 問あり、鍵は重ならない', () => {
		expect(ORBIT_PUZZLES.length).toBe(10);
		expect(new Set(ORBIT_PUZZLES.map(p => p.key)).size).toBe(10);
	});

	test('どの問題も、解き方の一例で解けて星が取れる', () => {
		for (const p of ORBIT_PUZZLES) {
			const plan = bestPlan(p);
			const r = flyPuzzle(p, plan.dvs, plan.wait);
			expect(r.failure, p.key).toBeNull();
			expect(r.solved, p.key).toBe(true);
			expect(puzzleStar(p, r), p.key).toBe(true);
		}
	});

	test('LEO から GEO のホーマン遷移は教科書の値（およそ 2.43 + 1.47 km/s）', () => {
		const p = ORBIT_PUZZLES.find(x => x.key === 'geo')!;
		const { dvs } = bestPlan(p);
		expect(dvs[0]).toBeCloseTo(2426, -1);
		expect(dvs[1]).toBeCloseTo(1467, -1);
	});

	test('far はホーマン遷移では星が取れない（2 楕円遷移のほうが少ない）', () => {
		const p = ORBIT_PUZZLES.find(x => x.key === 'far')!;
		expect(hohmannTotal(p)).toBeGreaterThan(puzzlePar(p));
	});

	test('待ち合わせは、待ち時間がずれると解けない', () => {
		const p = ORBIT_PUZZLES.find(x => x.key === 'meet')!;
		const plan = bestPlan(p);
		const off = flyPuzzle(p, plan.dvs, plan.wait + 5);
		expect(off.failure).toBeNull();
		expect(off.solved).toBe(false);
		expect(off.phaseError!).toBeGreaterThan(PUZZLE_TOL.phase);
	});

	test('落ちる・飛び去る・遠すぎる・読めない入力は失敗', () => {
		const p = ORBIT_PUZZLES[0];
		expect(flyPuzzle(p, [-300, 0]).failure).toBe('crash');
		expect(flyPuzzle(p, [5000, 0]).failure).toBe('escape');
		expect(flyPuzzle(p, [700, 0]).failure).toBe('tooFar');
		expect(flyPuzzle(p, [Number.NaN, 0]).failure).toBe('input');
		expect(flyPuzzle(p, [1]).failure).toBe('input');
		expect(flyPuzzle(p, [0, 0], -1).failure).toBe('input');
		expect(flyPuzzle(p, [20000, 0]).failure).toBe('input');
		// 円の速さ（√(μ/r) ≈ 2138 m/s）より大きく後ろへ吹くと逆に回る。端の半径が合っても解けない
		const vCirc = Math.sqrt(PUZZLE_BODIES.small.mu / (PUZZLE_BODIES.small.R + 100)) * 1000;
		expect(flyPuzzle(p, [-(2 * vCirc), 0]).failure).toBe('retrograde');
		expect(flyPuzzle(p, [-(2 * vCirc), 0]).solved).toBe(false);
	});

	test('目安を超える遠回りは、解けても星がない', () => {
		const p = ORBIT_PUZZLES.find(x => x.key === 'first')!;
		// いったん高く上げてから下ろす 2 回ではねらいの円にならないので、ホーマン遷移に Δv を足して打ち消すかわりに、目安を確かめる
		const plan = bestPlan(p);
		const r = flyPuzzle(p, plan.dvs);
		expect(puzzleStar(p, { ...r, totalDv: puzzlePar(p) + 1 })).toBe(false);
	});

	test('手がかりの速さ: 解き方の一例で飛ぶと、最後の噴射の差（必要 − 今）が最後の Δv と同じ。2 回の問題は 1 回目も同じ', () => {
		for (const p of ORBIT_PUZZLES) {
			const plan = bestPlan(p);
			const r = flyPuzzle(p, plan.dvs, plan.wait);
			expect(r.guides.length, p.key).toBe(p.burns);
			const last = p.burns - 1;
			expect(r.guides[last].vNeed - r.guides[last].vNow, p.key).toBeCloseTo(plan.dvs[last], 6);
			if (p.burns <= 2) expect(r.guides[0].vNeed - r.guides[0].vNow, p.key).toBeCloseTo(plan.dvs[0], 6);
		}
	});

	test('手がかりの速さ: 1 回目の点の今の速さは円の速さ √(μ/r)。前の噴射で失敗したら次の手がかりは無い', () => {
		const p = ORBIT_PUZZLES[0];
		const b = PUZZLE_BODIES.small;
		const r = flyPuzzle(p, [0, 0]);
		expect(r.guides[0].vNow).toBeCloseTo(Math.sqrt(b.mu / (b.R + 100)) * 1000, 6);
		expect(r.guides[0].r).toBe(b.R + 100);
		expect(flyPuzzle(p, [5000, 0]).guides.length).toBe(1);
	});

	test('最初の 2 問は合格の幅が ±1%、ほかは ±0.3%。★ の目安は変わらない', () => {
		const first = ORBIT_PUZZLES.find(x => x.key === 'first')!;
		const geo = ORBIT_PUZZLES.find(x => x.key === 'geo')!;
		expect(first.tol).toBe(0.01);
		expect(ORBIT_PUZZLES.find(x => x.key === 'down')!.tol).toBe(0.01);
		for (const p of ORBIT_PUZZLES.slice(2)) expect(p.tol, p.key).toBeUndefined();
		// 1 問目: 1 回目を少し強く吹き、目標の 900 km の半径から 0.5% ほど外れても解ける
		const plan = bestPlan(first);
		const off = flyPuzzle(first, [plan.dvs[0] + 2, plan.dvs[1]]);
		const err = Math.abs(off.legs.at(-1)!.ra - (PUZZLE_BODIES.small.R + 300)) / (PUZZLE_BODIES.small.R + 300);
		expect(err).toBeGreaterThan(PUZZLE_TOL.radius);
		expect(err).toBeLessThan(0.01);
		expect(off.solved).toBe(true);
		// 静止軌道へ: 同じくらいの割合で外れると解けない
		const gplan = bestPlan(geo);
		const goff = flyPuzzle(geo, [gplan.dvs[0] + 6, gplan.dvs[1]]);
		const gerr = Math.abs(goff.legs.at(-1)!.ra - (PUZZLE_BODIES.earth.R + 35786)) / (PUZZLE_BODIES.earth.R + 35786);
		expect(gerr).toBeGreaterThan(PUZZLE_TOL.radius);
		expect(goff.solved).toBe(false);
		expect(puzzlePar(first)).toBe(254);
	});

	test('?puzzle= の鍵: 無ければ -1、知らない鍵は 1 問目', () => {
		expect(puzzleIndexOf(undefined)).toBe(-1);
		expect(puzzleIndexOf('geo')).toBe(ORBIT_PUZZLES.findIndex(p => p.key === 'geo'));
		expect(puzzleIndexOf('<script>')).toBe(0);
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 自分の翼のグライダーの、機体と飛び方の試験

import { describe, expect, test } from 'vitest';
import type { WingBuild, WingDesign, WingState } from '@/utility/wing-flight.js';
import { GLIDER } from '@/utility/glider.js';
import {
	DEFAULT_WING, WING_FLIGHT, WING_MATERIAL,
	advanceWing, betterScore, buildWing, finishWing, flyWing, meanAeroChord, rootMoment, snapDesign, sparModulus, startWing, stepWing,
	totalCoefficients, trimWing, wingCoefficients, wingSampleAt, wingScore,
} from '@/utility/wing-flight.js';

const DEG = Math.PI / 180;
const g = GLIDER.g;

function make(p: Partial<WingDesign> = {}): WingBuild {
	const b = buildWing({ ...DEFAULT_WING, ...p });
	if (typeof b === 'string') throw new Error(b);
	return b;
}

/** 地面の無い所で、決めた時間だけ飛ばす */
function cruise(b: WingBuild, s: WingState, seconds: number, each?: (s: WingState, t: number) => void): WingState {
	for (let i = 0; i < seconds / WING_FLIGHT.dt; i++) {
		s = stepWing(b, s, 0);
		each?.(s, (i + 1) * WING_FLIGHT.dt);
	}
	return s;
}

/** 釣り合った滑空の状態（speed 倍の速さで） */
function gliding(b: WingBuild, speed = 1): WingState {
	const t = trimWing(b)!;
	const gamma = -Math.atan(1 / t.ratio);
	return [0, 1000, speed * t.speed * Math.cos(gamma), speed * t.speed * Math.sin(gamma), gamma + t.alpha, 0];
}

describe('機体', () => {
	test('平面形: 面積・アスペクト比・平均空力翼弦（手計算）', () => {
		const b = make();
		// S = 1.5 × 0.2 × (1 + 0.6) / 2 = 0.24、AR = 1.5² / 0.24 = 9.375、MAC = 2/3 × 0.2 × 1.96 / 1.6
		expect(b.area).toBeCloseTo(0.24, 12);
		expect(b.aspect).toBeCloseTo(9.375, 12);
		expect(b.mac).toBeCloseTo(0.163333, 6);
		expect(meanAeroChord(0.2, 1)).toBeCloseTo(0.2, 12);
	});

	test('重さ: 発泡材は断面積 × ∫c² dy × 密度、桁は断面積 × 翼幅 × 密度。合計は部品の和', () => {
		const b = make();
		// ∫c² dy = 1.5 × 0.2² × 1.96 / 3 = 0.0392、断面積は約 0.082 c²
		expect(b.parts.foam).toBeCloseTo(25 * b.section.area * 0.0392, 9);
		expect(b.parts.spar).toBeCloseTo(2 * 0.005 * 0.003 * 1.5 * 450, 9);
		expect(b.mass).toBeCloseTo(Object.values(b.parts).reduce((s, v) => s + v, 0), 9);
		expect(b.loading).toBeCloseTo(b.mass * 9.81 / 0.24, 9);
		// 手で投げる大きさのグライダー
		expect(b.mass).toBeGreaterThan(0.15);
		expect(b.mass).toBeLessThan(0.5);
	});

	test('重心を前に出すほど、機首のおもりで重くなる', () => {
		expect(make({ cg: 0 }).parts.ballast).toBeGreaterThan(make({ cg: 30 }).parts.ballast);
	});

	test('桁: 断面係数と曲げモーメント（手計算）', () => {
		// 高さ 24 mm: I = 5 × (24³ − 18³) / 12 = 3330 mm⁴、Z = I / 12 = 277.5 mm³
		expect(sparModulus(0.024) * 1e9).toBeCloseTo(277.5, 6);
		// 帯 2 枚より低い 5 mm: 5 × 5³ / 12 / 2.5 = 20.833 mm³
		expect(sparModulus(0.005) * 1e9).toBeCloseTo(20.8333, 3);
		// 楕円の分布を数値で積んだ値（半分の翼、10 N、翼幅 2 m）
		let m = 0;
		const n = 20000;
		for (let i = 0; i < n; i++) {
			const y = (i + 0.5) / n;
			m += 10 * 2 / Math.PI * Math.sqrt(1 - y * y) * y / n;
		}
		expect(rootMoment(10, 2)).toBeCloseTo(m, 5);
	});

	test('細長い翼・薄い翼・速い投げで応力が上がり、折れるものがある', () => {
		expect(make().sparRatio).toBeLessThan(1);
		const slim = make({ span: 3, root: 0.12, taper: 0.5, speed: 12 });
		expect(slim.sparRatio).toBeGreaterThan(1);
		// 荷重が投げる速さで決まるときは、速さの 2 乗に比例する
		expect(make({ speed: 16 }).sparRatio / make({ speed: 12 }).sparRatio).toBeCloseTo((16 / 12) ** 2, 9);
		// ゆっくり投げるときは、設計の荷重倍数（重さの 3 倍）で見る
		const slow = make({ speed: 3 });
		expect(slow.sparMoment).toBeCloseTo(3 * slow.mass * 9.81 * 1.5 / (3 * Math.PI), 9);
	});

	test('飛ばせない設計は理由を返す', () => {
		expect(buildWing({ ...DEFAULT_WING, span: 0.4, root: 0.4, taper: 1 })).toBe('aspect');
		expect(buildWing({ ...DEFAULT_WING, root: 0.4, taper: 1, tailArm: 0.2 })).toBe('overlap');
		expect(buildWing({ ...DEFAULT_WING, upper: [0.02, 0.018, 0.012, 0.005], lower: [-0.01, -0.01, -0.006, -0.003] })).toBe('thin');
		// 反りの強い形は、揚力 0 の迎角が −10° を下回る
		expect(buildWing({ ...DEFAULT_WING, upper: [0.08, 0.19, 0.19, 0.12], lower: [-0.01, 0.07, 0.1, 0.07] })).toBe('zeroLift');
	});
});

describe('静安定', () => {
	test('静安定の余裕は −dCm/dCL と合う', () => {
		for (const p of [{}, { cg: 20 }, { cg: 70 }, { tailArea: 40, tailArm: 1 }]) {
			const b = make(p);
			const a0 = b.alpha0 + 2 * DEG;
			const lo = totalCoefficients(b, a0 - 0.2 * DEG);
			const hi = totalCoefficients(b, a0 + 0.2 * DEG);
			// 抗力の腕と、前後の力の向きの分だけずれる
			expect(Math.abs(-(hi.cm - lo.cm) / (hi.cl - lo.cl) - b.staticMargin)).toBeLessThan(0.02);
		}
	});

	test('中立点は尾翼を広く・遠くすると後ろへ動き、重心の位置によらない', () => {
		expect(make({ tailArea: 30 }).neutralPoint).toBeGreaterThan(make().neutralPoint);
		expect(make({ tailArm: 0.8 }).neutralPoint).toBeGreaterThan(make().neutralPoint);
		expect(make({ cg: 60 }).neutralPoint).toBeCloseTo(make().neutralPoint, 12);
	});

	test('重心が中立点より前なら、傾きのずれは収まる。後ろなら発散する', () => {
		const spread = (b: WingBuild, seconds: number) => {
			const s0: WingState = [0, 1000, 5, 0, 2 * DEG, 0];
			let biggest = 0;
			const other: WingState = [0, 1000, 5, 0, 2.1 * DEG, 0];
			let o = other;
			cruise(b, s0, seconds, (s) => {
				o = stepWing(b, o, 0);
				biggest = Math.abs(o[4] - s[4]);
			});
			return biggest / (0.1 * DEG);
		};
		// 短い周期の揺れが収まる 0.6 秒のあとで比べる
		expect(spread(make({ cg: 20 }), 0.6)).toBeLessThan(1);
		expect(spread(make({ cg: 100, tailArea: 5 }), 0.6)).toBeGreaterThan(2);
	});
});

describe('定常の滑空', () => {
	test('釣り合いの式（W cos γ = L、W sin γ = D）を満たす速さと角度', () => {
		const b = make();
		const t = trimWing(b)!;
		const { cl, cd, cm } = totalCoefficients(b, t.alpha);
		const q = 1.225 / 2 * t.speed ** 2 * b.area;
		const gamma = Math.atan(cd / cl);
		expect(cm).toBeCloseTo(0, 9);
		expect(q * cl).toBeCloseTo(b.mass * g * Math.cos(gamma), 9);
		expect(q * cd).toBeCloseTo(b.mass * g * Math.sin(gamma), 9);
		expect(t.sink).toBeCloseTo(t.speed * Math.sin(gamma), 9);
		// 揚力の大半は主翼。揚力線理論の傾き × (α − α₀) に近い
		expect(Math.abs(cl / (b.slope * (t.alpha - b.alpha0)) - 1)).toBeLessThan(0.1);
	});

	test('釣り合った状態から始めると、同じ速さと角度のまま飛ぶ', () => {
		const b = make();
		const s0 = gliding(b);
		const s = cruise(b, s0, 20);
		expect(s[2]).toBeCloseTo(s0[2], 4);
		expect(s[3]).toBeCloseTo(s0[3], 4);
		expect(s[4]).toBeCloseTo(s0[4], 5);
		expect(-s[0] / (s[1] - 1000)).toBeCloseTo(trimWing(b)!.ratio, 3);
	});

	/** 少し速くした滑空から始めて、速さの山の間隔を測る */
	function phugoid(b: WingBuild, seconds: number): number {
		const peaks: number[] = [];
		let v1 = 0;
		let v2 = 0;
		cruise(b, gliding(b, 1.03), seconds, (s, at) => {
			const v = Math.hypot(s[2], s[3]);
			if (at > 0.5 && v1 > v2 && v1 >= v) peaks.push(at);
			v2 = v1;
			v1 = v;
		});
		expect(peaks.length).toBeGreaterThan(2);
		return (peaks[peaks.length - 1] - peaks[0]) / (peaks.length - 1);
	}

	test('縦のゆっくりした揺れ（フゴイド）の周期は、重い機体では目安 √2 π V / g に近い', () => {
		const b = { ...make(), mass: make().mass * 50 };
		const lanchester = Math.SQRT2 * Math.PI * trimWing(b)!.speed / g;
		expect(Math.abs(phugoid(b, 80) / lanchester - 1)).toBeLessThan(0.1);
	});

	test('軽い機体では、回転の減衰の分だけ周期が伸びる: √2 π V / g × √((余裕 + Δ) / 余裕)、Δ = ρ S at (St/S) lt² / (2 m c)', () => {
		// 迎角が一定でなく、回る速さに比例して尾翼の迎角が増える分を入れた目安（操縦の余裕と静安定の余裕の比）
		for (const p of [{}, { cg: 20 }]) {
			const b = make(p);
			const extra = 1.225 * b.area * b.tailSlope * b.tailArea / b.area * b.tailArm ** 2 / (2 * b.mass * b.mac);
			const period = Math.SQRT2 * Math.PI * trimWing(b)!.speed / g * Math.sqrt((b.staticMargin + extra) / b.staticMargin);
			expect(Math.abs(phugoid(b, 30) / period - 1)).toBeLessThan(0.1);
		}
	});

	test('重心が後ろすぎると、釣り合う迎角が無い', () => {
		expect(trimWing(make({ cg: 70 }))).toBeNull();
	});
});

describe('失速', () => {
	test('手前は揚力線理論の傾き、先は平板の目安（2 sin α cos α、2 sin² α）に移り、途中で飛ばない', () => {
		const b = make();
		expect(wingCoefficients(b, b.alpha0 + 5 * DEG).cl).toBeCloseTo(b.slope * 5 * DEG, 12);
		const deep = wingCoefficients(b, 45 * DEG);
		expect(deep.stall).toBe(1);
		expect(deep.cl).toBeCloseTo(1, 12);
		expect(deep.cd).toBeCloseTo(1 + 0.004 + 0.02 * b.section.thickness, 9);
		// 平板の圧力の中心は 45° で翼弦の 3/8。空力中心より後ろなので、頭下げ
		expect(deep.cm).toBeCloseTo(-2 * Math.SQRT1_2 * (0.375 - b.aeroCenter), 12);
		for (let a = -180; a < 180; a += 0.1) {
			const p = wingCoefficients(b, a * DEG);
			const n = wingCoefficients(b, (a + 0.1) * DEG);
			expect(Math.abs(n.cl - p.cl)).toBeLessThan(0.05);
			expect(Math.abs(n.cd - p.cd)).toBeLessThan(0.05);
			expect(p.cd).toBeGreaterThan(0);
		}
	});

	test('失速は、誘導の分を引いた有効迎角で始まる（翼の迎角では a₀/a 倍遅い）', () => {
		const b = make();
		const at = b.alpha0 + b.stall * b.slope2d / b.slope;
		expect(wingCoefficients(b, at - 0.01 * DEG).stall).toBe(0);
		expect(wingCoefficients(b, at + 0.5 * DEG).stall).toBeGreaterThan(0);
		expect(at).toBeGreaterThan(b.alpha0 + b.stall);
	});
});

describe('飛ばす', () => {
	test('初めの設計は、失速も宙返りもせずに 80 m 以上進む', () => {
		const f = flyWing(make());
		expect(f.distance).toBeGreaterThan(80);
		expect(f.loops).toBe(0);
		expect(f.stalled).toBe(false);
		expect(f.timedOut).toBe(false);
		// 高さ 20 m と投げた勢いを、滑空比で割り戻した距離を大きく超えない
		const b = make();
		const height = 20 + b.design.speed ** 2 / (2 * g);
		expect(f.distance).toBeLessThan(trimWing(b)!.ratio * height * 1.05);
	});

	test('重心を後ろに下げると宙返りして落ち、前に出しすぎると急降下する', () => {
		const good = flyWing(make());
		const aft = flyWing(make({ cg: 70 }));
		expect(aft.loops).toBeGreaterThanOrEqual(1);
		expect(aft.distance).toBeLessThan(good.distance / 3);
		const nose = flyWing(make({ cg: -20 }));
		expect(nose.distance).toBeLessThan(good.distance / 2);
		expect(nose.time).toBeLessThan(good.time / 4);
		expect(nose.loops).toBe(0);
	});

	test('向かい風では、前に進む距離が減る', () => {
		expect(flyWing(make(), WING_FLIGHT.headwind).distance).toBeLessThan(flyWing(make()).distance);
	});

	test('止まった空気の中では、力学的エネルギーがほとんど増えない（宙返りでも）', () => {
		for (const p of [{}, { cg: 70 }, { speed: 14, angle: 40 }]) {
			const b = make(p);
			const run = startWing(b);
			const energy = () => b.mass * (g * run.state[1] + (run.state[2] ** 2 + run.state[3] ** 2) / 2) + b.inertia * run.state[5] ** 2 / 2;
			const first = energy();
			let prev = first;
			while (!advanceWing(run, 20)) {
				const e = energy();
				// 零揚力のモーメントの分は、回転に仕事をする
				expect(e).toBeLessThan(prev + 0.002 * first);
				prev = e;
			}
			expect(prev).toBeLessThan(first);
		}
	});

	test('刻みを半分にしても、着く所はほとんど変わらない', () => {
		const b = make();
		let s: WingState = [0, 20, 8, 0, 0, 0];
		while (s[1] > 0) s = stepWing(b, s, 0, WING_FLIGHT.dt / 2);
		const d = flyWing(b).distance;
		expect(Math.abs(s[0] - d)).toBeLessThan(0.1);
	});

	test('少しずつ計算しても、一度に計算しても同じ結果。同じ設計なら毎回同じ', () => {
		const b = make({ angle: 10 });
		const run = startWing(b);
		while (!advanceWing(run, 7));
		expect(finishWing(run)).toEqual(flyWing(b));
		expect(flyWing(make({ angle: 10 }))).toEqual(flyWing(b));
	});

	test('範囲の端の設計でも、有限の結果で終わる', () => {
		const corners = [0, 1].flatMap(i => [0, 1].flatMap(j => [0, 1].map(k => [i, j, k])));
		let flown = 0;
		for (const [i, j, k] of corners) {
			const b = buildWing(snapDesign({
				...DEFAULT_WING,
				span: i ? 3 : 0.4, root: i ? 0.4 : 0.1, taper: j ? 1 : 0.2,
				cg: k ? 100 : -20, tailArea: j ? 50 : 5, tailArm: k ? 2 : 0.4, tailAngle: j ? 5 : -10, speed: i ? 20 : 3, angle: k ? 45 : -20,
			}));
			if (typeof b === 'string') continue;
			for (const wind of [0, WING_FLIGHT.headwind]) {
				const f = flyWing(b, wind);
				expect(Number.isFinite(f.distance) && Number.isFinite(f.time) && Number.isFinite(f.maxHeight)).toBe(true);
				expect(f.time).toBeLessThanOrEqual(WING_FLIGHT.maxTime);
				// 投げた勢いと高さ（と風の分）より速くはならない
				const vMax = Math.sqrt((b.design.speed + wind) ** 2 + 2 * g * 20) + wind;
				f.samples.forEach(s => expect(Math.hypot(s.vx, s.vy)).toBeLessThan(vMax * 1.05));
				flown++;
			}
		}
		expect(flown).toBeGreaterThan(8);
	});

	test('時刻での補間', () => {
		const f = flyWing(make());
		expect(wingSampleAt(f.samples, -1)).toBe(f.samples[0]);
		expect(wingSampleAt(f.samples, 1e9)).toBe(f.samples[f.samples.length - 1]);
		const [a, b] = [f.samples[10], f.samples[11]];
		expect(wingSampleAt(f.samples, (a.t + b.t) / 2).pitch).toBeCloseTo((a.pitch + b.pitch) / 2, 12);
	});

	test('遊び方ごとの点', () => {
		const f = { ...flyWing(make()), distance: 57.5, time: 12 };
		expect(wingScore('far', f)).toBe(57.5);
		expect(wingScore('long', f)).toBe(12);
		expect(wingScore('aim', f)).toBe(2.5);
		expect(betterScore('aim', 1, 2)).toBe(true);
		expect(betterScore('far', 1, 2)).toBe(false);
	});

	test('材料の値を変えたら、この試験の手計算も直す', () => {
		expect([WING_MATERIAL.foam, WING_MATERIAL.sparWidth, WING_MATERIAL.sparThickness, WING_MATERIAL.sparDensity]).toEqual([25, 0.005, 0.003, 450]);
	});
});

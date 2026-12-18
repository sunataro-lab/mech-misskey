/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[arm6 …]（6 軸アームの逆運動学）の試験。順 → 逆 → 順で戻ることを見る

import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { eulerZYX, forwardArm6, inverseArm6, lerpPose6, parseArm6, rotationError, singularity, wristCenter } from '@/utility/arm6.js';
import type { Arm6Pose } from '@/utility/arm6.js';

// 毎回同じ並びの疑似乱数（線形合同法）
function rng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

function angleDiff(a: number, b: number): number {
	return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

const dims = parseArm6('')!;

describe('順運動学', () => {
	test('全部 0 の姿勢の手先の位置は DH の表どおり', () => {
		// θ = 0: 肩から x に a2、肘の先で x に a3。3 軸のあとの z は下向きなので、d4 と d6 は下に。手先は (a2 + a3, 0, d1 − d4 − d6)
		const f = forwardArm6(dims, [0, 0, 0, 0, 0, 0]);
		expect(f.p[0]).toBeCloseTo(dims.a2 + dims.a3, 12);
		expect(f.p[1]).toBeCloseTo(0, 12);
		expect(f.p[2]).toBeCloseTo(dims.d1 - dims.d4 - dims.d6, 12);
		// 手首の中心は 4・5 軸の原点（同じ点）
		expect(f.points[4]).toEqual(f.points[5]);
	});

	test('ZYX のオイラー角: pitch 90° で手先の z 軸は +X', () => {
		const R = eulerZYX(0, 90, 0);
		expect(R[0][2]).toBeCloseTo(1, 12);
		expect(R[2][2]).toBeCloseTo(0, 12);
		const Rz = eulerZYX(90, 0, 0);
		expect(Rz[1][0]).toBeCloseTo(1, 12);
	});
});

describe('逆運動学', () => {
	test('乱数の姿勢 500 個で、8 つの解が全部目標に届き、元の姿勢がその中にある', () => {
		const r = rng(12345);
		for (let t = 0; t < 500; t++) {
			const q = Array.from({ length: 6 }, () => (2 * r() - 1) * Math.PI) as Arm6Pose;
			const f = forwardArm6(dims, q);
			const res = inverseArm6(dims, f.p, f.R);
			expect(res.kind).toBe('ok');
			if (res.kind !== 'ok') continue;
			expect(res.solutions.length).toBe(8);
			let found = false;
			for (const s of res.solutions) {
				const g = forwardArm6(dims, s.pose);
				expect(Math.hypot(g.p[0] - f.p[0], g.p[1] - f.p[1], g.p[2] - f.p[2])).toBeLessThan(1e-9);
				expect(rotationError(g.R, f.R)).toBeLessThan(1e-9);
				if (s.pose.every((v, i) => angleDiff(v, q[i]) < 1e-6)) found = true;
			}
			expect(found).toBe(true);
		}
	});

	test('寸法を変えても（a3 = 0、d6 = 0 を含む）戻る', () => {
		const r = rng(7);
		for (const src of ['d1=1 a2=2 a3=0 d4=1.5 d6=0.3', 'd1=0 a2=1 a3=0.4 d4=0 d6=0', 'a2=0.3 a3=0.1 d4=0.8 d6=0.05']) {
			const d = parseArm6(src)!;
			expect(d).not.toBeNull();
			for (let t = 0; t < 100; t++) {
				const q = Array.from({ length: 6 }, () => (2 * r() - 1) * Math.PI) as Arm6Pose;
				const f = forwardArm6(d, q);
				const res = inverseArm6(d, f.p, f.R);
				expect(res.kind).toBe('ok');
				if (res.kind !== 'ok') continue;
				for (const s of res.solutions) {
					const g = forwardArm6(d, s.pose);
					expect(Math.hypot(g.p[0] - f.p[0], g.p[1] - f.p[1], g.p[2] - f.p[2])).toBeLessThan(1e-9);
					expect(rotationError(g.R, f.R)).toBeLessThan(1e-9);
				}
			}
		}
	});

	test('特異姿勢の近く: 手首（θ5 = 0）・肩（手首の中心が 1 軸の上）でも目標に届く', () => {
		const wrist: Arm6Pose = [0.3, 0.8, -0.4, 0.5, 0, -0.7];
		const shoulder: Arm6Pose = [0.2, 0, 0, 0.4, 0.9, 0.1];
		// 肩の特異: 手首の中心の水平の距離 r = a2 cos θ2 + a3 cos(θ2 + θ3) + d4 sin(θ2 + θ3) が 0。
		// a3 = 0、a2 = d4、θ2 = 45°、θ3 = 180° で a2 cos 45° − d4 sin 45° = 0
		const dsh = parseArm6('d1=0.4 a2=0.45 a3=0 d4=0.45 d6=0.1')!;
		shoulder[1] = Math.PI / 4;
		shoulder[2] = Math.PI;
		for (const [d, q] of [[dims, wrist], [dsh, shoulder]] as const) {
			const f = forwardArm6(d, q);
			const res = inverseArm6(d, f.p, f.R);
			expect(res.kind).toBe('ok');
			if (res.kind !== 'ok') continue;
			for (const s of res.solutions) {
				const g = forwardArm6(d, s.pose);
				expect(Math.hypot(g.p[0] - f.p[0], g.p[1] - f.p[1], g.p[2] - f.p[2])).toBeLessThan(1e-9);
				expect(rotationError(g.R, f.R)).toBeLessThan(1e-9);
			}
		}
		expect(Math.abs(singularity(dims, wrist).wrist)).toBeLessThan(1e-12);
		const pc = wristCenter(dsh, forwardArm6(dsh, shoulder).p, forwardArm6(dsh, shoulder).R);
		expect(Math.hypot(pc[0], pc[1])).toBeLessThan(1e-12);
		const res = inverseArm6(dsh, forwardArm6(dsh, shoulder).p, forwardArm6(dsh, shoulder).R);
		expect(res.kind === 'ok' && res.shoulderSingular).toBe(true);
	});

	test('届かない目標と、伸びきりの境界', () => {
		const R = eulerZYX(0, 90, 0);
		expect(inverseArm6(dims, [5, 0, 0.4], R)).toEqual({ kind: 'out', tooFar: true });
		// 手首の中心を肩に重ねると、近すぎる（a2 と前の腕の長さが違うとき）
		const d = parseArm6('a2=0.6 a3=0 d4=0.3 d6=0.1')!;
		expect(inverseArm6(d, [0.1, 0, 0.4], R)).toEqual({ kind: 'out', tooFar: false });
		// 伸びきり（肘の特異）
		const straight = forwardArm6(dims, [0, 0, -Math.atan2(-dims.d4, dims.a3), 0, 0.5, 0]);
		const res = inverseArm6(dims, straight.p, straight.R);
		expect(res.kind === 'ok' && res.elbowSingular).toBe(true);
	});

	test('補間は近い回り方で、端は両方の姿勢に一致する', () => {
		const a: Arm6Pose = [3, 0, 0, 0, 0, 0];
		const b: Arm6Pose = [-3, 0, 0, 0, 0, 1];
		expect(lerpPose6(a, b, 0)).toEqual(a);
		const end = lerpPose6(a, b, 1);
		expect(angleDiff(end[0], b[0])).toBeLessThan(1e-12);
		// 3 → −3 は π を越える短い方（増える向き）
		expect(lerpPose6(a, b, 0.5)[0]).toBeGreaterThan(3);
	});
});

describe('読み取り', () => {
	test('既定値・範囲の外・知らない名前', () => {
		expect(parseArm6('')).toMatchObject({ d1: 0.4, a2: 0.45, x: 0.5, pitch: 90 });
		expect(parseArm6('a2=0')).toBeNull();
		expect(parseArm6('a3=0 d4=0')).toBeNull();
		expect(parseArm6('pitch=100')).toBeNull();
		expect(parseArm6('foo=1')).toBeNull();
		expect(parseArm6('x=1 x=2')).toBeNull();
		expect(parseArm6('a2=1000 a3=0.0001 d4=0')).toBeNull();
	});
});

describe('$[arm6] の登録', () => {
	test('MFM_TAGS・上限・工房の一覧にあり、サンプルが届く', () => {
		expect(MFM_TAGS).toContain('arm6');
		expect(MECH_MFM_LIMITS.arm6).toBe(2);
		const e = MFM_CATALOG.find(x => x.name === 'arm6')!;
		expect(e.field).toBe('mechanism');
		const input = parseArm6(exampleBody(e)!)!;
		expect(input).not.toBeNull();
		const res = inverseArm6(input, [input.x, input.y, input.z], eulerZYX(input.yaw, input.pitch, input.roll));
		expect(res.kind).toBe('ok');
	});
});

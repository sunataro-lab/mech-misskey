/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の mech.12 の直し（arm6 の角の畳み方・選んだ枝の解の番号）の試験

import { describe, expect, test } from 'vitest';
import { eulerZYX, foldDeg, inverseArm6, parseArm6, rotationError, solutionIndexOf } from '@/utility/arm6.js';
import type { Arm6Result } from '@/utility/arm6.js';
import { clampAngles } from '@/utility/mech-view3d.js';

describe('foldDeg（yaw・roll をスライダーの −180〜180 に畳む）', () => {
	test('範囲の中の値はそのまま（±180 も）', () => {
		for (const d of [-180, -179.5, -90, 0, 45, 179.9, 180]) expect(foldDeg(d)).toBe(d);
	});

	test('範囲の外の値は −180〜180 に入る', () => {
		expect(foldDeg(360)).toBeCloseTo(0, 12);
		expect(foldDeg(-360)).toBeCloseTo(0, 12);
		expect(foldDeg(270)).toBeCloseTo(-90, 12);
		expect(foldDeg(-270)).toBeCloseTo(90, 12);
		expect(foldDeg(190)).toBeCloseTo(-170, 12);
		expect(foldDeg(-190)).toBeCloseTo(170, 12);
		for (let d = -360; d <= 360; d += 7.5) {
			const f = foldDeg(d);
			expect(f).toBeGreaterThanOrEqual(-180);
			expect(f).toBeLessThanOrEqual(180);
		}
	});

	test('畳んでも目標の向き（回転行列）は変わらない', () => {
		for (const [yaw, pitch, roll] of [[270, 30, -300], [-350, -60, 200], [360, 90, -360], [181, 0, -181]]) {
			const a = eulerZYX(yaw, pitch, roll);
			const b = eulerZYX(foldDeg(yaw), pitch, foldDeg(roll));
			expect(rotationError(a, b)).toBeLessThan(1e-12);
		}
	});

	test('MFM で読める ±360 の端も畳める', () => {
		const n = parseArm6('yaw=360 roll=-360');
		expect(n).not.toBeNull();
		expect(foldDeg(n!.yaw)).toBeCloseTo(0, 12);
		expect(foldDeg(n!.roll)).toBeCloseTo(0, 12);
	});
});

describe('solutionIndexOf（選んだ枝の解の番号）', () => {
	const dims = parseArm6('')!;

	test('届くときは 8 つの枝のどれにも番号がある', () => {
		const res = inverseArm6(dims, [dims.x, dims.y, dims.z], eulerZYX(dims.yaw, dims.pitch, dims.roll));
		expect(res.kind).toBe('ok');
		const seen = new Set<number>();
		for (const shoulder of [0, 1] as const) {
			for (const elbow of [0, 1] as const) {
				for (const wrist of [0, 1] as const) {
					const i = solutionIndexOf(res, { shoulder, elbow, wrist });
					expect(i).not.toBeNull();
					seen.add(i!);
				}
			}
		}
		expect(seen.size).toBe(8);
	});

	test('届かないときと、結果が無いときは null（「解 1／n」と出さない）', () => {
		const far = inverseArm6(dims, [100, 0, 0], eulerZYX(0, 90, 0));
		expect(far.kind).toBe('out');
		expect(solutionIndexOf(far, { shoulder: 0, elbow: 0, wrist: 0 })).toBeNull();
		expect(solutionIndexOf(null, { shoulder: 0, elbow: 0, wrist: 0 })).toBeNull();
	});

	test('その枝の解が欠けているときは null', () => {
		const res = inverseArm6(dims, [dims.x, dims.y, dims.z], eulerZYX(dims.yaw, dims.pitch, dims.roll));
		if (res.kind !== 'ok') throw new Error('届くはず');
		const partial: Arm6Result = { ...res, solutions: res.solutions.filter(s => s.branch.wrist === 0) };
		expect(solutionIndexOf(partial, { shoulder: 1, elbow: 1, wrist: 1 })).toBeNull();
		expect(solutionIndexOf(partial, { shoulder: 1, elbow: 1, wrist: 0 })).not.toBeNull();
	});
});

describe('3D の図の見下ろす角（ボタンで 10° ずつ）', () => {
	test('上下のボタンを押し続けても ±89° で止まり、yaw は変わらない', () => {
		let [yaw, pitch] = [-35, 25];
		for (let k = 0; k < 20; k++) [yaw, pitch] = clampAngles(yaw, pitch + 10);
		expect(pitch).toBe(89);
		expect(yaw).toBe(-35);
		for (let k = 0; k < 40; k++) [yaw, pitch] = clampAngles(yaw, pitch - 10);
		expect(pitch).toBe(-89);
		expect(yaw).toBe(-35);
	});
});

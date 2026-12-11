/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の mech.5 で直した、前の版（mech.4）の不具合の試験

import { describe, expect, test } from 'vitest';
import { gearDims, parseGear } from '@/utility/gear.js';
import { hasRepeatedAxisRoot, nyquist, poleZero } from '@/utility/control-complex.js';
import { parseTransferFunction } from '@/utility/control.js';
import { emptyDoc, outputTorque, solveSandbox } from '@/utility/gear-sandbox.js';
import type { SandboxDoc, SandboxPart, Shaft } from '@/utility/gear-sandbox.js';
import { parseRa } from '@/utility/drawing-symbols.js';

describe('歯車: かみ合いが成り立たない転位の組', () => {
	test('inv αw ≤ 0 の組は寸法を出さない', () => {
		const r = gearDims(parseGear('m2 z20 z20 x=-1,-1')!);
		expect(r.noMesh).toBe(true);
		expect(r.pair).toBeNull();
		// 1 枚ずつの寸法は出す
		expect(r.gears.length).toBe(2);
	});

	test('ふつうの組はこれまでどおり', () => {
		const r = gearDims(parseGear('m2 z20 z40')!);
		expect(r.noMesh).toBe(false);
		expect(r.pair!.a).toBeCloseTo(60, 9);
		expect(r.pair!.operatingAngle).toBeCloseTo(20, 9);
		const s = gearDims(parseGear('m2 z12 z30 x=0.5,0')!);
		expect(s.noMesh).toBe(false);
		expect(s.pair!.operatingAngle).toBeGreaterThan(20);
	});
});

describe('極の配置: 虚軸の上の重根', () => {
	test('重根なら不安定、単根なら安定限界', () => {
		expect(poleZero(parseTransferFunction('1/s^2')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s^2+4)^2')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s(s+1))')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/(s^2+4)')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/((s+1)^2)')).stability).toBe('stable');
	});

	test('数値の計算で割れた重根もまとめて見る', () => {
		expect(hasRepeatedAxisRoot([[1e-9, 2], [-1e-9, 2.0000001], [1e-9, -2], [-1e-9, -2.0000001]])).toBe(true);
		expect(hasRepeatedAxisRoot([[0, 2], [0, -2], [0, 3], [0, -3]])).toBe(false);
		// 近いだけの別々の単根（±j と ±1.0005j）は重根でない
		expect(hasRepeatedAxisRoot([[0, 1], [0, -1], [0, 1.0005], [0, -1.0005]])).toBe(false);
	});

	test('近い 2 つの単根は安定限界、3 重根は不安定', () => {
		expect(poleZero(parseTransferFunction('1/((s^2+1)(s^2+1.001))')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/s^3')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s^2+1)^3')).stability).toBe('unstable');
	});

	test('ナイキスト: 閉ループの極が虚軸の上の重根なら印を立てる', () => {
		// 閉ループの特性多項式 den + num = s^4 + 2 s^2 + 1 = (s^2 + 1)^2 になる例（den = s^4、num = 2 s^2 + 1）
		const r = nyquist(parseTransferFunction('(2s^2+1)/s^4'), [-2, 2], 50);
		expect(r.closedAxisRepeated).toBe(true);
		const q = nyquist(parseTransferFunction('1/(s+1)'), [-2, 2], 50);
		expect(q.closedAxisRepeated).toBe(false);
	});
});

describe('歯車の砂場: 動力の合計', () => {
	const shaft = (id: string, x: number, y: number, extra: Partial<Shaft> = {}): Shaft => ({ id, x, y, mount: null, motor: null, brake: false, output: false, ...extra });
	const gear = (id: string, s: string, z: number): SandboxPart => ({ id, kind: 'gear', shaft: s, layer: 0, z, m: 2 });
	const doc = (shafts: Shaft[], parts: SandboxPart[]): SandboxDoc => ({ ...emptyDoc(), shafts, parts, belts: [] });

	test('逆向きに回るモーター 2 つの動力が打ち消し合わない', () => {
		// a は +100 rpm・1 N·m、b は −50 rpm・2 N·m（かみ合いで向きが逆になるので食い違わない）
		const d = doc(
			[shaft('a', 0, 0, { motor: { rpm: 100, torque: 1 } }), shaft('b', 60, 0, { motor: { rpm: -50, torque: 2 } }), shaft('c', 0, 60, { output: true })],
			[gear('g1', 'a', 20), gear('g2', 'b', 40), gear('g3', 'c', 40)],
		);
		const sol = solveSandbox(d);
		expect(sol.jammed).toBe(false);
		const k = 2 * Math.PI / 60;
		expect(sol.power).toBeCloseTo(1 * 100 * k + 2 * 50 * k, 9);
		// 出力の軸 c は a とかみ合って −50 rpm
		expect(sol.shafts.c.rpm).toBeCloseTo(-50, 9);
		expect(outputTorque(sol, 'c')!).toBeCloseTo(-(1 * 100 * k + 2 * 50 * k) / (50 * k), 9);
	});
});

describe('表面粗さ: プロトタイプの名前を通さない', () => {
	test('constructor などは読めない', () => {
		expect(parseRa('constructor')).toBeNull();
		expect(parseRa('1.6 toString')).toBeNull();
		expect(parseRa('__proto__')).toBeNull();
		expect(parseRa('1.6 any')).not.toBeNull();
	});
});

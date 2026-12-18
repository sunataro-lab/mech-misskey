/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[frame3d …]（立体骨組み）の試験。手計算の値と比べる

import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { boundingSphere, clampAngles, rotateView } from '@/utility/mech-view3d.js';
import { autoScale, deformedShape, FRAME3D_MAX_LENGTH, Frame3dError, memberAxes, parseFrame3d, parseSection, solveFrame3d } from '@/utility/frame3d.js';

function errCode(src: string): string {
	try {
		solveFrame3d(parseFrame3d(src));
	} catch (err) {
		if (err instanceof Frame3dError) return err.code;
		throw err;
	}
	return 'ok';
}

const E = 200e3; // N/mm²

/** 反力と荷重の、原点まわりのモーメントの合計 [kN·m]（節点の座標は m） */
function momentSum(model: ReturnType<typeof parseFrame3d>, res: ReturnType<typeof solveFrame3d>): number[] {
	const sum = [0, 0, 0];
	const add = (node: number, f: number[]) => {
		const [x, y, z] = model.nodes[node];
		sum[0] += f[3] + y * f[2] - z * f[1];
		sum[1] += f[4] + z * f[0] - x * f[2];
		sum[2] += f[5] + x * f[1] - y * f[0];
	};
	for (const r of res.reactions) add(r.node, r.r);
	for (const l of model.loads) add(l.node, l.f);
	return sum;
}

describe('断面', () => {
	test('円・鋼管・長方形・箱の値', () => {
		const pipe = parseSection('pipe:114.3x4.5')!;
		const d = 114.3 - 9;
		expect(pipe.A).toBeCloseTo(Math.PI * (114.3 ** 2 - d ** 2) / 4, 6);
		expect(pipe.Iy).toBeCloseTo(Math.PI * (114.3 ** 4 - d ** 4) / 64, 3);
		expect(pipe.J).toBeCloseTo(2 * pipe.Iy, 3);
		const rect = parseSection('rect:100×200')!;
		expect(rect.Iz).toBeCloseTo(100 * 200 ** 3 / 12, 3);
		expect(rect.Iy).toBeCloseTo(200 * 100 ** 3 / 12, 3);
		// 正方形のねじり定数は 0.1406 a⁴ ほど
		expect(parseSection('rect:100x100')!.J / 1e8).toBeCloseTo(0.1406, 2);
		const box = parseSection('box:100x100x5')!;
		expect(box.A).toBeCloseTo(100 * 100 - 90 * 90, 6);
		expect(box.J).toBeCloseTo(4 * 95 ** 4 * 5 / (4 * 95), 3);
		expect(parseSection('pipe:100x50')).toBeNull();
		expect(parseSection('hex:10')).toBeNull();
		expect(parseSection('rect:10')).toBeNull();
	});
});

describe('部材の向き', () => {
	test('水平の部材は y\' が上、鉛直の部材は y\' が X', () => {
		const h = memberAxes([0, 0, 0], [3, 0, 0], 0);
		expect(h.ey.map(v => v + 0)).toEqual([0, 0, 1]);
		expect(h.ez.map(v => Math.round(v) + 0)).toEqual([0, -1, 0]);
		const v = memberAxes([0, 0, 0], [0, 0, 3], 0);
		expect(v.ey.map(x => x + 0)).toEqual([1, 0, 0]);
		const s = memberAxes([0, 0, 0], [1, 1, 1], 0);
		expect(s.ey[2]).toBeGreaterThan(0);
		expect(Math.abs(s.ex[0] * s.ey[0] + s.ex[1] * s.ey[1] + s.ex[2] * s.ey[2])).toBeLessThan(1e-12);
		const r = memberAxes([0, 0, 0], [3, 0, 0], 90);
		expect(r.ey.map(x => Math.round(x) + 0)).toEqual([0, -1, 0]);
		expect(r.ez.map(x => Math.round(x) + 0)).toEqual([0, 0, -1]);
	});
});

describe('片持ちはり', () => {
	test('先端の荷重のたわみ PL³/3EI と根元のモーメント PL', () => {
		const model = parseFrame3d('cantilever L=3 P=10');
		const res = solveFrame3d(model);
		const I = model.section.Iy;
		const delta = 10e3 * 3000 ** 3 / (3 * E * I);
		expect(res.disp[1][2]).toBeCloseTo(-delta, 6);
		expect(res.maxDispNode).toBe(1);
		const m = res.members[0];
		expect(m.Mmax).toBeCloseTo(30, 6);
		expect(Math.abs(m.N)).toBeLessThan(1e-9);
		// 外の縁の応力 M r / I
		expect(m.sigma!).toBeCloseTo(30e6 * 114.3 / 2 / I, 4);
		const r = res.reactions[0].r;
		expect(r[2]).toBeCloseTo(10, 6);
		expect(Math.abs(r[4])).toBeCloseTo(30, 6);
	});

	test('長方形を beta=90 で回すと、縦のたわみは (H/B)² 倍', () => {
		const a = solveFrame3d(parseFrame3d('cantilever sec=rect:100x200'));
		const b = solveFrame3d(parseFrame3d('cantilever sec=rect:100x200 beta=90'));
		expect(b.disp[1][2] / a.disp[1][2]).toBeCloseTo(4, 6);
		// beta=0 は H が縦なので、たわみは PL³/(3E·BH³/12)
		expect(a.disp[1][2]).toBeCloseTo(-10e3 * 3000 ** 3 / (3 * E * 100 * 200 ** 3 / 12), 6);
		// 応力は M (H/2) / Iz
		expect(a.members[0].sigma!).toBeCloseTo(30e6 * 100 / (100 * 200 ** 3 / 12), 4);
	});

	test('先端のねじり TL/GJ', () => {
		const model = parseFrame3d('nodes=0,0,0;3,0,0 members=1-2 fix=1 load=2:0,0,0,1,0,0');
		const res = solveFrame3d(model);
		const G = E / (2 * 1.3);
		expect(res.disp[1][3]).toBeCloseTo(1e6 * 3000 / (G * model.section.J), 9);
		expect(res.members[0].T).toBeCloseTo(1, 9);
		// 鋼管のねじりの応力 T r / J
		expect(res.members[0].tau!).toBeCloseTo(1e6 * 114.3 / 2 / model.section.J, 6);
	});

	test('引張の軸力は正、伸びは NL/EA', () => {
		const model = parseFrame3d('nodes=0,0,0;3,0,0 members=1-2 fix=1 load=2:50,0,0');
		const res = solveFrame3d(model);
		expect(res.members[0].N).toBeCloseTo(50, 9);
		expect(res.disp[1][0]).toBeCloseTo(50e3 * 3000 / (E * model.section.A), 9);
	});
});

describe('L 形の格子ばり', () => {
	test('先端の鉛直のたわみは Pa³/3EI + Pb³/3EI + Pab²/GJ', () => {
		// 根元を固定した長さ a の腕（x 向き）の先に、長さ b の腕（y 向き）。先端に下向きの P。
		// a の腕は曲げのほかに T = Pb でねじられ、その回転 Pb·a/GJ が b の腕の先で b 倍になる
		const a = 3000;
		const b = 2000;
		const P = 10e3; // N
		const model = parseFrame3d('nodes=0,0,0;3,0,0;3,2,0 members=1-2,2-3 fix=1 load=3:0,0,-10');
		const res = solveFrame3d(model);
		const I = model.section.Iy;
		const G = E / (2 * 1.3);
		const J = model.section.J;
		const delta = P * a ** 3 / (3 * E * I) + P * b ** 3 / (3 * E * I) + P * a * b ** 2 / (G * J);
		expect(res.disp[2][2] / -delta).toBeCloseTo(1, 9);
		// a の腕のねじりモーメントは Pb = 20 kN·m、根元の曲げは Pa = 30 kN·m
		expect(Math.abs(res.members[0].T)).toBeCloseTo(20, 6);
		expect(res.members[0].Mmax).toBeCloseTo(30, 6);
		expect(momentSum(model, res).every(v => Math.abs(v) < 1e-9)).toBe(true);
	});
});

describe('門形ラーメン', () => {
	test('柱脚固定の門形の水平変位は、たわみ角法の値に合う', () => {
		// 柱 h = 4 m、はり L = 6 m、EI は同じ。軸の伸びを小さくするため A を大きく
		const res = solveFrame3d(parseFrame3d('nodes=0,0,0;0,0,4;6,0,4;6,0,0 members=1-2,2-3,3-4 fix=1,4 load=2:10,0,0 A=1e8 Iy=1e7 Iz=1e7 J=2e7'));
		const EI = 200e6 * 1e7 * 1e-12; // kN·m²
		const h = 4;
		const L = 6;
		const kc = EI / h;
		const kb = EI / L;
		// P = 4kc/h · ψ (6 − 18 kc / (4kc + 6kb))、Δ = ψ h
		const psi = 10 / (4 * kc / h * (6 - 18 * kc / (4 * kc + 6 * kb)));
		expect(res.disp[1][0] / 1e3).toBeCloseTo(psi * h, 6);
		expect(res.disp[2][0]).toBeCloseTo(res.disp[1][0], 3);
		// 面の外には動かない
		expect(Math.abs(res.disp[1][1])).toBeLessThan(1e-9);
	});

	test('塔のプリセットで反力の合計が荷重と釣り合う', () => {
		const res = solveFrame3d(parseFrame3d('tower P=10'));
		const sum = [0, 1, 2].map(c => res.reactions.reduce((s, r) => s + r.r[c], 0));
		expect(sum[0]).toBeCloseTo(-10, 6);
		expect(sum[1]).toBeCloseTo(0, 6);
		expect(sum[2]).toBeCloseTo(0, 6);
	});

	test('塔のプリセットで、原点まわりのモーメントも釣り合う', () => {
		const model = parseFrame3d('tower P=10');
		const res = solveFrame3d(model);
		expect(momentSum(model, res).every(v => Math.abs(v) < 1e-6)).toBe(true);
	});

	test('4 本柱の門形は解けて、変形図の点は有限', () => {
		const model = parseFrame3d('portal');
		const res = solveFrame3d(model);
		expect(res.maxDisp).toBeGreaterThan(0);
		const shape = deformedShape(model, res, autoScale(model, res));
		expect(shape.length).toBe(model.members.length);
		for (const pts of shape) for (const p of pts) expect(p.every(v => Number.isFinite(v))).toBe(true);
		// 端の点は節点の変位どおり
		const k = model.members.findIndex(([a]) => a === 4);
		const end = shape[k][0];
		const s = autoScale(model, res);
		expect(end[0]).toBeCloseTo(model.nodes[4][0] + s * res.disp[4][0] / 1e3, 9);
	});
});

describe('読めない入力と機構', () => {
	test('機構・支え無し・荷重無し', () => {
		// 両端ピンの 1 本は自分の軸まわりに回れる
		expect(errCode('nodes=0,0,0;1,0,0 members=1-2 pin=1,2 load=2:0,0,-1')).toBe('mechanism');
		expect(errCode('nodes=0,0,0;1,0,0 members=1-2 load=2:0,0,-1')).toBe('noSupport');
		expect(errCode('nodes=0,0,0;1,0,0 members=1-2 fix=1')).toBe('noLoad');
		// どの部材にもつながらない節点
		expect(errCode('nodes=0,0,0;1,0,0;2,0,0 members=1-2 fix=1 load=2:0,0,-1')).toBe('mechanism');
	});

	test('書き方の誤り', () => {
		expect(errCode('')).toBe('syntax');
		expect(errCode('cantilever foo=1')).toBe('syntax');
		expect(errCode('nodes=0,0;1,0 members=1-2 fix=1 load=2:0,0,-1')).toBe('syntax');
		expect(errCode('nodes=0,0,0;1,0,0 members=1-3 fix=1 load=2:0,0,-1')).toBe('member');
		expect(errCode('nodes=0,0,0;1,0,0 members=1-2,2-1 fix=1 load=2:0,0,-1')).toBe('member');
		expect(errCode('nodes=0,0,0;0,0,0 members=1-2 fix=1 load=2:0,0,-1')).toBe('member');
		expect(errCode('nodes=0,0,0;1,0,0 members=1-2 fix=1 load=2:0,-1')).toBe('syntax');
		expect(errCode('cantilever sec=pipe:10x6')).toBe('section');
		expect(errCode('cantilever A=100')).toBe('section');
		expect(errCode('cantilever nu=0.5')).toBe('material');
		expect(errCode('cantilever E=0')).toBe('material');
		expect(errCode('tower levels=7')).toBe('syntax');
		expect(errCode('cantilever L=1 L=2')).toBe('syntax');
	});

	test('上限', () => {
		const nodes = Array.from({ length: 61 }, (_, i) => `${i},0,0`).join(';');
		expect(errCode(`nodes=${nodes} members=1-2 fix=1 load=2:0,0,-1`)).toBe('tooManyNodes');
		const pts = Array.from({ length: 60 }, (_, i) => `${i % 10},${Math.floor(i / 10)},0`).join(';');
		// 重ならない組を順に 121 本（1-2, 1-3, …）。120 本までは上限に当たらない
		const pairs: string[] = [];
		for (let a = 1; a <= 60 && pairs.length < 121; a++) for (let b = a + 1; b <= 60 && pairs.length < 121; b++) pairs.push(`${a}-${b}`);
		expect(errCode(`nodes=${pts} members=${pairs.join(',')} fix=1 load=2:0,0,-1`)).toBe('tooManyMembers');
		expect(errCode(`nodes=${pts} members=${pairs.slice(0, 120).join(',')} fix=1 load=2:0,0,-1`)).not.toBe('tooManyMembers');
		expect(errCode(`cantilever ${'E=1 '.repeat(FRAME3D_MAX_LENGTH / 4)}`)).toBe('tooLong');
	});
});

describe('3D の図の射影', () => {
	test('正面（yaw 0・pitch 0）では X が右、Z が上、Y が奥', () => {
		expect(rotateView([1, 0, 0], 0, 0).map(v => v + 0)).toEqual([1, 0, 0]);
		expect(rotateView([0, 0, 1], 0, 0).map(v => v + 0)).toEqual([0, 1, 0]);
		expect(rotateView([0, 1, 0], 0, 0).map(v => v + 0)).toEqual([0, 0, 1]);
	});

	test('回しても長さは変わらず、真上から見ると Z は画面の手前', () => {
		const v: [number, number, number] = [0.3, -1.2, 2];
		const r = rotateView(v, -35, 25);
		expect(Math.hypot(...r)).toBeCloseTo(Math.hypot(...v), 12);
		const top = rotateView([0, 0, 1], 0, 89.999);
		expect(top[2]).toBeLessThan(-0.99);
	});

	test('外接球と角度の範囲', () => {
		const s = boundingSphere([[0, 0, 0], [2, 0, 0], [0, 0, 4]]);
		expect(s.c).toEqual([1, 0, 2]);
		expect(s.r).toBeCloseTo(Math.hypot(1, 2), 12);
		expect(boundingSphere([]).r).toBe(1);
		expect(boundingSphere([[1, 1, 1]]).r).toBe(1);
		expect(clampAngles(190, 120)).toEqual([-170, 89]);
		expect(clampAngles(-190, -120)).toEqual([170, -89]);
	});
});

describe('$[frame3d] の登録', () => {
	test('MFM_TAGS・上限・工房の一覧にあり、サンプルが解ける', () => {
		expect(MFM_TAGS).toContain('frame3d');
		expect(MECH_MFM_LIMITS.frame3d).toBe(2);
		const e = MFM_CATALOG.find(x => x.name === 'frame3d')!;
		expect(e.field).toBe('structure');
		expect(builderForm(e)).toEqual({ word: 'tower', keys: [{ key: 'levels', value: 4 }, { key: 'P', value: 20 }] });
		const res = solveFrame3d(parseFrame3d(exampleBody(e)!));
		expect(res.maxDisp).toBeGreaterThan(0);
	});
});

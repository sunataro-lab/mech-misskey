/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した振動の MFM（mech.6: vib・vib2・dpend・critspeed・balance）の試験。教科書の式と比べる

import { describe, expect, test } from 'vitest';
import { CRIT_MAX_DISKS, BALANCE_MAX_MASSES, VIB_MAX_STEPS, denHartog, vibDuration, magnification, parseBalance, parseCritspeed, parseVib, parseVib2, solveBalance, solveCritspeed, vib2Modes, vib2Response, vibProps, vibResponse } from '@/utility/vibration.js';
import { energyDPend, initialDPend, parseDPend, stepDPend } from '@/utility/double-pendulum.js';

describe('1 自由度の振動', () => {
	test('固有角振動数と、共振のピーク 1/(2ζ√(1−ζ²))', () => {
		const p = parseVib('m=1 k=100 zeta=0.05 F=1 w=10')!;
		const v = vibProps(p);
		expect(v.wn).toBeCloseTo(10, 9);
		expect(v.X).toBeCloseTo(0.1, 9);
		const zeta = 0.05;
		const rPeak = Math.sqrt(1 - 2 * zeta * zeta);
		expect(magnification(rPeak, zeta)).toBeCloseTo(1 / (2 * zeta * Math.sqrt(1 - zeta * zeta)), 6);
	});

	test('減衰の無い自由振動は x0 cos(ωn t)', () => {
		const p = parseVib('m=1 k=100 c=0 F=0 x0=0.01')!;
		const pts = vibResponse(p, 2, 400);
		for (const [t, x] of pts.filter((_, i) => i % 50 === 0)) expect(x).toBeCloseTo(0.01 * Math.cos(10 * t), 5);
	});

	test('極端な引数は読まず、ステップの総数にも上限がある', () => {
		// ω/ωn が大きすぎる・ωn が小さすぎる・大きすぎるものは、原文のまま出す
		expect(parseVib('m=1 k=1 w=1000000')).toBeNull();
		expect(parseVib('k=1e-300')).toBeNull();
		expect(parseVib('m=1e-6 k=1e12')).toBeNull();
		expect(parseVib('w=-0.5')).toBeNull();
		// 減衰比は c= から出すものも 10 まで（超えると時間の応答が安定しない）
		expect(parseVib('c=500')).toBeNull();
		expect(parseVib('c=1000')).toBeNull();
		// zeta=10 ちょうどは、m と k の組み合わせによらず書ける
		for (const [m, k] of [[123.4, 2], [1, 100], [0.3, 7], [5e3, 10]]) expect(parseVib(`m=${m} k=${k} zeta=10`)).not.toBeNull();
		const over = parseVib('c=200')!;
		expect(vibProps(over).zeta).toBeCloseTo(10, 9);
		for (const [, x] of vibResponse(over, 5)) expect(Number.isFinite(x)).toBe(true);
		// 範囲の端でも、ステップは上限の中に収まる
		const p = parseVib('m=1 k=1e-6 w=0.1')!;
		expect(p).not.toBeNull();
		const t0 = performance.now();
		const pts = vibResponse(p, vibDuration(p));
		expect(pts).toHaveLength(401);
		expect(pts.every(([t, x]) => Number.isFinite(t) && Number.isFinite(x))).toBe(true);
		expect(performance.now() - t0).toBeLessThan(2000);
		expect(VIB_MAX_STEPS).toBeLessThanOrEqual(200_000);
		// 書いた ω も ζ もそのまま使う（丸めない）
		const q = parseVib('m=1 k=100 zeta=2 F=1 w=250')!;
		expect(vibProps(q).zeta).toBeCloseTo(2, 9);
		expect(q.w).toBe(250);
	});

	test('読めない書き方は null', () => {
		expect(parseVib('c=1 zeta=0.1')).toBeNull();
		expect(parseVib('F=0 x0=0')).toBeNull();
		expect(parseVib('m=0')).toBeNull();
	});
});

describe('2 自由度と動吸振器', () => {
	test('固有振動数は特性方程式の根と合う', () => {
		const p = parseVib2('m1=1 k1=100 m2=0.1 k2=8 c2=0')!;
		const modes = vib2Modes(p);
		// (k1 + k2 − m1ω²)(k2 − m2ω²) − k2² = 0
		for (const { w } of modes) {
			const w2 = w * w;
			expect((108 - w2) * (8 - 0.1 * w2) - 64).toBeCloseTo(0, 6);
		}
		// 減衰が無ければ、ω = √(k2/m2) で主系は止まる（反共振）
		expect(vib2Response(p, Math.sqrt(80))).toBeCloseTo(0, 9);
	});

	test('デン・ハルトッグの最適な同調は 1/(1 + μ)', () => {
		const p = parseVib2('m1=1 k1=100 m2=0.1 k2=8 c2=0.3')!;
		const d = denHartog(p);
		expect(d.mu).toBeCloseTo(0.1, 9);
		expect(d.fOpt).toBeCloseTo(1 / 1.1, 9);
		// ζ2 は吸振器の臨界減衰 2√(k2·m2) が基準（Štěpánek–Máca 2021 の表 1）
		expect(d.zetaOpt).toBeCloseTo(Math.sqrt(3 * 0.1 / (8 * 1.1)), 9);
		expect(d.zetaOpt).toBeCloseTo(d.c2Opt / (2 * Math.sqrt(d.k2Opt * p.m2)), 9);
		// 主系の ω1 を基準にした形 c2 = 2·m2·ω1·√(3μ/(8(1+μ)³)) と同じ c2
		expect(d.c2Opt).toBeCloseTo(2 * 0.1 * 10 * Math.sqrt(3 * 0.1 / (8 * 1.1 ** 3)), 9);
	});
});

describe('二重振り子', () => {
	test('10 秒動かしてもエネルギーはほぼ変わらない', () => {
		const p = parseDPend('th1=120 th2=-10')!;
		let s = initialDPend(p);
		const e0 = energyDPend(p, s);
		for (let i = 0; i < 4800; i++) s = stepDPend(p, s, 1 / 480);
		expect(Math.abs(energyDPend(p, s) - e0) / Math.abs(e0)).toBeLessThan(1e-3);
	});
});

describe('危険速度', () => {
	test('中央に円板 1 枚・軸の質量なしは √(48EI/(mL³))', () => {
		const s = parseCritspeed('L=1000 d=30 disk=500,10 self=0')!;
		const r = solveCritspeed(s);
		const I = Math.PI * 30 ** 4 / 64;
		const k = 48 * 200000 * I / 1000 ** 3; // N/mm（E の既定 200 GPa）
		const wn = Math.sqrt(k * 1000 / 10); // rad/s
		const rpm = wn * 60 / (2 * Math.PI);
		expect(r.exact).toBeCloseTo(rpm, 0);
		expect(r.rayleigh).toBeCloseTo(rpm, 0);
		expect(r.dunkerley).toBeCloseTo(rpm, 0);
	});

	test('ダンケルレイは厳密な値より低く、レイリーは高い', () => {
		const r = solveCritspeed(parseCritspeed('L=1000 d=30 disk=300,5;700,10')!);
		expect(r.dunkerley).toBeLessThanOrEqual(r.exact + 1e-6);
		expect(r.rayleigh).toBeGreaterThanOrEqual(r.exact - 1e-6);
	});

	test('円板の数に上限がある', () => {
		const many = Array.from({ length: CRIT_MAX_DISKS + 1 }, (_, i) => `${100 + i * 50},1`).join(';');
		expect(parseCritspeed(`L=1000 d=30 disk=${many}`)).toBeNull();
		expect(parseCritspeed('L=1000 d=30 disk=1200,1')).toBeNull();
	});
});

describe('回転体のつり合い', () => {
	test('2 面の修正おもりで、力とモーメントがどちらも消える', () => {
		const b = parseBalance('planes=0,300 mass=0.2,100,0,50;0.1,80,120,250 rc=100 n=3000')!;
		const r = solveBalance(b);
		let fx = 0; let fy = 0; let mx = 0; let my = 0;
		const add = (m: number, rr: number, th: number, z: number) => {
			const c = m * rr * Math.cos(th * Math.PI / 180);
			const s = m * rr * Math.sin(th * Math.PI / 180);
			fx += c; fy += s; mx += c * z; my += s * z;
		};
		for (const p of b.masses) add(p.m, p.r, p.th, p.z);
		add(r.planeA.m, 100, r.planeA.angle, 0);
		add(r.planeB.m, 100, r.planeB.angle, 300);
		for (const v of [fx, fy, mx, my]) expect(v).toBeCloseTo(0, 6);
		// 遠心力 F = U ω²（U [kg·mm] を kg·m にして 1e-3）
		const w = 3000 * 2 * Math.PI / 60;
		// 手で計算した値: U = |0.2·100∠0° + 0.1·80∠120°| = √(16² + 6.928²) = 17.436 kg·mm、ω = 314.16 rad/s で F ≈ 1720.8 N
		expect(r.U).toBeCloseTo(17.436, 2);
		expect(w).toBeCloseTo(314.16, 2);
		expect(r.force).toBeCloseTo(1720.8, 0);
		// 1 面の修正おもりは、静不つり合いと同じ大きさ
		expect(r.single.m * 100).toBeCloseTo(r.U, 9);
	});

	test('おもりの数に上限がある', () => {
		const many = Array.from({ length: BALANCE_MAX_MASSES + 1 }, () => '0.1,10,0,0').join(';');
		expect(parseBalance(`mass=${many}`)).toBeNull();
		expect(parseBalance('planes=0,0 mass=0.1,10,0,0')).toBeNull();
	});
});

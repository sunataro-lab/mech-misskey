/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[engine …]（エンジンの性能曲線）と $[vehicle …]（走行性能線図と加速）の試験。
// 期待値は手計算・解析解・別に書いた計算（Python。荷重の移動は繰り返し、加速は 0.2 ms のオイラー法、最高速と勾配は細かい走査）から取った

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as mfm from 'mfm-js';
import {
	RPM_PER_RADS,
	VEHICLE_MAX_LENGTH,
	advance,
	autoShift,
	coastGamma,
	driveAccel,
	driveForce,
	enginePeaks,
	engineTorque,
	gearRpm,
	gearSpeed,
	gradeability,
	leidermanKhlystov,
	lkPeakShift,
	lkPowerPeak,
	meanEffectivePressure,
	meanPistonSpeed,
	parseEngine,
	parseVehicle,
	powerKw,
	resistance,
	shiftSpeeds,
	simulateRun,
	slope,
	solveVehicle,
	startState,
	topSpeed,
	tractionCoefficient,
	vehicleCar,
} from '@/utility/vehicle.js';
import type { EngineInput, LkCurve, RunCar, VehicleInput } from '@/utility/vehicle.js';

const SAMPLE = 'm=1200 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3';

function engine(src: string): EngineInput {
	const p = parseEngine(src);
	if (p.kind === 'error') throw new Error(`${src}: ${p.code} ${p.key ?? ''}`);
	return p.input;
}

function vehicle(src: string): VehicleInput {
	const p = parseVehicle(src);
	if (p.kind === 'error') throw new Error(`${src}: ${p.code} ${p.key ?? ''}`);
	return p.input;
}

function codeOf(p: { kind: 'ok' } | { kind: 'error'; code: string; key?: string }): string {
	return p.kind === 'ok' ? 'ok' : p.key != null ? `${p.code}:${p.key}` : p.code;
}

const engineCode = (src: string) => codeOf(parseEngine(src));
const vehicleCode = (src: string) => codeOf(parseVehicle(src));

function lk(Tm: number, nT: number, PN: number, nN: number): LkCurve {
	const c = leidermanKhlystov(Tm, nT, PN, nN);
	if (typeof c === 'string') throw new Error(c);
	return c;
}

describe('エンジン: 2 点の式', () => {
	const c = lk(150, 4000, 80, 6000);

	test('書いた 2 点を通り、トルクの山が書いた回転数になる', () => {
		expect(engineTorque(c, 4000)).toBeCloseTo(150, 9);
		expect(powerKw(engineTorque(c, 6000), 6000)).toBeCloseTo(80, 9);
		expect(engineTorque(c, 3990)).toBeLessThan(150);
		expect(engineTorque(c, 4010)).toBeLessThan(150);
		// 3 つの条件（手計算: T_N = 80000/628.319 = 127.324、C = 0.178097 × 9）
		expect(c.A + c.B - c.C).toBeCloseTo(1, 12);
		expect(c.B / (2 * c.C)).toBeCloseTo(4000 / 6000, 12);
		expect(c.C).toBeCloseTo((150 / 127.323954 - 1) * 9, 5);
	});

	test('出力の山のずれ', () => {
		// 1 min⁻¹ ごとに探した山と比べる
		let best = 0;
		let at = 0;

		for (let n = 1200; n <= 6900; n++) {
			const p = powerKw(engineTorque(c, n), n);
			if (p > best) { best = p; at = n; }
		}
		expect(at).toBe(5922);
		expect(lkPowerPeak(c)).toBeCloseTo(5922, -0.5);
		expect(lkPeakShift(c)).toBeCloseTo(-0.013, 3);
		// 低い回転で最大トルクが出るエンジンでは大きくずれる（山は 5,900 min⁻¹ の近く）
		const flat = lk(250, 1750, 110, 5000);
		expect(lkPeakShift(flat)).toBeCloseTo(0.18, 2);
		expect(powerKw(engineTorque(flat, 5900), 5900)).toBeGreaterThan(powerKw(engineTorque(flat, 5000), 5000));
		expect(powerKw(engineTorque(flat, 5900), 5900)).toBeGreaterThan(powerKw(engineTorque(flat, 6500), 6500));
	});

	test('断る組', () => {
		expect(engineCode('T=150@6000 P=80@6000')).toBe('speedOrder');
		expect(engineCode('T=150@6500 P=80@6000')).toBe('speedOrder');
		// T_N = 127.3 N·m
		expect(engineCode('T=127@4000 P=80@6000')).toBe('torqueOrder');
		expect(engineCode('T=128@4000 P=80@6000')).toBe('ok');
		// 山が鋭すぎて低い回転でトルクが負になる
		expect(engineCode('T=200@5500 P=80@6000')).toBe('torqueSign');
		// 上限を広げるとトルクが負になる
		expect(engineCode('T=250@4000 P=80@6000 nmax=6600')).toBe('ok');
		expect(engineCode('T=250@4000 P=80@6000 nmax=9000')).toBe('torqueSign');
	});

	test('描く範囲', () => {
		const i = engine('T=150@4000 P=80@6000');
		expect([i.nMin, i.nMax]).toEqual([1200, expect.closeTo(6900, 6)]);
		expect(engine('T=150@4000 P=80@6000 nmax=7500').nMax).toBe(7500);
		expect(engineCode('T=150@4000 P=80@6000 nmax=4000')).toBe('rangeOpen:nmax');
		expect(engineCode('T=150@4000 P=80@6000 nmax=9001')).toBe('rangeOpen:nmax');
	});
});

describe('エンジン: 最大トルクの回転数が低いとき', () => {
	test('描く範囲に、書いた最大トルクの点が入る', () => {
		// 最高出力の回転数の 0.2 倍（1,200）より、最大トルクの回転数（1,000）のほうが低い
		const i = engine('T=400@1000 P=100@6000');
		expect(i.nMin).toBe(1000);
		const { torque } = enginePeaks(i.curve, i.nMin, i.nMax);
		expect(torque.n).toBe(1000);
		expect(torque.T).toBeCloseTo(400, 9);
		// 0.2 倍より高ければ、今までどおり
		expect(engine('T=400@1300 P=100@6000').nMin).toBe(1200);
	});

	test('上限を 0.2 倍より下に書いても、幅のある範囲と山が決まる', () => {
		const i = engine('T=400@1000 P=100@6000 nmax=1100');
		expect([i.nMin, i.nMax]).toEqual([1000, 1100]);
		const p = enginePeaks(i.curve, i.nMin, i.nMax);
		expect(p.torque.n).toBe(1000);
		expect(p.power.n).toBe(1100);
		const car = vehicle('m=1200 T=400@1000 P=100@6000 nmax=1100 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3');
		expect([car.n0, car.nmax]).toEqual([1000, 1100]);
		expect(solveVehicle(car).run.status).not.toBe('noStart');
	});

	test('図の幅が無くなる上限は断る', () => {
		// 下限 1,000 と上限 6,900 の 1 % で 59
		expect(engineCode('T=400@1000 P=100@6000 nmax=1000')).toBe('rangeOpen:nmax');
		expect(engineCode('T=400@1000 P=100@6000 nmax=1000.000001')).toBe('rangeOpen:nmax');
		expect(engineCode('T=400@1000 P=100@6000 nmax=1060')).toBe('ok');
		expect(engineCode('1000,90;2000,130;4000,150 nmax=1000.000001')).toBe('rangeOpen:nmax');
		expect(engineCode('1000,90;2000,130;4000,150 nmax=1040')).toBe('ok');
	});
});

describe('エンジン: 点の表', () => {
	test('間は直線', () => {
		const { curve, nMin, nMax } = engine('1000,90;2000,130;4000,150;6000,135');
		expect([nMin, nMax]).toEqual([1000, 6000]);
		expect(engineTorque(curve, 1000)).toBe(90);
		expect(engineTorque(curve, 1500)).toBe(110);
		expect(engineTorque(curve, 5000)).toBe(142.5);
		expect(engineTorque(curve, 6000)).toBe(135);
		const p = enginePeaks(curve, nMin, nMax);
		expect(p.torque).toMatchObject({ n: 4000, T: 150 });
		// 135 × 6000 × 2π/60
		expect(p.power.n).toBe(6000);
		expect(p.power.P).toBeCloseTo(84.823, 3);
	});

	test('点の間にある出力の山', () => {
		// 2000〜4000 で T = 160 − 0.03n。P ∝ 160n − 0.03n² の山は n = 160/0.06
		const { curve } = engine('1000,100;2000,100;4000,40');
		const p = enginePeaks(curve, 1000, 4000);
		expect(p.power.n).toBeCloseTo(8000 / 3, 9);
		expect(p.power.T).toBeCloseTo(80, 9);
		// トルクが同じ値で続くときは低い回転のほう
		expect(p.torque.n).toBe(1000);
	});

	test('点の数・形・並び順', () => {
		const pts = (n: number) => Array.from({ length: n }, (_, k) => `${1000 + k},9`).join(';');
		expect(engineCode(pts(2))).toBe('points');
		expect(engineCode(pts(3))).toBe('ok');
		expect(engineCode(pts(20))).toBe('ok');
		expect(engineCode(pts(21))).toBe('points');
		expect(engineCode('1000,90;3000,130;2000,150')).toBe('pointOrder');
		expect(engineCode('1000,90;2000,130;2000,150')).toBe('pointOrder');
		expect(engineCode('1000,90;2000;4000,150')).toBe('pointForm');
		expect(engineCode('1000,90;2000,x;4000,150')).toBe('pointForm');
		expect(engineCode('1000,90,1;2000,1;4000,150')).toBe('pointForm');
		expect(engineCode('1000,90;2000,0;4000,150')).toBe('rangeOpen:T');
		expect(engineCode('1000,90;2000,-5;4000,150')).toBe('rangeOpen:T');
		expect(engineCode('-1000,90;2000,5;4000,150')).toBe('range:n');
		expect(engineCode('1000,90;2000,5;4000,1e999')).toBe('pointForm');
		expect(engineCode('1000,90; 2000,130;4000,150')).toBe('syntax');
	});
});

describe('エンジン: 平均有効圧とピストン速度', () => {
	test('手計算', () => {
		// 4π × 150 / 0.0015 = 1.25664 MPa
		expect(meanEffectivePressure(150, 1.5, false)).toBeCloseTo(1.256637, 6);
		expect(meanEffectivePressure(150, 1.5, true)).toBeCloseTo(0.628319, 6);
		// 2 × 0.086 × 100
		expect(meanPistonSpeed(86, 6000)).toBeCloseTo(17.2, 12);
	});

	test('書き方', () => {
		expect(engine('T=150@4000 P=80@6000 vd=1.5 s=86')).toMatchObject({ vd: 1.5, stroke: 86, twoStroke: false });
		expect(engine('1000,90;2000,130;4000,150 vd=0.5 stroke2').twoStroke).toBe(true);
		expect(engineCode('T=150@4000 P=80@6000 stroke2')).toBe('needVd');
		expect(engineCode('T=150@4000 P=80@6000 vd=1 stroke2 stroke2')).toBe('syntax');
		expect(engineCode('T=150@4000 P=80@6000 vd=0')).toBe('range:vd');
		expect(engineCode('T=150@4000 P=80@6000 s=-3')).toBe('range:s');
	});
});

describe('エンジン: 読めない書き方', () => {
	test.each([
		['', 'engineNone'],
		['T=150@4000', 'need:P'],
		['P=80@6000', 'need:T'],
		['T=150 P=80@6000', 'pair:T'],
		['T=150@4000@1 P=80@6000', 'pair:T'],
		['T=150@4000 P=x@6000', 'pair:P'],
		['T=0@4000 P=80@6000', 'rangeOpen:T'],
		['T=150@0 P=80@6000', 'rangeOpen:n'],
		['T=150@4000 P=80@6000 x=1', 'option:x'],
		['T=150@4000 P=80@6000 constructor=1', 'option:constructor'],
		['T=150@4000 T=160@4000 P=80@6000', 'syntax'],
		['1000,90;2000,130;4000,150 T=150@4000 P=80@6000', 'engineBoth'],
		['foo', 'syntax'],
		[`T=150@4000 P=80@6000 ${' '.repeat(VEHICLE_MAX_LENGTH)}`, 'tooLong'],
	])('%s', (src, code) => {
		expect(engineCode(src)).toBe(code);
	});

	test('@ の前後の空白（前に空白があると、本文の読み取りでメンションになる）', () => {
		const source = (text: string) => {
			const node = mfm.parse(text)[0];
			return { types: (node.children ?? []).map(c => c.type), src: mfm.toString(node.children ?? []).trim() };
		};
		const good = source('$[engine T=150@4000 P=80@6000]');
		expect(good.types).toEqual(['text']);
		expect(engineCode(good.src)).toBe('ok');
		const spaced = source('$[engine T=150 @4000 P=80@6000]');
		expect(spaced.types).toContain('mention');
		expect(engineCode(spaced.src)).toBe('atSpace');
		expect(engineCode('T=150@ 4000 P=80@6000')).toBe('atSpace');
		expect(vehicleCode(SAMPLE.replace('150@4000', '150 @4000'))).toBe('atSpace');
	});
});

describe('車: 読み取り', () => {
	test('見本とデフォルト', () => {
		const i = vehicle(SAMPLE);
		expect(i.ig).toEqual([3.5, 2, 1.4, 1, 0.8]);
		expect(i).toMatchObject({ m: 1200, if: 4.1, r: 0.3, ts: 0.3, eta: 0.9, CdA: 0.65, crr: 0.012, grade: 0, mu: 0.9, h: 0.5, L: 2.6, wf: 0.6, drive: 'fwd', gm: null, n0: 2000 });
		expect(i.nmax).toBeCloseTo(6600, 6);
		expect(i.defaults).toEqual(expect.arrayContaining(['ts', 'eta', 'CdA', 'crr', 'grade', 'mu', 'h', 'L', 'wf', 'drive', 'nmax', 'n0']));
		expect(i.defaults).toHaveLength(12);
		expect(vehicle(`${SAMPLE} mu=1 drive=rwd nmax=7000`).defaults).toHaveLength(9);
	});

	test('点の表での回転の上限と発進の回転数は、点の範囲の中', () => {
		const base = 'm=1200 ig=3,2,1 if=4 r=0.3';
		const i = vehicle(`${base} curve=1000,90;2000,130;4000,150;6000,135`);
		expect([i.n0, i.nmax]).toEqual([2000, 6000]);
		// 最大トルクの回転数の半分が範囲より下なら、範囲の下限
		expect(vehicle(`${base} curve=1500,200;2000,200;5000,100`).n0).toBe(1500);
		// 回転数 0 から始まるモーター
		expect(vehicle(`${base} curve=0,250;4000,250;12000,80`).n0).toBe(0);
		expect(vehicleCode(`${base} curve=1000,90;2000,130;4000,150 nmax=4001`)).toBe('rangeOpen:nmax');
		expect(vehicleCode(`${base} curve=1000,90;2000,130;4000,150 n0=900`)).toBe('range:n0');
		expect(vehicleCode(`${base} curve=1000,90;2000,130;4000,150 n0=4000`)).toBe('range:n0');
	});

	test.each([
		['', 'need:m'],
		['m=1200 if=4 r=0.3', 'need:ig'],
		['m=1200 if=4 r=0.3 ig=3,2', 'engineNone'],
		['m=1200 if=4 r=0.3 ig=3,2 T=150@4000', 'need:P'],
		[`${SAMPLE} curve=1000,90;2000,130;4000,150`, 'engineBoth'],
		[SAMPLE.replace('3.5,2.0', '2.0,3.5'), 'gearOrder'],
		[SAMPLE.replace('3.5,2.0', '2.0,2.0'), 'gearOrder'],
		[SAMPLE.replace('3.5,2.0', '3.5,,2.0'), 'option:ig'],
		[SAMPLE.replace('3.5,2.0', '3.5,0'), 'range:ig'],
		[SAMPLE.replace('3.5,2.0,1.4,1.0,0.8', '11,10,9,8,7,6,5,4,3,2,1'), 'gears'],
		[SAMPLE.replace('m=1200', 'm=49'), 'range:m'],
		[SAMPLE.replace('m=1200', 'm=1e999'), 'option:m'],
		[SAMPLE.replace('r=0.3', 'r=0'), 'range:r'],
		[`${SAMPLE} drive=4wd`, 'drive'],
		[`${SAMPLE} grade=61`, 'range:grade'],
		[`${SAMPLE} h=2.6`, 'height'],
		[`${SAMPLE} zz=1`, 'option:zz'],
		[`${SAMPLE} m=3`, 'syntax'],
		[`${SAMPLE} foo`, 'syntax'],
	])('%s', (src, code) => {
		expect(vehicleCode(src)).toBe(code);
	});

	test('比が大きいときは gm= を求める', () => {
		// 3.5 × 5.7 = 19.95、3.5 × 5.8 = 20.3
		expect(vehicleCode(SAMPLE.replace('4.1', '5.7'))).toBe('ok');
		expect(vehicleCode(SAMPLE.replace('4.1', '5.8'))).toBe('needGm');
		expect(vehicleCode(`${SAMPLE.replace('4.1', '5.8')} gm=1.5`)).toBe('ok');
		expect(vehicleCode(`${SAMPLE} gm=0.9`)).toBe('range:gm');
	});

	test('10 段・20 点・全部の引数を書いても長さの上限に収まる', () => {
		const curve = Array.from({ length: 20 }, (_, k) => `${1000 + 317 * k},${1500 + 37 * k}`).join(';');
		const src = `curve=${curve} m=25000 ig=14.94,11.73,9.04,7.09,5.54,4.35,3.44,2.70,2.08,1.63 if=3.42 r=0.522 nmax=6500 n0=1000 ts=0.8 eta=0.85 CdA=6.25 crr=0.007 grade=2.5 drive=awd mu=0.85 h=1.25 L=5.85 wf=0.35 gm=1.15`;
		expect(src.length).toBe(395);
		expect(vehicleCode(src)).toBe('ok');
	});
});

describe('駆動輪の限界', () => {
	/** 荷重の移動 F h/L を繰り返しで入れた、駆動軸の限界（W = 1） */
	function iterate(drive: 'fwd' | 'rwd', mu: number, hl: number, wf: number): number {
		let f = 0;
		for (let k = 0; k < 10000; k++) f = 0.8 * f + 0.2 * mu * (drive === 'fwd' ? wf - f * hl : 1 - wf + f * hl);
		return f;
	}

	test('閉じた式と繰り返しの計算が一致', () => {
		for (const [mu, hl, wf] of [[0.9, 0.2, 0.6], [0.4, 0.45, 0.5], [1.2, 0.25, 0.7]]) {
			expect(tractionCoefficient('fwd', mu, hl, wf)).toBeCloseTo(iterate('fwd', mu, hl, wf), 9);
			expect(tractionCoefficient('rwd', mu, hl, wf)).toBeCloseTo(iterate('rwd', mu, hl, wf), 9);
			expect(tractionCoefficient('awd', mu, hl, wf)).toBe(mu);
		}
	});

	test('前輪が浮く力で止まる', () => {
		// 浮く力 / W = l_r / h = wf / (h/L) = 0.3 / 0.6
		expect(tractionCoefficient('awd', 1.5, 0.6, 0.3)).toBeCloseTo(0.5, 12);
		// 1 − μh/L = 0.1: 閉じた式は 1.5 × 0.7 / 0.1 = 10.5 になるが、浮く力で止まる
		expect(tractionCoefficient('rwd', 1.5, 0.6, 0.3)).toBeCloseTo(0.5, 12);
		// 1 − μh/L ≤ 0 でも負にならない
		expect(tractionCoefficient('rwd', 2, 0.5, 0.3)).toBeCloseTo(0.6, 12);
		expect(tractionCoefficient('rwd', 2, 0.9, 0.3)).toBeCloseTo(1 / 3, 12);
	});

	test('坂では路面に垂直な重さで決まる', () => {
		const flat = vehicleCar(vehicle(SAMPLE));
		const hill = vehicleCar(vehicle(`${SAMPLE} grade=30`));
		expect(hill.maxForce / flat.maxForce).toBeCloseTo(Math.cos(Math.atan(0.3)), 12);
		// 1200 × 9.80665 × (0.012 cosθ + sinθ)
		expect(hill.road.f0).toBeCloseTo(1200 * 9.80665 * (0.012 * Math.cos(Math.atan(0.3)) + Math.sin(Math.atan(0.3))), 8);
		expect(slope(-0.3).sin).toBeCloseTo(Math.sin(Math.atan(-0.3)), 14);
	});
});

/** 段が 1 つで、半径 1 m・比 1・効率 1 の車（トルクがそのまま駆動力になる） */
function plainCar(force: (v: number) => number, mass: number, f2 = 0): RunCar {
	return {
		ratios: [1],
		mass,
		effectiveMass: [mass],
		coastMass: mass,
		torque: n => force(n / RPM_PER_RADS),
		nMax: 1e6,
		nLaunch: 0,
		radius: 1,
		efficiency: 1,
		maxForce: Infinity,
		road: { f0: 0, f2 },
		shiftTime: 0.3,
	};
}

describe('加速の芯', () => {
	test('抵抗なし・一定の力のあと一定の出力: 解析解', () => {
		const F0 = 6000; const P = 100e3; const m = 1200;
		const vb = P / F0;
		const vf = 100 / 3.6;
		const t = m * vb / F0 + m * (vf * vf - vb * vb) / (2 * P);
		expect(t).toBeCloseTo(6.2963, 4);
		const r = simulateRun(plainCar(v => v < vb ? F0 : P / v, m), { speeds: [vf], distances: [] });
		expect(r.speeds[0]).toBeCloseTo(t, 4);
		expect(r.status).toBe('done');
	});

	test('クラッチが滑る間はエンジンの慣性を除いた質量、つないだあとは見かけの質量で割る: 解析解', () => {
		const F0 = 6000; const P = 100e3; const m = 1200;
		const v1 = 3; const vb = P / F0; const vf = 100 / 3.6;
		const car: RunCar = {
			...plainCar(v => v < vb ? F0 : P / v, m),
			effectiveMass: [1500], coastMass: 1248, nLaunch: v1 * RPM_PER_RADS,
		};
		// 滑る間（1248 kg・6000 N）、つないで力が一定（1500 kg）、出力が一定（1500 kg）
		const t = 1248 * v1 / F0 + 1500 * (vb - v1) / F0 + 1500 * (vf * vf - vb * vb) / (2 * P);
		expect(t).toBeCloseTo(7.7444, 4);
		// 境目をまたぐ刻みの中で質量が変わる分だけずれる
		expect(Math.abs((simulateRun(car, { speeds: [vf], distances: [] }).speeds[0] ?? 0) - t)).toBeLessThan(0.002);
		expect(driveAccel(car, 0, v1 * 0.99)).toBeCloseTo(F0 / 1248, 12);
		expect(driveAccel(car, 0, v1 * 1.01)).toBeCloseTo(F0 / 1500, 12);
	});

	test('駆動輪の限界にある間は、限界の力を車の質量で割る: 解析解', () => {
		const F0 = 6000; const P = 100e3; const m = 1200; const Fmax = 4500;
		const vb = P / F0; const vf = 100 / 3.6;
		const car: RunCar = {
			...plainCar(v => v < vb ? F0 : P / v, m),
			effectiveMass: [1500], coastMass: 1248, nLaunch: 3 * RPM_PER_RADS, maxForce: Fmax,
		};
		// 限界の加速度は 4500 / 1200 = 3.75 m/s²。1500 kg を同じだけ加速するにはエンジンの力 5625 N が要るので、P/v がそこまで落ちる速度まで続く
		const vl = P / 5625;
		const t = m * vl / Fmax + 1500 * (vf * vf - vl * vl) / (2 * P);
		expect(t).toBeCloseTo(8.1574, 4);
		expect(Math.abs((simulateRun(car, { speeds: [vf], distances: [] }).speeds[0] ?? 0) - t)).toBeLessThan(0.002);
		expect(driveAccel(car, 0, 1)).toBeCloseTo(3.75, 12);
		// エンジンの力 5,000 N は限界より大きいが、500 N 以上を回転する部分の加速に使うので、路面を通る力は限界に届かない
		expect(driveForce(car, 0, 20)).toBe(Fmax);
		expect(driveAccel(car, 0, 20)).toBeCloseTo(5000 / 1500, 12);
		// 走行抵抗があるとき、路面を通る力（抵抗 + 質量 × 加速度）はちょうど限界になる
		const drag = { ...car, road: { f0: 300, f2: 0.5 } };
		expect(m * driveAccel(drag, 0, 10) + 300 + 0.5 * 100).toBeCloseTo(Fmax, 9);
	});

	test('空気抵抗があるとき: 解析解', () => {
		// m dv/dt = F − c v²: v = v∞ tanh(t/τ)、x = v∞ τ ln cosh(t/τ)、τ = m/√(Fc)
		const F = 4000; const c = 0.8; const m = 1000;
		const vInf = Math.sqrt(F / c);
		const tau = m / Math.sqrt(F * c);
		const r = simulateRun(plainCar(() => F, m, c), { speeds: [30, 60], distances: [400] });
		expect(r.speeds[0]).toBeCloseTo(tau * Math.atanh(30 / vInf), 4);
		expect(r.speeds[1]).toBeCloseTo(tau * Math.atanh(60 / vInf), 4);
		const t400 = tau * Math.acosh(Math.exp(400 / (vInf * tau)));
		expect(r.distances[0]?.t).toBeCloseTo(t400, 4);
		expect(r.distances[0]?.v).toBeCloseTo(vInf * Math.tanh(t400 / tau), 3);
	});

	test('届かない速度は null で、120 秒で止まる', () => {
		// 終わりの速度は 10 m/s、時定数は 10 秒
		const r = simulateRun(plainCar(() => 100, 100, 1), { speeds: [5, 20], distances: [] });
		expect(r.speeds[0]).not.toBeNull();
		expect(r.speeds[1]).toBeNull();
		expect(r.status).toBe('timeout');
		expect(r.last.step).toBe(12000);
		expect(r.last.v).toBeCloseTo(10, 3);
	});

	test('変速の決め方を渡せる（決めた回転数、刻みの番号）', () => {
		const car = vehicleCar(vehicle(SAMPLE));
		const byRpm = simulateRun(car, { speeds: [100 / 3.6], distances: [] }, c => c.n >= 5000);
		expect(gearRpm(car, 0, byRpm.shifts[0].v)).toBeGreaterThanOrEqual(5000);
		expect(gearRpm(car, 0, byRpm.shifts[0].v)).toBeLessThan(5020);
		const byStep = simulateRun(car, { speeds: [], distances: [200] }, c => c.step === 300);
		expect(byStep.shifts).toHaveLength(1);
		expect(byStep.shifts[0].t).toBeCloseTo(3, 12);
		expect(byStep.last.gear).toBe(1);
		// 変速しなければ、回転の上限の速度のまま走る
		const never = simulateRun(car, { speeds: [], distances: [400] }, () => false);
		expect(never.last.v).toBeCloseTo(gearSpeed(car, 0, car.nMax), 12);
	});

	test('変速の間は駆動力が 0 で、時間は ts', () => {
		const car = vehicleCar(vehicle(SAMPLE));
		let s = { ...startState(), v: 14 };
		const v0 = s.v;
		s = advance(car, s, () => true, 0.01);
		expect(s).toMatchObject({ gear: 0, shiftLeft: 29 });
		for (let k = 0; k < 29; k++) s = advance(car, s, () => { throw new Error('変速中には聞かない'); }, 0.01);
		expect(s).toMatchObject({ gear: 1, shiftLeft: 0, step: 30 });
		// 1200 × 1.04 kg が抵抗だけで 0.3 秒減速する
		expect(v0 - s.v).toBeCloseTo(resistance(car.road, 14) / (1200 * 1.04) * 0.3, 3);
		const quick = advance(vehicleCar(vehicle(`${SAMPLE} ts=0`)), { ...startState(), v: 14 }, () => true, 0.01);
		expect(quick).toMatchObject({ gear: 1, shiftLeft: 0 });
	});

	test('坂で止まっても後ろへ下がらない', () => {
		const car = { ...vehicleCar(vehicle(`${SAMPLE} grade=30`)), torque: () => 1 };
		expect(simulateRun(car, { speeds: [10], distances: [] }).status).toBe('noStart');
		const s = advance(car, { ...startState(), v: 0.001 }, () => false, 0.01);
		expect(s.v).toBe(0);
		expect(s.x).toBeGreaterThanOrEqual(0);
	});

	test('芯とトルクの関数には、四則と平方根のほかを使わない', () => {
		const src = readFileSync(resolve(import.meta.dirname, '../../src/utility/vehicle.ts'), 'utf-8');
		const cut = (from: string, to: string) => {
			const a = src.indexOf(from);
			const b = src.indexOf(to, a);
			expect(a).toBeGreaterThan(0);
			expect(b).toBeGreaterThan(a);
			return src.slice(a, b);
		};
		for (const part of [cut('//#region 加速の芯', '//#endregion'), cut('export function engineTorque', '\n}\n')]) {
			const used = [...part.matchAll(/Math\.(\w+)/g)].map(m => m[1]).filter(f => !['sqrt', 'min', 'max', 'round'].includes(f));
			expect(used).toEqual([]);
			expect(part).not.toMatch(/\*\*(?!\/)[^\n/]*;/);
		}
	});
});

describe('走行性能', () => {
	test('見本: 別に書いた計算と一致', () => {
		const r = solveVehicle(vehicle(SAMPLE));
		expect(r.run.status).toBe('done');
		// 刻みごとに変速を決めるので、変速 1 回で最大 0.01 秒ずれる
		expect(Math.abs((r.t100 ?? 0) - 11.693)).toBeLessThan(0.025);
		expect(Math.abs((r.t400?.t ?? 0) - 18.136)).toBeLessThan(0.025);
		expect(r.t400?.v).toBeCloseTo(35.79, 1);
		expect((r.top?.v ?? 0) * 3.6).toBeCloseTo(195.794, 2);
		expect(r.car.maxForce).toBeCloseTo(5417.13, 2);
		expect(r.grades[0]).toMatchObject({ byTraction: true, grade: expect.closeTo(0.4476, 3) });
	});

	test('坂・後輪駆動: 別に書いた計算と一致', () => {
		const r = solveVehicle(vehicle(`${SAMPLE} grade=8 drive=rwd mu=1.6 h=0.9 L=2.2 wf=0.4`));
		expect(r.car.maxForce).toBeCloseTo(11469.82, 1);
		expect(Math.abs((r.t100 ?? 0) - 16.625)).toBeLessThan(0.025);
		expect(Math.abs((r.t400?.t ?? 0) - 20.308)).toBeLessThan(0.025);
		expect((r.top?.v ?? 0) * 3.6).toBeCloseTo(145.64, 1);
		expect(r.grades[0]).toMatchObject({ byTraction: false, grade: expect.closeTo(0.635, 3) });
	});

	test('クラッチが滑る間の倍率は変速中と同じで、gm= が 1.04 より小さければ gm', () => {
		expect(coastGamma(null)).toBeCloseTo(1.04, 12);
		expect(coastGamma(1.5)).toBeCloseTo(1.04, 12);
		expect(coastGamma(1.02)).toBe(1.02);
		// 3 段（限界に当たらない）。発進の回転数 2000 min⁻¹ の手前と先で、1.04 倍と gm 倍
		for (const [extra, gm] of [['', 1.04 + 0.0025 * (1.4 * 4.1) ** 2], [' gm=1.5', 1.5]] as const) {
			const car = vehicleCar(vehicle(`${SAMPLE}${extra}`));
			const v = gearSpeed(car, 2, 2000);
			for (const [k, factor] of [[0.999, 1.04], [1.001, gm]]) {
				expect(driveAccel(car, 2, v * k)).toBeCloseTo((driveForce(car, 2, v * k) - resistance(car.road, v * k)) / (1200 * factor), 12);
			}
		}
	});

	test('変速の速度は、1 速で 6600 min⁻¹（手計算 52.0 km/h）で、加速の計算とも同じ', () => {
		const car = vehicleCar(vehicle(SAMPLE));
		const speeds = shiftSpeeds(car);
		// 6600 × 2π/60 × 0.3 / 14.35 × 3.6
		expect((speeds[0] ?? 0) * 3.6).toBeCloseTo(52.017, 3);
		const run = simulateRun(car, { speeds: [44], distances: [] });
		expect(run.shifts.map(s => s.gear)).toEqual([0, 1, 2]);
		for (const s of run.shifts) expect(Math.abs(s.v - (speeds[s.gear] ?? 0))).toBeLessThan(0.05);
	});

	test('次の段の加速度が上回る所で変速する', () => {
		// 高い回転でトルクが大きく落ちるので、上限の前に変速する
		const car = vehicleCar(vehicle('m=1200 curve=1000,200;3000,200;6000,40 ig=3,2,1.3 if=4 r=0.3 nmax=6000 drive=awd mu=2 h=0.3'));
		const v = shiftSpeeds(car)[0] ?? NaN;
		expect(v).toBeLessThan(gearSpeed(car, 0, car.nMax) * 0.95);
		expect(driveAccel(car, 0, v)).toBeCloseTo(driveAccel(car, 1, v), 6);
	});

	test('最高速で駆動力と抵抗が釣り合う', () => {
		const car = vehicleCar(vehicle(SAMPLE));
		const top = topSpeed(car);
		expect(top?.by).toBe('balance');
		expect(driveForce(car, top?.gear ?? 0, top?.v ?? 0)).toBeCloseTo(resistance(car.road, top?.v ?? 0), 6);
		// 抵抗が小さければ回転の上限で決まる
		const slick = vehicleCar(vehicle(`${SAMPLE} CdA=0.1`));
		expect(topSpeed(slick)).toMatchObject({ by: 'rev', gear: 4, v: expect.closeTo(gearSpeed(slick, 4, slick.nMax), 9) });
		// 下り坂も
		expect(topSpeed(vehicleCar(vehicle(`${SAMPLE} grade=-20`)))).toMatchObject({ by: 'rev', gear: 4 });
	});

	test('登れる勾配をその坂に入れると、駆動力と抵抗が釣り合う', () => {
		const grades = gradeability(vehicle(SAMPLE));
		// 3 段（エンジンの力で決まる）
		const s = grades[2].grade * 100;
		const net = (g: number) => {
			const car = vehicleCar(vehicle(`${SAMPLE} grade=${g}`));
			let best = -Infinity;
			for (let n = 2000; n <= 6600; n += 5) best = Math.max(best, driveForce(car, 2, gearSpeed(car, 2, n)) - resistance(car.road, gearSpeed(car, 2, n)));
			return best;
		};
		expect(net(s - 0.05)).toBeGreaterThan(0);
		expect(net(s + 0.05)).toBeLessThan(0);
		// 摩擦だけで決まるとき: tanθ = μ − crr（四輪、空気抵抗なし）
		const awd = gradeability(vehicle(`${SAMPLE} drive=awd mu=0.3 CdA=0`));
		expect(awd[0]).toMatchObject({ byTraction: true, grade: expect.closeTo(0.288, 9) });
	});

	/** 力の釣り合いを坂ごとに調べ、登れるいちばん急な角度 [rad] を求める（平らな道で進めなければ null） */
	function steepest(input: VehicleInput, gear: number): number | null {
		const weight = input.m * 9.80665;
		const hl = input.h / input.L;
		const k = tractionCoefficient(input.drive, input.mu, hl, input.wf);
		const ratio = input.ig[gear] * input.if;
		const climbs = (th: number) => {
			for (let j = 0; j <= 3000; j++) {
				const n = input.n0 + (input.nmax - input.n0) * j / 3000;
				const v = n / RPM_PER_RADS * input.r / ratio;
				const force = Math.min(engineTorque(input.curve, n) * ratio * input.eta / input.r, k * weight * Math.cos(th));
				if (force >= weight * (Math.sin(th) + input.crr * Math.cos(th)) + 0.5 * 1.225 * input.CdA * v * v) return true;
			}
			return false;
		};
		if (!climbs(0)) return null;
		let a = 0;
		let b = Math.PI / 2;
		for (let j = 0; j < 40; j++) {
			const c = (a + b) / 2;
			if (climbs(c)) a = c;
			else b = c;
		}
		return a;
	}

	test('登れる勾配: 坂ごとの力の釣り合いを二分法で解いた値と一致し、登れない段は 0 以下', () => {
		const sources = [
			SAMPLE,
			// 比が小さく、高い段では空気抵抗だけで車の重さを大きく超える
			'm=60 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=1 r=0.3',
			'm=50 T=150@4000 P=80@6000 ig=3,1,0.2 if=0.5 r=1.5 CdA=15',
			'm=100 T=150@4000 P=80@6000 ig=3,1 if=4 r=0.3 crr=0.3 drive=rwd mu=2 h=1 L=1.5 wf=0.5',
			'm=20000 T=1200@1200 P=200@2000 ig=6,3.5,2,1.3 if=4 r=0.5 gm=1.2 CdA=6',
		];
		let cannot = 0;
		for (const src of sources) {
			const input = vehicle(src);
			gradeability(input).forEach(({ grade }, gear) => {
				const th = steepest(input, gear);
				if (th == null) {
					cannot++;
					expect(grade, `${src} ${gear + 1}`).toBeLessThanOrEqual(0);
				} else expect(Math.atan(grade), `${src} ${gear + 1}`).toBeCloseTo(th, 4);
			});
		}
		expect(cannot).toBeGreaterThan(3);
	});

	test('クラッチをつないで走れる速度が無くても、滑らせたままの最高速は出す', () => {
		const input = vehicle('m=200 T=60@8000 P=57@10000 ig=2.6,2,1.6,1.3,0.8 if=2 r=0.3 CdA=1.5 n0=7000');
		const r = solveVehicle(input);
		expect(r.top).toBeNull();
		expect(r.t400).not.toBeNull();
		// 7,000 min⁻¹ のトルクでは 1 段の駆動力が前輪の限界 μ W wf / (1 + μh/L) を少し超える。その限界のまま釣り合う速度は √((F − crr W) / (½ρCdA))
		const force = 0.9 * 200 * 9.80665 * 0.6 / (1 + 0.9 * 0.5 / 2.6);
		expect(engineTorque(input.curve, 7000) * 5.2 * 0.9 / 0.3).toBeGreaterThan(force);
		const v = Math.sqrt((force - 0.012 * 200 * 9.80665) / (0.5 * 1.225 * 1.5));
		expect(r.slip).toMatchObject({ gear: 0, v: expect.closeTo(v, 9) });
		expect(v).toBeLessThan(gearSpeed(r.car, 0, 7000));
		expect(r.t400?.v ?? NaN).toBeLessThanOrEqual(v);
		// ふつうの車では、つないだときのほうが速い
		expect(solveVehicle(vehicle(SAMPLE)).slip).toBeNull();
		// どの段でも動けない坂では、どちらも無い
		expect(solveVehicle(vehicle(`${SAMPLE} grade=60`)).slip).toBeNull();
	});

	test('走った結果は、最高速（滑らせたままを含む）を超えない', () => {
		for (const ig of ['3,1', '2.6,2,1.6,1.3,0.8', '5,0.8,0.4']) {
			for (const cda of [0.3, 1.5, 6, 15]) {
				for (const n0 of [1500, 4000, 6000]) {
					const input = vehicle(`m=300 T=60@4000 P=30@6500 ig=${ig} if=2 r=0.3 CdA=${cda} n0=${n0}`);
					const r = solveVehicle(input);
					const most = Math.max(r.top?.v ?? 0, r.slip?.v ?? 0);
					expect(simulateRun(r.car, { speeds: [], distances: [1e6] }).last.v, `${ig} ${cda} ${n0}`).toBeLessThanOrEqual(most * (1 + 1e-9));
				}
			}
		}
	});

	test('とがった点の表でも、最大の駆動力・登れる勾配・最高速が頂点を見落とさない', () => {
		const input = vehicle('m=1200 curve=1000,90;1040,400;1080,90;6000,90 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3 mu=2');
		const r = solveVehicle(input);
		// 400 × 14.35 × 0.9 / 0.3 = 17,220 N は駆動輪の限界を超える。4 段は 400 × 4.1 × 0.9 / 0.3 = 4,920 N
		expect(r.forces[0]).toEqual({ force: r.car.maxForce, byTraction: true });
		expect(r.forces[3]).toMatchObject({ force: expect.closeTo(4920, 6), byTraction: false });
		// 4 段の登れる勾配: sinθ + 0.012 cosθ = (4920 − 空気抵抗) / mg
		const v = 1040 / RPM_PER_RADS * 0.3 / 4.1;
		const s = Math.sin(Math.atan(r.grades[3].grade));
		expect(s + 0.012 * Math.sqrt(1 - s * s)).toBeCloseTo((4920 - 0.5 * 1.225 * 0.65 * v * v) / (1200 * 9.80665), 9);
		// 頂点の近くでだけ駆動力が抵抗を上回る坂（1 段だけの車）
		const only = vehicle('m=1200 curve=1000,90;1040,400;1080,90;30000,90 ig=1 if=4.1 r=0.3 grade=30 mu=2 drive=awd');
		const top = solveVehicle(only).top;
		expect(top?.by).toBe('balance');
		expect(gearRpm(vehicleCar(only), 0, top?.v ?? 0)).toBeGreaterThan(1040);
		expect(gearRpm(vehicleCar(only), 0, top?.v ?? 0)).toBeLessThan(1080);
	});

	test('動き出せない坂と、届かない速度', () => {
		const steep = solveVehicle(vehicle(`${SAMPLE} grade=60`));
		expect(steep.run.status).toBe('noStart');
		expect(steep.top).toBeNull();
		expect(steep.t100).toBeNull();
		const slow = solveVehicle(vehicle('m=20000 T=1200@1200 P=200@2000 ig=6,3.5,2,1.3 if=4 r=0.5 gm=1.2 CdA=6 grade=5'));
		expect(slow.t100).toBeNull();
		expect(slow.t400).not.toBeNull();
	});

	test('次の段で加速できないときは変速しない', () => {
		const car = vehicleCar(vehicle(`${SAMPLE} grade=25`));
		const run = simulateRun(car, { speeds: [], distances: [1000] });
		expect(run.shifts.map(s => s.gear)).toEqual([0]);
		expect(run.last.v).toBeGreaterThan(5);
	});

	test('重い組でも 100 ms に収まる', () => {
		const curve = Array.from({ length: 20 }, (_, k) => `${1000 + 100 * k},${900 + k}`).join(';');
		const input = vehicle(`m=60000 curve=${curve} ig=10,9,8,7,6,5,4,3,2,1 if=2 r=0.5 gm=2`);
		solveVehicle(input);
		const t0 = performance.now();
		const r = solveVehicle(input);
		// 混んだ環境でも落ちないように、目安の 2 倍まで
		expect(performance.now() - t0).toBeLessThan(200);
		expect(r.run.last.step).toBeGreaterThan(5000);
	});

	test('自動の変速は、次の段でクラッチが滑る速度では変速しない', () => {
		const c = { step: 0, v: 1, gear: 0, n: 1000, atLimit: false, accel: 1, nextN: 900, nextAccel: 2, nextAccelAfter: 2, nLaunch: 1500 };
		expect(autoShift(c)).toBe(false);
		expect(autoShift({ ...c, nextN: 1600 })).toBe(true);
		expect(autoShift({ ...c, atLimit: true })).toBe(true);
		expect(autoShift({ ...c, atLimit: true, nextAccel: -0.1 })).toBe(false);
	});
});

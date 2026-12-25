/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey のギア比のゲーム MECH DRAG と、ギア比のパズル（2026.12.0-mech.8）の計算の芯の試験

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as mfm from 'mfm-js';
import {
	DRAG_CARS, DRAG_CAR_KEYS, DRAG_COURSES, DRAG_DISTANCE, DRAG_HILL, DRAG_SPEED, RUN_STEPS_MAX,
	addGear, continueRun, defaultConfig, defaultSetup, dragLinkQuery, dragRunCar, finishRun, forcePlot, formatResult, measure, parseDragLink,
	removeGear, roundResult, roundSetup, setupProblem, shiftAt, shiftAtSteps, speedPlot, startRun,
} from '@/utility/drag-game.js';
import type { DragCarKey, DragCourse, DragLinkQuery, DragRun, DragSetup } from '@/utility/drag-game.js';
import {
	DRAG_PUZZLES, DRAG_PUZZLE_KEYS, answerProblem, dragPuzzleIndex, meets, puzzleCar, runDragPuzzle, startAnswer,
} from '@/utility/drag-puzzles.js';
import type { DragAnswer } from '@/utility/drag-puzzles.js';
import { RPM_PER_RADS, RUN_DT, driveAccel, driveForce, gearRpm, resistance, topSpeed } from '@/utility/vehicle.js';

const G = 9.80665;

function record(car: DragCarKey, course: DragCourse, setup: DragSetup = defaultSetup(car)) {
	return measure(dragRunCar(car, setup, course), course, shiftAt(setup.shift));
}

describe('車', () => {
	test('見かけの質量は、慣性モーメントを足した運動方程式と合う', () => {
		// 軽い車の 1 速。エンジンのトルク 90 N·m、抵抗 0 のとき、つり合いの式を別に解いた加速度と比べる
		const s = defaultSetup('light');
		const spec = DRAG_CARS.light;
		const car = dragRunCar('light', s, 'kmh100');
		const i = s.ig[0] * s.fd;
		const T = 90;
		// 繰り返しで解く: エンジンが車輪に渡すトルクは、自分を加速する分だけ減る
		let a = 0;
		for (let k = 0; k < 200; k++) {
			const toWheel = (T - spec.engineInertia * a * i / spec.radius) * i * spec.efficiency;
			a = (toWheel - spec.wheelInertia * a / spec.radius) / spec.radius / spec.mass;
		}
		expect(T * i * spec.efficiency / spec.radius / car.effectiveMass[0]).toBeCloseTo(a, 10);
		expect(car.mass).toBe(830);
		expect(car.coastMass).toBeCloseTo(830 + 2.4 / (0.28 * 0.28), 9);
		// クラッチが滑る間（2000 min⁻¹ まで）はエンジンの回転が一定なので、車輪の慣性だけ。力は 79 N·m × 11.52 × 0.92 / 0.28
		expect(driveAccel(car, 0, 0)).toBeCloseTo((79 * i * 0.92 / 0.28 - 830 * G * 0.012) / car.coastMass, 9);
		// 比が大きい段ほど重い
		for (let k = 1; k < car.effectiveMass.length; k++) expect(car.effectiveMass[k]).toBeLessThan(car.effectiveMass[k - 1]);
	});

	test('坂道のコースだけ、勾配の抵抗が入る', () => {
		const s = defaultSetup('truck');
		const flat = dragRunCar('truck', s, 'm400');
		const hill = dragRunCar('truck', s, 'hill');
		const theta = Math.atan(DRAG_HILL.grade);
		expect(flat.road.f0).toBeCloseTo(8000 * G * 0.008, 6);
		expect(hill.road.f0).toBeCloseTo(8000 * G * (0.008 * Math.cos(theta) + Math.sin(theta)), 6);
		expect(hill.maxForce).toBeCloseTo(flat.maxForce * Math.cos(theta), 6);
	});

	test('モーターは、低い回転でトルクが一定、その上で出力が一定', () => {
		const { torque } = DRAG_CARS.ev;
		expect(torque(0)).toBe(320);
		expect(torque(3000)).toBe(320);
		for (const n of [6000, 9000, 14000]) expect(torque(n) * n / RPM_PER_RADS / 1000).toBeCloseTo(150, 9);
	});

	test('トラックの 0–100 km/h を外したのは、どの比でも出力が足りないため', () => {
		const { torque, efficiency, nMax, courses } = DRAG_CARS.truck;
		let power = 0;
		for (let n = 1000; n <= nMax; n += 10) power = Math.max(power, torque(n) * n / RPM_PER_RADS * efficiency);
		const { road } = dragRunCar('truck', defaultSetup('truck'), 'kmh100');
		expect(power).toBeLessThan(resistance(road, DRAG_SPEED) * DRAG_SPEED);
		expect(courses).not.toContain('kmh100');
	});

	test('デフォルトの設定は範囲の内で、選べるコースは全部走り終えられる', () => {
		for (const key of DRAG_CAR_KEYS) {
			expect(setupProblem(key, defaultSetup(key))).toBeNull();
			for (const course of DRAG_CARS[key].courses) {
				const r = record(key, course);
				expect(r.status, `${key} ${course}`).toBe('done');
				expect(r.value).toBeGreaterThan(0);
			}
		}
	});
});

describe('走り', () => {
	test('駆動輪の限界だけで決まる発進は、等加速度の手計算と合う', () => {
		// 摩擦を小さくしたスポーツカー。1 速の間は限界の力で一定に押し、走行抵抗は低い速度では小さい
		const s: DragSetup = { fd: 4, ig: [2, 1.5, 1.2, 1], shift: 8000 };
		const car = dragRunCar('sports', s, 'm400', { mu: 0.2 });
		const r = continueRun(car, 'm400', startRun(car), shiftAt(8000), 500);
		// 後輪: μ(1 − wf)/(1 − μ h/L)
		const F = 0.2 * 0.52 / (1 - 0.2 * 0.18) * 1380 * G;
		// 限界は路面を通る力なので、回転する部分の慣性は入らない
		const a = (F - 1380 * G * 0.012) / 1380;
		expect(r.state.step).toBe(500);
		expect(r.state.v).toBeGreaterThan(a * 5 * 0.985);
		expect(r.state.v).toBeLessThan(a * 5);
	});

	test('最高速では、駆動力と走行抵抗が釣り合う', () => {
		const car = dragRunCar('light', defaultSetup('light'), 'top');
		const top = topSpeed(car);
		expect(top?.by).toBe('balance');
		expect(driveForce(car, top!.gear, top!.v)).toBeCloseTo(resistance(car.road, top!.v), 3);
		expect(record('light', 'top').value).toBe(Math.round(top!.v * 36) / 10);
	});

	test('同じ設定なら同じ記録になり、コマの分け方では変わらない', () => {
		for (const key of DRAG_CAR_KEYS) {
			const s = defaultSetup(key);
			const car = dragRunCar(key, s, 'm400');
			const rule = shiftAt(s.shift);
			const whole = finishRun(car, 'm400', rule);
			let r: DragRun = startRun(car);
			for (let k = 0; r.status === 'running' && k < 100000; k++) r = continueRun(car, 'm400', r, rule, 1 + k % 7);
			expect(r).toEqual(whole);
			expect(record(key, 'm400')).toEqual(record(key, 'm400'));
			// 走りの終わりの刻みは、記録の時間を含む刻み
			const t = record(key, 'm400').value!;
			expect(whole.state.step * RUN_DT).toBeGreaterThanOrEqual(t - 0.006);
			expect((whole.state.step - 1) * RUN_DT).toBeLessThanOrEqual(t + 0.006);
			expect(whole.state.x).toBeGreaterThanOrEqual(DRAG_DISTANCE);
		}
	});

	test('自動は決めた回転数で変速する。手動は、変速した刻みをなぞると同じ記録になる', () => {
		const s = defaultSetup('sports');
		const car = dragRunCar('sports', s, 'm400');
		const run = finishRun(car, 'm400', shiftAt(s.shift));
		expect(run.shiftSteps.length).toBe(3);
		// 最初の変速の刻みまで進めると、ちょうど回転数を超えた所
		const before = continueRun(car, 'm400', startRun(car), shiftAt(s.shift), run.shiftSteps[0]);
		const n = gearRpm(car, 0, before.state.v);
		expect(n).toBeGreaterThanOrEqual(s.shift);
		expect(n).toBeLessThan(s.shift * 1.02);
		expect(measure(car, 'm400', shiftAtSteps(run.shiftSteps))).toEqual(measure(car, 'm400', shiftAt(s.shift)));
	});

	test('変速しないと、回転の上限で頭打ちになる', () => {
		const s = defaultSetup('light');
		const car = dragRunCar('light', s, 'm400');
		const r = finishRun(car, 'm400', shiftAtSteps([]));
		expect(r.status).toBe('done');
		expect(gearRpm(car, 0, r.state.v)).toBeCloseTo(DRAG_CARS.light.nMax, 6);
	});

	test('動き出せない・坂の途中で止まる・時間の上限', () => {
		const weak: DragSetup = { fd: 2, ig: [2, 1.5, 1.2, 1], shift: 2000 };
		const car = dragRunCar('truck', weak, 'hill');
		expect(startRun(car).status).toBe('noStart');
		expect(measure(car, 'hill', shiftAt(2000))).toMatchObject({ status: 'noStart', value: null });

		// 比が小さすぎると、動き出せても、どの段でもクラッチがつながらない。走りは見せる
		const slip = dragRunCar('light', { fd: 2, ig: [0.8, 0.7, 0.6], shift: 5500 }, 'top');
		expect(measure(slip, 'top', shiftAt(5500))).toMatchObject({ status: 'slipOnly', value: null });
		expect(finishRun(slip, 'top', shiftAt(5500)).state.x).toBeGreaterThan(100);

		// 手動で早く変速しすぎると、力が足りずに止まる（後ろへは下がらない）
		const s = defaultSetup('truck');
		const hill = dragRunCar('truck', s, 'hill');
		const stopped = finishRun(hill, 'hill', shiftAtSteps([50, 200, 350, 500]));
		expect(stopped.status).toBe('stopped');
		expect(stopped.state.v).toBe(0);
		expect(measure(hill, 'hill', shiftAtSteps(stopped.shiftSteps))).toMatchObject({ status: 'stopped', value: null });

		const slow = dragRunCar('truck', s, 'kmh100');
		const late = finishRun(slow, 'kmh100', shiftAt(s.shift));
		expect(late.status).toBe('timeout');
		expect(late.state.step).toBe(RUN_STEPS_MAX);
	});

	test('最高速のコースで見せる走りは、必ず終わる', () => {
		for (const key of DRAG_CAR_KEYS) {
			const s = defaultSetup(key);
			for (const shift of [DRAG_CARS[key].shiftRange.min, s.shift, DRAG_CARS[key].shiftRange.max]) {
				const car = dragRunCar(key, s, 'top');
				const r = finishRun(car, 'top', shiftAt(shift));
				// 時間の上限まで走り続けず、伸びが小さくなった所で終える
				expect(r.status, `${key} ${shift}`).toBe('done');
				expect(r.state.step * RUN_DT, `${key} ${shift}`).toBeLessThan(110);
				// 終わりの 1 秒の伸びは小さいか、最高速の 98% に着いている
				const back = r.trace[r.trace.length - 21][1];
				expect(r.state.v >= topSpeed(car)!.v * 0.98 || r.state.v * 3.6 - back < 0.18, `${key} ${shift}`).toBe(true);
			}
		}
	});

	test('最高速のコースも、コマの分け方では終わる所が変わらない', () => {
		const s = { ...defaultSetup('truck'), shift: 1400 };
		const car = dragRunCar('truck', s, 'top');
		let r: DragRun = startRun(car);
		for (let k = 0; r.status === 'running' && k < 100000; k++) r = continueRun(car, 'top', r, shiftAt(s.shift), 1 + k % 7);
		expect(r).toEqual(finishRun(car, 'top', shiftAt(s.shift)));
	});

	test('記録は画面に出す桁に丸める', () => {
		expect(roundResult('m400', 18.9649)).toBe(18.96);
		expect(roundResult('top', 172.449)).toBe(172.4);
		expect(formatResult('kmh100', 12.6)).toBe('12.60 s');
		expect(formatResult('top', 168)).toBe('168.0 km/h');
	});
});

describe('芯の書き方', () => {
	const math = (text: string) => [...new Set([...text.replace(/\/\/.*$/gm, '').matchAll(/Math\.(\w+)/g)].map(m => m[1]))].sort();
	const read = (f: string) => readFileSync(resolve(import.meta.dirname, '../../src/utility', f), 'utf-8');
	const allowed = ['PI', 'abs', 'floor', 'max', 'min', 'round', 'sqrt'];

	test('端末で末尾の桁が変わりうる関数を使わない', () => {
		for (const f of ['drag-game.ts', 'drag-puzzles.ts']) {
			const text = read(f);
			expect(math(text).filter(name => !allowed.includes(name)), f).toEqual([]);
			expect(text.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')).not.toContain('**');
		}
	});

	test('vehicle.ts の加速の芯も同じ', () => {
		const text = read('vehicle.ts');
		const from = text.indexOf('//#region 加速の芯');
		const core = text.slice(from, text.indexOf('//#endregion', from));
		expect(from).toBeGreaterThan(0);
		expect(core).toContain('export function simulateRun');
		expect(math(core).filter(name => !allowed.includes(name))).toEqual([]);
		// 最高速は芯の外にあるので、別に見る
		const top = text.slice(text.indexOf('export function topSpeed'));
		expect(math(top.slice(0, top.indexOf('\n}'))).filter(name => !allowed.includes(name))).toEqual([]);
	});
});

describe('設定の確かめ', () => {
	const ok = defaultSetup('light');

	test('範囲の外・数でない値・並びの順を断る', () => {
		const bad: [DragSetup, string][] = [
			[{ ...ok, fd: 1.99 }, 'fd'],
			[{ ...ok, fd: 8.01 }, 'fd'],
			[{ ...ok, fd: NaN }, 'fd'],
			[{ ...ok, fd: Infinity }, 'fd'],
			[{ ...ok, ig: [3, 2] }, 'gears'],
			[{ ...ok, ig: [4, 3, 2.5, 2, 1.5, 1, 0.8] }, 'gears'],
			[{ ...ok, ig: [6, 2, 1] }, 'ig'],
			[{ ...ok, ig: [3, 2, 0.1] }, 'ig'],
			[{ ...ok, ig: [3, NaN, 1] }, 'ig'],
			[{ ...ok, ig: [3, 3, 1] }, 'order'],
			[{ ...ok, ig: [3, 1, 2] }, 'order'],
			[{ ...ok, shift: 2990 }, 'shift'],
			[{ ...ok, shift: 7010 }, 'shift'],
			[{ ...ok, ig: null as never }, 'gears'],
		];
		for (const [s, code] of bad) expect(setupProblem('light', s)?.code, JSON.stringify(s)).toBe(code);
		expect(setupProblem('light', { ...ok, ig: [3, 1, 2] })).toEqual({ code: 'order', gear: 3 });
	});

	test('段を足す・減らす', () => {
		const six = addGear('light', ok)!;
		expect(six.ig).toEqual([...ok.ig, 0.64]);
		expect(addGear('light', six)).toBeNull();
		expect(removeGear('light', six)?.ig).toEqual(ok.ig);
		expect(removeGear('ev', defaultSetup('ev'))).toBeNull();
		// 足した段が範囲の外になるときは足さない
		expect(addGear('light', { ...ok, ig: [3, 2, 1, 0.45] })).toBeNull();
		// デフォルトの設定そのものは変えない
		expect(defaultSetup('light')).toEqual(ok);
	});
});

describe('共有リンク', () => {
	const query = (text: string): DragLinkQuery => Object.fromEntries(new URLSearchParams(text));

	test('行って戻ると同じ設定になる', () => {
		for (const car of DRAG_CAR_KEYS) {
			for (const course of DRAG_CARS[car].courses) {
				const c = { car, course, setup: roundSetup({ ...defaultSetup(car), fd: 4.126 }) };
				expect(parseDragLink(query(dragLinkQuery(c)))).toEqual(c);
			}
		}
	});

	test('いちばん長い設定も読める', () => {
		const c = { car: 'truck' as const, course: 'm400' as const, setup: { fd: 4.55, ig: [9.99, 8.88, 7.77, 6.66, 5.55, 4.44, 3.33, 2.22], shift: 2800 } };
		expect(parseDragLink(query(dragLinkQuery(c)))).toEqual(c);
	});

	test('ノートの中で 1 つの URL として読まれる', () => {
		const link = `https://example.com/mech-drag?${dragLinkQuery(defaultConfig())}`;
		const [node] = mfm.parse(link);
		expect(node).toMatchObject({ type: 'url', props: { url: link } });
	});

	test('壊れたリンクは null（デフォルトの設定に戻す）', () => {
		const good = query(dragLinkQuery(defaultConfig()));
		expect(parseDragLink(good)).not.toBeNull();
		const bad: DragLinkQuery[] = [
			{},
			{ ...good, car: undefined },
			{ ...good, car: 'plane' },
			{ ...good, car: '__proto__' },
			{ ...good, course: 'constructor' },
			// トラックの 0–100 km/h は選べない
			{ car: 'truck', course: 'kmh100', fd: '4.2', ig: '6,3.6,2.3,1.5,1,0.75', n: '2100' },
			{ ...good, fd: '' },
			{ ...good, fd: '-4' },
			{ ...good, fd: '1e1' },
			{ ...good, fd: '4.123' },
			{ ...good, fd: '99' },
			{ ...good, ig: '' },
			{ ...good, ig: '3,2' },
			{ ...good, ig: '3,2,,1' },
			{ ...good, ig: '1,2,3' },
			{ ...good, ig: '3,2,NaN' },
			{ ...good, ig: Array.from({ length: 5000 }, () => '1').join(',') },
			{ ...good, n: '0' },
			{ ...good, n: '99999' },
			{ ...good, n: 'Infinity' },
			{ ...good, n: '5500.5' },
		];
		for (const q of bad) expect(parseDragLink(q), JSON.stringify(q).slice(0, 80)).toBeNull();
	});
});

describe('図', () => {
	test('線図の値は有限で、範囲の内に収まる', () => {
		for (const key of DRAG_CAR_KEYS) {
			const s = defaultSetup(key);
			for (const course of DRAG_COURSES) {
				const p = forcePlot(dragRunCar(key, s, course), s.shift, DRAG_CARS[key].knees);
				for (const { points } of p.series) {
					for (const [x, y] of points) {
						expect(x).toBeGreaterThanOrEqual(0);
						expect(x).toBeLessThanOrEqual(p.xRange[1] * (1 + 1e-9));
						expect(Number.isFinite(y)).toBe(true);
					}
				}
				expect(p.xTicks.length).toBeGreaterThan(2);
			}
		}
		const car = dragRunCar('sports', defaultSetup('sports'), 'm400');
		expect(forcePlot(car, 6500, DRAG_CARS.sports.knees).limited).toBe(true);
		expect(speedPlot([[0, 0]]).xRange).toEqual([0, 1]);
	});

	test('曲線の折れ目の点を落とさない', () => {
		// 軽い車の 1 速の頂点は 91 N·m（4000 min⁻¹）: 91 × 3.2 × 3.6 × 0.92 / 0.28 = 3,444.5 N。上端はその 1.15 倍
		const car = dragRunCar('light', defaultSetup('light'), 'm400');
		expect(forcePlot(car, 5500, DRAG_CARS.light.knees).yRange[1]).toBeCloseTo(3.44448 * 1.15, 9);
		// 等間隔の点の間だけにある鋭い山。変速する回転数の前でも後でも、限界に届くことを見つける
		const spike = (at: number) => ({ ...car, torque: (n: number) => Math.max(20, 400 - Math.abs(n - at)) });
		for (const at of [3010, 6313]) {
			const p = forcePlot(spike(at), 5500, [at]);
			expect(p.limited, `${at}`).toBe(true);
			expect(p.yRange[1], `${at}`).toBeCloseTo(car.maxForce / 1000 * 1.15, 9);
		}
		// モーターは、出力が 150 kW になる 4,476 min⁻¹ でトルクが折れる
		expect(DRAG_CARS.ev.knees[0]).toBeCloseTo(4476.2, 1);
	});
});

describe('ギア比のパズル', () => {
	test('10 問で鍵は重ならず、4 種の車が全部出る', () => {
		expect(DRAG_PUZZLES.length).toBe(10);
		expect(new Set(DRAG_PUZZLE_KEYS).size).toBe(10);
		expect(new Set(DRAG_PUZZLES.map(p => p.car)).size).toBe(4);
	});

	// 探して出した最良の値（時間 [s]、最高速 [km/h]）。変えられる値が 1 つの問題は総当たり、ほかは座標ごとの探索と差分進化の 2 通りで、同じ値になった
	const BEST: Record<string, number> = {
		shift: 18.32, top: 172.4, fd: 11.7, wet: 8.58, single: 7.05, drive: 17.47, two: 14.33, climb: 39.99, haul: 29.73, master: 11.68,
	};

	for (const p of DRAG_PUZZLES) {
		test(`${p.key}: 例は ★ に届き、始めの値では解けない`, () => {
			expect(answerProblem(p, p.start)).toBeNull();
			expect(answerProblem(p, p.example)).toBeNull();
			const good = runDragPuzzle(p, p.example);
			expect(good.star).toBe(true);
			expect(good.solved).toBe(true);
			const first = runDragPuzzle(p, startAnswer(p));
			expect(first.solved).toBe(false);
			expect(first.star).toBe(false);

			// 目安は最良の値から 2% 以上ゆるく、目標は目安よりゆるい
			const best = BEST[p.key];
			if (p.course === 'top') {
				expect(p.par).toBeLessThanOrEqual(best * 0.98);
				expect(p.goal).toBeLessThan(p.par);
				expect(good.outcome!.value).toBeLessThanOrEqual(best);
			} else {
				expect(p.par).toBeGreaterThanOrEqual(best * 1.02);
				expect(p.goal).toBeGreaterThan(p.par);
				expect(good.outcome!.value).toBeGreaterThanOrEqual(best);
			}
			// 目安は、画面に出す桁で書いてある
			expect(roundResult(p.course, p.par)).toBe(p.par);
		});
	}

	test('変えられる値が 1 つの問題は、総当たりの最良が上の表と合う', () => {
		for (const [key, from, to] of [['shift', 3000, 7000], ['wet', 121, 500], ['single', 300, 1600], ['fd', 200, 800]] as const) {
			const p = DRAG_PUZZLES.find(x => x.key === key)!;
			let best = Infinity;
			const step = key === 'shift' ? 10 : 1;
			for (let k = from; k <= to; k += step) {
				const a: DragAnswer = startAnswer(p);
				if (key === 'shift') a.shift = k;
				else if (key === 'wet') a.ig[0] = k / 100;
				else a.fd = k / 100;
				const r = runDragPuzzle(p, a);
				if (r.outcome?.value != null && r.limits.every(l => l.ok)) best = Math.min(best, r.outcome.value);
			}
			expect(best, key).toBe(BEST[key]);
		}
	});

	test('濡れた路面では、限界にある間は 1 速の比を変えても同じで、変速が早まると遅くなる', () => {
		const p = DRAG_PUZZLES.find(x => x.key === 'wet')!;
		const time = (first: number) => runDragPuzzle(p, { ...p.start, ig: [first, ...p.start.ig.slice(1)] }).outcome!.value!;
		expect(time(1.5)).toBe(time(2));
		// 7000 min⁻¹ で 100 km/h に届く比は 7000 × 2π/60 × 0.32 / (4 × 27.78) = 2.11。これより大きいと、途中で変速が要る
		expect(time(2.2)).toBeGreaterThan(time(2) + 0.15);
		// 比が小さすぎると、限界まで力が出ない
		expect(time(1.3)).toBeGreaterThan(time(2) + 0.15);
	});

	test('雪の坂は、後輪駆動では動き出せず、前輪駆動では目標に届かない', () => {
		const p = DRAG_PUZZLES.find(x => x.key === 'drive')!;
		// 摩擦の限界の手計算: 前輪 μ wf/(1 + μh/L) = 0.186、後輪 μ(1 − wf)/(1 − μh/L) = 0.130。要る力は sinθ/cosθ + crr = 0.162
		const k = (drive: DragAnswer['drive']) => {
			const car = puzzleCar(p, { ...p.example, drive });
			return car.maxForce / car.road.f0 * (0.15 + 0.012);
		};
		expect(k('fwd')).toBeCloseTo(0.32 * 0.62 / (1 + 0.32 * 0.21), 9);
		expect(k('rwd')).toBeCloseTo(0.32 * 0.38 / (1 - 0.32 * 0.21), 9);
		for (let fd = 2; fd <= 8; fd += 0.25) {
			expect(runDragPuzzle(p, { ...p.start, fd, drive: 'rwd' }).outcome?.status).toBe('noStart');
			expect(runDragPuzzle(p, { ...p.start, fd, drive: 'fwd' }).solved).toBe(false);
		}
	});

	test('変えられない値と、範囲の外の答えは断る', () => {
		const p = DRAG_PUZZLES.find(x => x.key === 'shift')!;
		expect(answerProblem(p, { ...p.start, fd: 5 })).toEqual({ code: 'fixed' });
		expect(answerProblem(p, { ...p.start, ig: [3, 2, 1.4, 1, 0.8] })).toEqual({ code: 'fixed' });
		expect(answerProblem(p, { ...p.start, ig: [3.4, 2, 1.4, 1] })).toEqual({ code: 'fixed' });
		expect(answerProblem(p, { ...p.start, drive: 'awd' })).toEqual({ code: 'fixed' });
		expect(answerProblem(p, { ...p.start, shift: NaN })?.code).toBe('shift');
		expect(runDragPuzzle(p, { ...p.start, fd: 5 })).toEqual({ outcome: null, limits: [], solved: false, star: false });
		const d = DRAG_PUZZLES.find(x => x.key === 'drive')!;
		expect(answerProblem(d, { ...d.start, drive: 'tank' as never })).toEqual({ code: 'fixed' });
	});

	test('条件の向きと URL の鍵', () => {
		expect(meets('top', 180, 180)).toBe(true);
		expect(meets('top', 179.9, 180)).toBe(false);
		expect(meets('m400', 19, 19)).toBe(true);
		expect(meets('m400', 19.01, 19)).toBe(false);
		expect(meets('hill', null, 60)).toBe(false);
		expect(dragPuzzleIndex(undefined)).toBe(-1);
		expect(dragPuzzleIndex(DRAG_PUZZLES[4].key)).toBe(4);
		expect(dragPuzzleIndex('nope')).toBe(0);
	});
});

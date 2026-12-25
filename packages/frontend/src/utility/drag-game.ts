/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ギア比で加速を競うゲーム MECH DRAG（/mech-drag。Mech-Misskey で追加。2026.12.0-mech.8）の芯。画面には触れない純粋な関数だけを置く。
// 車はどれも架空で、実在の車の諸元ではない。加速の計算は vehicle.ts の「加速の芯」を使う。
// 端末で記録が変わらないように、結果に効く計算は四則と平方根だけで書く（三角関数や Math.pow は、端末で末尾の桁が違ってよい決まりのため）。
//
// 見かけの質量は、車ごとの慣性モーメントから出す。エンジンの角加速度は a i/r なので、
//   m a = (T − I_e a i/r) i η/r − I_w a/r² − R  から  m_eff = m + I_w/r² + η I_e i²/r²
// クラッチが滑る間はエンジンの回転が一定なので I_e の項は無い。駆動輪の限界にあるときは、路面の力と m だけで決まる（vehicle.ts の driveAccel。
// 駆動しない車輪の慣性は略す。前輪・後輪駆動の車で 2 % ほど）

import { niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import {
	RPM_PER_RADS, RUN_DT, RUN_LIMIT_S,
	advance, driveForce, engineTorque, gearSpeed, resistance, roadLoad, simulateRun, slope, startState, topSpeed, tractionCoefficient,
} from '@/utility/vehicle.js';
import type { DriveType, RunCar, RunResult, RunState, ShiftRule } from '@/utility/vehicle.js';

const G = 9.80665;

//#region 車とコース

export type DragCourse = 'kmh100' | 'm400' | 'top' | 'hill';
export const DRAG_COURSES: readonly DragCourse[] = ['kmh100', 'm400', 'top', 'hill'];

/** 坂道のコースの長さ [m] と勾配（tanθ） */
export const DRAG_HILL = { distance: 200, grade: 0.15 } as const;
export const DRAG_DISTANCE = 400;
export const DRAG_SPEED = 100 / 3.6;

export type DragCarKey = 'light' | 'sports' | 'truck' | 'ev';
export const DRAG_CAR_KEYS: readonly DragCarKey[] = ['light', 'sports', 'truck', 'ev'];

type Range = { min: number; max: number };

/** 遊ぶ人が決める値 */
export type DragSetup = {
	/** 最終減速比 */
	fd: number;
	/** 各段の比（大きい順） */
	ig: number[];
	/** 変速する回転数 [min⁻¹] */
	shift: number;
};

export type DragCar = {
	/** 質量（乗員を含む）[kg] */
	mass: number;
	/** タイヤの半径 [m] */
	radius: number;
	efficiency: number;
	/** 空気抵抗 CdA [m²] と転がり抵抗係数 */
	cda: number;
	crr: number;
	drive: DriveType;
	/** 路面との摩擦係数 */
	mu: number;
	/** 重心の高さ / ホイールベース と、前軸の荷重の割合 */
	hOverL: number;
	wf: number;
	/** エンジン（モーター）と、車輪 4 本分の慣性モーメント [kg·m²] */
	engineInertia: number;
	wheelInertia: number;
	/** トルクの曲線の折れ目の回転数 [min⁻¹]（線図でとがった所を落とさないように使う） */
	knees: readonly number[];
	/** 回転の上限と発進の回転数 [min⁻¹]（モーターは止まった所から回せるので 0） */
	nMax: number;
	nLaunch: number;
	shiftTime: number;
	/** 回転数 [min⁻¹] からトルク [N·m] */
	torque: (n: number) => number;
	/** 選べるコース（どう設定しても届かないものは入れない） */
	courses: readonly DragCourse[];
	/** 段の数・比・変速の回転数の範囲 */
	gears: Range;
	fdRange: Range;
	igRange: Range;
	shiftRange: Range;
	/** デフォルトの設定 */
	setup: DragSetup;
};

/** 点の表（回転数, トルク）の間を直線でつなぐエンジン */
function pointEngine(table: readonly (readonly [number, number])[]): Pick<DragCar, 'torque' | 'knees'> {
	const points = table.map(([n, T]) => ({ n, T }));
	const curve = { kind: 'points' as const, points, lo: points[0].n, hi: points[points.length - 1].n };
	return { torque: n => engineTorque(curve, n), knees: points.map(p => p.n) };
}

/** 低い回転ではトルクが一定、その上では出力が一定のモーター（T [N·m]、P [kW]） */
function motor(T: number, P: number): Pick<DragCar, 'torque' | 'knees'> {
	const power = P * 1000 * RPM_PER_RADS;
	return { torque: n => n > 0 ? Math.min(T, power / n) : T, knees: [power / T] };
}

export const DRAG_CARS: Record<DragCarKey, DragCar> = {
	// 軽い車。前輪駆動で、エンジンが小さい
	light: {
		mass: 830, radius: 0.28, efficiency: 0.92, cda: 0.6, crr: 0.012,
		drive: 'fwd', mu: 0.9, hOverL: 0.21, wf: 0.62,
		engineInertia: 0.09, wheelInertia: 2.4, nMax: 7000, nLaunch: 2000, shiftTime: 0.35,
		...pointEngine([[1000, 64], [2000, 79], [3000, 88], [4000, 91], [5000, 87], [6000, 78], [7000, 60]]),
		courses: ['kmh100', 'm400', 'top', 'hill'],
		gears: { min: 3, max: 6 }, fdRange: { min: 2, max: 8 }, igRange: { min: 0.4, max: 5 }, shiftRange: { min: 3000, max: 7000 },
		setup: { fd: 3.6, ig: [3.2, 1.9, 1.3, 1, 0.8], shift: 5500 },
	},
	// 後輪駆動のスポーツカー。1 速ではタイヤの限界に当たる
	sports: {
		mass: 1380, radius: 0.32, efficiency: 0.92, cda: 0.66, crr: 0.012,
		drive: 'rwd', mu: 1, hOverL: 0.18, wf: 0.48,
		engineInertia: 0.2, wheelInertia: 4.8, nMax: 8000, nLaunch: 3000, shiftTime: 0.2,
		...pointEngine([[1000, 190], [2000, 250], [3000, 300], [4000, 330], [5000, 342], [6000, 328], [7000, 296], [8000, 240]]),
		courses: ['kmh100', 'm400', 'top', 'hill'],
		gears: { min: 4, max: 7 }, fdRange: { min: 2, max: 7 }, igRange: { min: 0.4, max: 5 }, shiftRange: { min: 4000, max: 8000 },
		setup: { fd: 3.2, ig: [3.4, 2.3, 1.7, 1.3, 1, 0.8], shift: 6500 },
	},
	// 荷を積んだディーゼルのトラック。回転の幅が狭く、段が多い
	truck: {
		mass: 8000, radius: 0.48, efficiency: 0.88, cda: 6.5, crr: 0.008,
		drive: 'rwd', mu: 0.8, hOverL: 0.31, wf: 0.4,
		engineInertia: 1.6, wheelInertia: 60, nMax: 2800, nLaunch: 1000, shiftTime: 0.8,
		...pointEngine([[800, 400], [1200, 530], [1600, 560], [2000, 520], [2400, 440], [2800, 330]]),
		// 100 km/h の走行抵抗に要る出力が、エンジンの出力を超える
		courses: ['m400', 'top', 'hill'],
		gears: { min: 4, max: 8 }, fdRange: { min: 2, max: 9 }, igRange: { min: 0.4, max: 10 }, shiftRange: { min: 1400, max: 2800 },
		setup: { fd: 4.2, ig: [6, 3.6, 2.3, 1.5, 1, 0.75], shift: 2100 },
	},
	// 四輪駆動の電気自動車。段が 1 つでも走れる
	ev: {
		mass: 1750, radius: 0.33, efficiency: 0.94, cda: 0.62, crr: 0.011,
		drive: 'awd', mu: 1, hOverL: 0.17, wf: 0.5,
		engineInertia: 0.06, wheelInertia: 5.6, nMax: 14000, nLaunch: 0, shiftTime: 0.25,
		...motor(320, 150),
		courses: ['kmh100', 'm400', 'top', 'hill'],
		gears: { min: 1, max: 2 }, fdRange: { min: 3, max: 16 }, igRange: { min: 0.4, max: 3 }, shiftRange: { min: 3000, max: 14000 },
		setup: { fd: 7, ig: [1], shift: 12000 },
	},
};

/** パズルで駆動方式を選ぶときの、部品の重さ [kg] と伝達効率の倍率 */
export const DRIVE_PARTS: Record<DriveType, { mass: number; efficiency: number }> = {
	fwd: { mass: 0, efficiency: 1 },
	rwd: { mass: 30, efficiency: 0.97 },
	awd: { mass: 80, efficiency: 0.94 },
};
export const DRAG_DRIVES: readonly DriveType[] = ['fwd', 'rwd', 'awd'];

/** 車から変えた条件（パズルの路面・坂・駆動方式） */
export type DragConditions = {
	mu?: number;
	/** 坂道のコースの勾配（tanθ） */
	grade?: number;
	drive?: DriveType;
};

//#endregion

//#region 設定の確かめと丸め

/** 比は 0.01、回転数は 10 min⁻¹ に丸める（共有リンクと、画面の値と、計算の値をそろえるため） */
export function roundSetup(s: DragSetup): DragSetup {
	return { fd: Math.round(s.fd * 100) / 100, ig: s.ig.map(v => Math.round(v * 100) / 100), shift: Math.round(s.shift / 10) * 10 };
}

/** だめな理由。gear は段の番号（1 から） */
export type DragSetupProblem =
	| { code: 'fd' | 'shift' | 'gears'; min: number; max: number }
	| { code: 'ig'; gear: number; min: number; max: number }
	| { code: 'order'; gear: number };

export function setupProblem(key: DragCarKey, s: DragSetup): DragSetupProblem | null {
	const car = DRAG_CARS[key];
	const inside = (v: number, r: Range) => typeof v === 'number' && v >= r.min && v <= r.max;
	if (!Array.isArray(s.ig) || !inside(s.ig.length, car.gears)) return { code: 'gears', ...car.gears };
	if (!inside(s.fd, car.fdRange)) return { code: 'fd', ...car.fdRange };
	for (let k = 0; k < s.ig.length; k++) {
		if (!inside(s.ig[k], car.igRange)) return { code: 'ig', gear: k + 1, ...car.igRange };
		if (k > 0 && !(s.ig[k] < s.ig[k - 1])) return { code: 'order', gear: k + 1 };
	}
	if (!inside(s.shift, car.shiftRange)) return { code: 'shift', ...car.shiftRange };
	return null;
}

export function defaultSetup(key: DragCarKey): DragSetup {
	const s = DRAG_CARS[key].setup;
	return { ...s, ig: [...s.ig] };
}

/** 上に 1 段足す（足せなければ null） */
export function addGear(key: DragCarKey, s: DragSetup): DragSetup | null {
	const car = DRAG_CARS[key];
	if (s.ig.length >= car.gears.max) return null;
	const next = roundSetup({ ...s, ig: [...s.ig, s.ig[s.ig.length - 1] * 0.8] });
	return setupProblem(key, next) == null ? next : null;
}

export function removeGear(key: DragCarKey, s: DragSetup): DragSetup | null {
	if (s.ig.length <= DRAG_CARS[key].gears.min) return null;
	return { ...s, ig: s.ig.slice(0, -1) };
}

//#endregion

//#region 共有リンク

export type DragConfig = { car: DragCarKey; course: DragCourse; setup: DragSetup };
export type DragLinkQuery = { car?: string; course?: string; fd?: string; ig?: string; n?: string };

const RATIO_FORM = /^\d{1,2}(\.\d{1,2})?$/;
const RPM_FORM = /^\d{3,5}$/;
/** 比の並びの長さの上限（8 段 × 5 字と区切り） */
const IG_MAX_LENGTH = 48;

export function dragLinkQuery(c: DragConfig): string {
	const s = roundSetup(c.setup);
	return `car=${c.car}&course=${c.course}&fd=${s.fd}&ig=${s.ig.join(',')}&n=${s.shift}`;
}

/** リンクの設定を読む。1 つでも読めない・範囲の外なら null（呼ぶ側がデフォルトの設定にする） */
export function parseDragLink(q: DragLinkQuery): DragConfig | null {
	const car = DRAG_CAR_KEYS.find(k => k === q.car);
	const course = DRAG_COURSES.find(k => k === q.course);
	if (car == null || course == null || !DRAG_CARS[car].courses.includes(course)) return null;
	const { fd, ig, n } = q;
	if (typeof fd !== 'string' || typeof ig !== 'string' || typeof n !== 'string') return null;
	if (ig.length > IG_MAX_LENGTH || !RATIO_FORM.test(fd) || !RPM_FORM.test(n)) return null;
	const parts = ig.split(',');
	if (!parts.every(p => RATIO_FORM.test(p))) return null;
	const setup = roundSetup({ fd: Number(fd), ig: parts.map(Number), shift: Number(n) });
	return setupProblem(car, setup) == null ? { car, course, setup } : null;
}

export function defaultConfig(): DragConfig {
	return { car: 'light', course: 'kmh100', setup: defaultSetup('light') };
}

//#endregion

//#region 走らせる

/** 設定から、加速の芯で走らせる車を作る */
export function dragRunCar(key: DragCarKey, setup: DragSetup, course: DragCourse, cond: DragConditions = {}): RunCar {
	const car = DRAG_CARS[key];
	const parts = cond.drive != null ? DRIVE_PARTS[cond.drive] : { mass: 0, efficiency: 1 };
	const mass = car.mass + parts.mass;
	const efficiency = car.efficiency * parts.efficiency;
	const r2 = car.radius * car.radius;
	const ratios = setup.ig.map(i => i * setup.fd);
	const rolling = mass + car.wheelInertia / r2;
	const grade = course === 'hill' ? cond.grade ?? DRAG_HILL.grade : 0;
	return {
		ratios,
		mass,
		effectiveMass: ratios.map(i => rolling + efficiency * car.engineInertia * i * i / r2),
		coastMass: rolling,
		torque: car.torque,
		nMax: car.nMax,
		nLaunch: car.nLaunch,
		radius: car.radius,
		efficiency,
		maxForce: tractionCoefficient(cond.drive ?? car.drive, cond.mu ?? car.mu, car.hOverL, car.wf) * mass * G * slope(grade).cos,
		road: roadLoad(mass, car.crr, car.cda, grade),
		shiftTime: car.shiftTime,
	};
}

/** 決めた回転数か回転の上限で変速する。次の段で加速できないときは変速しない */
export function shiftAt(n: number): ShiftRule {
	return c => (c.atLimit || c.n >= n) && c.nextAccel > 0 && c.nextAccelAfter > 0;
}

/** 手動で変速した刻みの番号をなぞる */
export function shiftAtSteps(steps: readonly number[]): ShiftRule {
	return c => steps.includes(c.step);
}

/** コースを走り終えたか（最高速のコースには終わりが無い） */
export function reached(course: DragCourse, s: { v: number; x: number }): boolean {
	switch (course) {
		case 'kmh100': return s.v >= DRAG_SPEED;
		case 'm400': return s.x >= DRAG_DISTANCE;
		case 'hill': return s.x >= DRAG_HILL.distance;
		case 'top': return false;
	}
}

export type DragOutcome = {
	course: DragCourse;
	/** slipOnly は、変速比が小さすぎて、どの段でもクラッチがつながる速度に届かない（最高速のコースだけ） */
	status: RunResult['status'] | 'slipOnly';
	/** 時間 [s]（0.01 秒に丸めた値）か、最高速 [km/h]（0.1 に丸めた値）。届かなければ null */
	value: number | null;
	/** 最高速のときの段（0 から）と、何で決まったか */
	top: { gear: number; by: 'rev' | 'balance' } | null;
};

/** 画面に出す桁に丸める（★ はこの値で決める） */
export function roundResult(course: DragCourse, v: number): number {
	return course === 'top' ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100;
}

export function formatResult(course: DragCourse, v: number): string {
	return course === 'top' ? `${v.toFixed(1)} km/h` : `${v.toFixed(2)} s`;
}

/** 記録を出す。最高速は時間の計算ではなく、駆動力と走行抵抗の釣り合いから出す */
export function measure(car: RunCar, course: DragCourse, rule: ShiftRule): DragOutcome {
	if (course === 'top') {
		const top = topSpeed(car);
		return {
			course,
			status: top != null ? 'done' : driveForce(car, 0, 0) > resistance(car.road, 0) ? 'slipOnly' : 'noStart',
			value: top == null ? null : roundResult(course, top.v * 3.6),
			top: top == null ? null : { gear: top.gear, by: top.by },
		};
	}
	const targets = course === 'kmh100'
		? { speeds: [DRAG_SPEED], distances: [] }
		: { speeds: [], distances: [course === 'hill' ? DRAG_HILL.distance : DRAG_DISTANCE] };
	const r = simulateRun(car, targets, rule);
	const t = course === 'kmh100' ? r.speeds[0] : r.distances[0]?.t ?? null;
	return {
		course,
		status: r.status,
		value: t == null ? null : roundResult(course, t),
		top: null,
	};
}

/** 走りの途中の記録（グラフ用の点は、刻み TRACE_EVERY ごと） */
export type DragRun = {
	state: RunState;
	status: 'running' | 'done' | 'noStart' | 'stopped' | 'timeout';
	/** 時間 [s] と速度 [km/h] */
	trace: [number, number][];
	/** 変速を始めた刻みの番号 */
	shiftSteps: number[];
};

const TRACE_EVERY = 5;
export const RUN_STEPS_MAX = Math.round(RUN_LIMIT_S / RUN_DT);
/** 最高速のコースで見せる走りは、最高速のこの割合に着くまで */
const TOP_SHOWN = 0.98;
/** 最高速のコースで、速度の伸びを見る刻みの間隔（TRACE_EVERY の倍数）と、その間の伸びがこれより小さければ走りを終える値 [km/h] */
const TOP_WINDOW = 100;
const TOP_GAIN_MIN = 0.18;

export function startRun(car: RunCar): DragRun {
	const canStart = driveForce(car, 0, 0) > resistance(car.road, 0);
	return { state: startState(), status: canStart ? 'running' : 'noStart', trace: [[0, 0]], shiftSteps: [] };
}

/** 最高速のコースで、伸びが小さくなったか（変速の前後は見ない）。記録用の点だけで決めるので、コマの分け方では変わらない */
function topFlat(car: RunCar, run: DragRun, s: RunState): boolean {
	if (s.step % TOP_WINDOW !== 0) return false;
	const lastShift = run.shiftSteps.length > 0 ? run.shiftSteps[run.shiftSteps.length - 1] : 0;
	if (s.step - TOP_WINDOW < lastShift + Math.round(car.shiftTime / RUN_DT)) return false;
	return s.v * 3.6 - run.trace[(s.step - TOP_WINDOW) / TRACE_EVERY][1] < TOP_GAIN_MIN;
}

/** steps 刻み進める（trace と shiftSteps には書き足す）。終わったら、そこで止まる */
export function continueRun(car: RunCar, course: DragCourse, run: DragRun, rule: ShiftRule, steps: number): DragRun {
	const topV = course === 'top' ? (topSpeed(car)?.v ?? Infinity) * TOP_SHOWN : Infinity;
	let s = run.state;
	let status = run.status;
	for (let k = 0; k < steps && status === 'running'; k++) {
		const next = advance(car, s, rule, RUN_DT);
		if (s.shiftLeft === 0 && (next.shiftLeft > 0 || next.gear !== s.gear)) run.shiftSteps.push(s.step);
		s = next;
		// 最高速のコースには終わりが無いので、最高速の近くに着くか、伸びが小さくなったら終える
		if (reached(course, s) || s.v >= topV || (course === 'top' && topFlat(car, run, s))) status = 'done';
		else if (s.v === 0 && s.shiftLeft === 0 && !(driveForce(car, s.gear, 0) > resistance(car.road, 0))) status = 'stopped';
		else if (s.step >= RUN_STEPS_MAX) status = 'timeout';
		if (s.step % TRACE_EVERY === 0 || status !== 'running') run.trace.push([s.step * RUN_DT, s.v * 3.6]);
	}
	return { ...run, state: s, status };
}

/** 終わりまで一度に走らせる */
export function finishRun(car: RunCar, course: DragCourse, rule: ShiftRule): DragRun {
	return continueRun(car, course, startRun(car), rule, RUN_STEPS_MAX);
}

//#endregion

//#region 図（記録には効かない）

/** MkMfmPlot に渡す値 */
export type DragPlot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; style: number; muted?: boolean }[];
	hlines: number[];
	markers: [number, number][];
};

const CURVE_POINTS = 60;

/** 走行性能線図（速度 [km/h] と力 [kN]）。段ごとの駆動力は変速する回転数まで実線、その先は点線。走行抵抗は破線、駆動輪の限界は横の線。knees は、等間隔の点のほかに描く回転数 [min⁻¹]（車の knees） */
export function forcePlot(car: RunCar, shift: number, knees: readonly number[]): DragPlot & { limited: boolean } {
	const last = car.ratios.length - 1;
	const curve = (g: number, from: number, to: number) => {
		const vs = Array.from({ length: CURVE_POINTS + 1 }, (_, k) => from + (to - from) * k / CURVE_POINTS);
		for (const n of [car.nLaunch, ...knees]) {
			const v = gearSpeed(car, g, n);
			if (n >= car.nLaunch && v > from && v < to) vs.push(v);
		}
		return vs.sort((a, b) => a - b).map((v): [number, number] => [v * 3.6, driveForce(car, g, v) / 1000]);
	};
	const series: DragPlot['series'] = [];
	for (let g = 0; g <= last; g++) {
		const lo = g === 0 ? 0 : gearSpeed(car, g, car.nLaunch);
		const hi = gearSpeed(car, g, car.nMax);
		const mid = g === last ? hi : Math.min(hi, gearSpeed(car, g, shift));
		series.push({ points: curve(g, lo, mid), style: 0 });
		if (mid < hi) series.push({ points: curve(g, mid, hi), style: 2 });
	}
	const force = Math.max(...series.flatMap(s => s.points.map(p => p[1])));
	const vEnd = gearSpeed(car, last, car.nMax);
	const road = Array.from({ length: CURVE_POINTS + 1 }, (_, k): [number, number] => {
		const v = vEnd * k / CURVE_POINTS;
		return [v * 3.6, resistance(car.road, v) / 1000];
	});
	series.push({ points: road, style: 1 });
	const limited = force >= car.maxForce / 1000 * (1 - 1e-9);
	const yTop = Math.max(force, road[0][1]) * 1.15;
	const top = topSpeed(car);
	return {
		xRange: [0, vEnd * 3.6],
		yRange: [0, yTop],
		// 右の端の目盛りは、軸の名前と重なるので出さない
		xTicks: niceTicks(0, vEnd * 3.6, 5).filter(t => t.v < 0.82 * vEnd * 3.6),
		yTicks: niceTicks(0, yTop, 4),
		series,
		hlines: limited ? [car.maxForce / 1000] : [],
		markers: top != null ? [[top.v * 3.6, resistance(car.road, top.v) / 1000]] : [],
		limited,
	};
}

/** 走りのグラフ（時間 [s] と速度 [km/h]） */
export function speedPlot(trace: readonly [number, number][]): DragPlot {
	const tEnd = Math.max(1, trace[trace.length - 1]?.[0] ?? 0);
	const vMax = Math.max(10, ...trace.map(p => p[1])) * 1.1;
	return {
		xRange: [0, tEnd],
		yRange: [0, vMax],
		xTicks: niceTicks(0, tEnd, 6).filter(t => t.v < 0.9 * tEnd),
		yTicks: niceTicks(0, vMax, 4),
		series: [{ points: [...trace], style: 0 }],
		hlines: [],
		markers: [],
	};
}

//#endregion

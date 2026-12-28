/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 自分の翼で飛ぶグライダー（/mech-glider の「自分の翼」。Mech-Misskey で追加）の、機体と飛び方の計算
// 単位は m・kg・s・N・rad（設計の値の角度だけ °）。x は丘の端から前へ、y は地面から上へ、縦の傾き θ は頭上げが正。
//
// - 翼型: 渦パネル法（panel.ts）の揚力傾斜・揚力 0 の迎角・モーメント。失速の角度と翼型の抗力は panel.ts の目安の式
// - 翼: 揚力線理論（aerospace.ts の solveWing）の揚力傾斜とスパン効率
// - 尾翼: 主翼の吹き下ろし ε = 2 CL / (π AR)（楕円の揚力分布）、縦の回転で変わる迎角。中立点は dCm/dα = 0 の重心の位置
//   出典: J. P. How, "Aircraft Static Stability (longitudinal)", 16.333 Aircraft Stability and Control, Lecture 2, MIT OpenCourseWare, 2004.
//   D. A. Caughey, "Introduction to Aircraft Stability and Control", Course Notes for M&AE 5070, Cornell University, 2011（式 2.35、3.18）
// - 失速の先は、平板の目安（法線力の係数 2 sin α、圧力の中心は迎角 0° で翼弦の 1/4、90° で 1/2、180° で 3/4 と直線でつなぐ）
// - 材料と重さの値は、どれもこの遊びのための目安の値

import type { WingResult } from '@/utility/aerospace.js';
import type { Point } from '@/utility/naca4.js';
import type { FourPoints, SectionMeasure, SectionProblem } from '@/utility/wing-shape.js';
import { solveWing } from '@/utility/aerospace.js';
import { GLIDER, groundHeight } from '@/utility/glider.js';
import { attachedDrag, stallAngle, surfaceAt, trySolveNodes } from '@/utility/panel.js';
import {
	DEFAULT_LOWER, DEFAULT_UPPER, LOWER_RANGE, UPPER_RANGE, measureSection, sectionFromPoints, sectionNodes, sectionProblem,
} from '@/utility/wing-shape.js';

const DEG = Math.PI / 180;
const { g } = GLIDER;

//#region 設計の値

/** 設計のうち、数が 1 つの値 */
export type WingParams = {
	/** 翼幅 [m] */
	span: number;
	/** 翼の付け根の長さ（翼弦）[m] */
	root: number;
	/** テーパー比（翼端の長さ ÷ 付け根の長さ） */
	taper: number;
	/** 重心の位置 [平均空力翼弦の %]（前縁から） */
	cg: number;
	/** 水平尾翼の面積 [主翼の面積の %] */
	tailArea: number;
	/** 主翼の 1/4 翼弦から、尾翼の 1/4 翼弦までの距離 [m] */
	tailArm: number;
	/** 尾翼の角度 [°]（主翼の翼弦に対して。前縁が上がる向きが正） */
	tailAngle: number;
	/** 投げる速さ [m/s] と、上向きの角度 [°] */
	speed: number;
	angle: number;
};

export type WingDesign = WingParams & {
	/** 翼型の上面と下面の点の高さ（翼弦に対する比。x は wing-shape.ts の HANDLE_X） */
	upper: FourPoints;
	lower: FourPoints;
};

export type WingParamKey = keyof WingParams;
export type ParamRange = { min: number; max: number; step: number };

export const WING_PARAMS: Record<WingParamKey, ParamRange> = {
	span: { min: 0.4, max: 3, step: 0.05 },
	root: { min: 0.08, max: 0.4, step: 0.01 },
	taper: { min: 0.2, max: 1, step: 0.05 },
	cg: { min: -20, max: 100, step: 1 },
	tailArea: { min: 5, max: 50, step: 1 },
	tailArm: { min: 0.2, max: 2, step: 0.05 },
	tailAngle: { min: -10, max: 5, step: 0.1 },
	speed: { min: 3, max: 20, step: 0.5 },
	angle: { min: -20, max: 45, step: 1 },
};
export const WING_PARAM_KEYS = Object.keys(WING_PARAMS) as WingParamKey[];

/** 初めの設計（NACA 2412 に近い翼型。手を加えずに 80 m 以上飛ぶ） */
export const DEFAULT_WING: WingDesign = {
	upper: DEFAULT_UPPER,
	lower: DEFAULT_LOWER,
	span: 1.5,
	root: 0.2,
	taper: 0.6,
	cg: 35,
	tailArea: 20,
	tailArm: 0.45,
	tailAngle: -1.5,
	speed: 8,
	angle: 0,
};

/** 範囲に収め、刻みの倍数にそろえる（リンクで往復しても同じ値になるように） */
export function snap(v: number, r: ParamRange): number {
	if (!Number.isFinite(v)) return r.min;
	const n = Math.round((Math.min(r.max, Math.max(r.min, v)) - r.min) / r.step);
	return Number((r.min + n * r.step).toFixed(4));
}

export function snapDesign(d: WingDesign): WingDesign {
	const four = (p: FourPoints, r: ParamRange) => p.map(v => snap(v, r)) as unknown as FourPoints;
	return {
		upper: four(d.upper, UPPER_RANGE),
		lower: four(d.lower, LOWER_RANGE),
		span: snap(d.span, WING_PARAMS.span),
		root: snap(d.root, WING_PARAMS.root),
		taper: snap(d.taper, WING_PARAMS.taper),
		cg: snap(d.cg, WING_PARAMS.cg),
		tailArea: snap(d.tailArea, WING_PARAMS.tailArea),
		tailArm: snap(d.tailArm, WING_PARAMS.tailArm),
		tailAngle: snap(d.tailAngle, WING_PARAMS.tailAngle),
		speed: snap(d.speed, WING_PARAMS.speed),
		angle: snap(d.angle, WING_PARAMS.angle),
	};
}

//#endregion

/** 飛ばすときの決まった値 */
export const WING_FLIGHT = {
	/** 空気の密度 [kg/m³]（15 ℃、1 気圧） */
	rho: 1.225,
	/** 計算の刻み [s] と、時間の上限 [s] */
	dt: 0.005,
	maxTime: 180,
	/** 軌跡を残す間隔（刻みの数） */
	sampleSteps: 8,
	/** 「ねらった所へ」の旗の位置 [m] */
	target: 60,
	/** 向かい風の速さ [m/s] */
	headwind: 3,
	/** アスペクト比の範囲（揚力線理論の式に渡せる範囲の中で、板に近い翼を除く） */
	aspect: { min: 2, max: 40 },
	/** solveWing に渡せる、2 次元の揚力傾斜 [/rad] と揚力 0 の迎角 [°] の範囲 */
	slope: { min: 1, max: 8 },
	zeroLift: { min: -10, max: 10 },
	/** 失速してから平板の目安に移り終わるまでの、有効迎角の幅 [rad] */
	stallBlend: 6 * DEG,
} as const;

/** 材料と部品（どれも、この遊びのための目安の値） */
export const WING_MATERIAL = {
	/** 発泡材の密度 [kg/m³] */
	foam: 25,
	/** 表面の被覆 [kg/m²] */
	skin: 0.05,
	/** 桁: 幅と厚みが一定の木の帯を、翼の上面と下面に 1 本ずつ。密度 [kg/m³]、許容の曲げ応力 [Pa] */
	sparWidth: 0.005,
	sparThickness: 0.003,
	sparDensity: 450,
	sparAllowable: 40e6,
	/** 桁を確かめる荷重倍数の下限（投げたときに出せるいちばん大きな揚力のほうが大きければ、そちらを使う） */
	designLoad: 3,
	/** 胴体: 機首の部品 [kg]、棒の重さ [kg/m]、機首の長さ [m] = noseBase + noseChord × 平均空力翼弦 */
	pod: 0.04,
	boom: 0.04,
	noseBase: 0.12,
	noseChord: 0.6,
	/** 尾翼の板 [kg/m²] と、水平尾翼に対する垂直尾翼の面積 */
	tail: 0.25,
	fin: 0.35,
	/** 胴体の抗力面積 [m²] = 決まった分 + 棒の長さに比例する分 [m²/m] */
	bodyDrag: 0.002,
	boomDrag: 0.002,
	/** 尾翼のアスペクト比、抗力係数、失速の迎角 */
	tailAspect: 4,
	tailCd0: 0.01,
	tailStall: 11 * DEG,
} as const;

/** 飛ばせない理由。unsolved: 計算が解けない、slope・zeroLift: 揚力の傾き・揚力 0 の迎角が範囲の外、aspect: アスペクト比が範囲の外、overlap: 尾翼が主翼に重なる */
export type WingProblem = SectionProblem | 'unsolved' | 'slope' | 'zeroLift' | 'aspect' | 'overlap';

export type WingBuild = {
	design: WingDesign;
	nodes: Point[];
	section: SectionMeasure;
	/** 平面形: 面積 [m²]、アスペクト比、平均空力翼弦 [m] */
	area: number;
	aspect: number;
	mac: number;
	/** 空力の値（主翼）: 2 次元の揚力傾斜、揚力 0 の迎角 [rad]、空力中心の位置（翼弦に対する比）、そのまわりのモーメント係数、失速の迎角（揚力 0 から、有効迎角で）[rad] */
	slope2d: number;
	alpha0: number;
	aeroCenter: number;
	cm0: number;
	stall: number;
	/** 3 次元の翼（揚力線理論）の揚力傾斜とスパン効率 */
	slope: number;
	efficiency: number;
	clMax: number;
	/** 尾翼: 面積 [m²]、揚力傾斜 */
	tailArea: number;
	tailSlope: number;
	/** 重心から主翼の空力中心・尾翼の空力中心までの、後ろ向きの距離 [m] */
	wingArm: number;
	tailArm: number;
	/** 胴体の抗力面積 [m²] */
	bodyDrag: number;
	/** 重さ [kg] の内訳と合計、慣性モーメント [kg m²] */
	parts: { foam: number; skin: number; spar: number; body: number; tail: number; ballast: number };
	mass: number;
	inertia: number;
	/** 翼面荷重 [N/m²] */
	loading: number;
	/** 桁: 曲げモーメント [N m]、応力 [Pa]、許容応力に対する比（1 を超えたら折れる） */
	sparMoment: number;
	sparStress: number;
	sparRatio: number;
	/** 中立点の位置と静安定の余裕（平均空力翼弦に対する比。余裕は、中立点が重心より後ろなら正） */
	neutralPoint: number;
	staticMargin: number;
};

/** 平均空力翼弦（台形翼）。付け根の長さとテーパー比から */
export function meanAeroChord(root: number, taper: number): number {
	return 2 / 3 * root * (1 + taper + taper * taper) / (1 + taper);
}

//#region 桁の強さ

/** 上下 2 枚の帯の桁の断面係数 [m³]。h は桁の高さ（帯の外側どうし）で、帯 2 枚の厚みより低ければ、中の詰まった長方形とする */
export function sparModulus(h: number): number {
	const { sparWidth: b, sparThickness: t } = WING_MATERIAL;
	const inner = Math.max(0, h - 2 * t);
	return b * (h ** 3 - inner ** 3) / 6 / h;
}

/** 楕円の揚力分布の翼の、付け根の曲げモーメント [N m]。半分の翼の揚力 L/2 が、翼幅の半分の 4/(3π) の所にかかる */
export function rootMoment(lift: number, span: number): number {
	return lift * span / (3 * Math.PI);
}

//#endregion

/** 設計から機体を作る。飛ばせない形なら、その理由 */
export function buildWing(d: WingDesign): WingBuild | WingProblem {
	const shape = sectionFromPoints(d.upper, d.lower);
	const section = measureSection(shape);
	const bad = sectionProblem(shape, section);
	if (bad != null) return bad;
	// 平面形（1/4 翼弦の線がまっすぐな台形翼）
	const area = d.span * d.root * (1 + d.taper) / 2;
	const aspect = d.span * d.span / area;
	const { slope: sr, zeroLift: zr, aspect: ar } = WING_FLIGHT;
	if (!(aspect >= ar.min && aspect <= ar.max)) return 'aspect';
	const M = WING_MATERIAL;
	const tailArea = area * d.tailArea / 100;
	const tailChord = Math.sqrt(tailArea / M.tailAspect);
	if (d.tailArm - tailChord / 4 < 0.75 * d.root) return 'overlap';

	const nodes = sectionNodes(shape);
	const sol = trySolveNodes(nodes);
	if (sol == null) return 'unsolved';

	// 2 次元の値。揚力 0 の迎角と、そこから 5° の 2 点で傾きを出す
	const alpha0 = sol.alphaZeroLift;
	const zero = surfaceAt(sol, alpha0);
	const lifted = surfaceAt(sol, alpha0 + 5 * DEG);
	const slope2d = (lifted.cl - zero.cl) / (5 * DEG);
	if (!(slope2d >= sr.min && slope2d <= sr.max)) return 'slope';
	if (!(alpha0 / DEG >= zr.min && alpha0 / DEG <= zr.max)) return 'zeroLift';
	const aeroCenter = 0.25 - (lifted.cm - zero.cm) / (lifted.cl - zero.cl);

	const mac = meanAeroChord(d.root, d.taper);
	const wing: WingResult | null = solveWing({ AR: aspect, taper: d.taper, aoa: 5, a0: slope2d, alpha0: alpha0 / DEG, terms: 12 });
	if (wing == null) return 'unsolved';
	const thickness = { t: section.thickness, m: Math.abs(section.camber) };
	const stall = stallAngle(thickness);

	// 部品の重さと位置（主翼の 1/4 翼弦から後ろ向き [m]）
	const chordSquared = d.span * d.root * d.root * (1 + d.taper + d.taper * d.taper) / 3; // ∫ c² dy
	const nose = M.noseBase + M.noseChord * mac;
	const foam = M.foam * section.area * chordSquared;
	const skin = M.skin * section.perimeter * area;
	const spar = 2 * M.sparWidth * M.sparThickness * M.sparDensity * d.span;
	const boom = M.boom * (nose + d.tailArm);
	const tail = M.tail * tailArea * (1 + M.fin);
	const xcg = (d.cg / 100 - 0.25) * mac;
	const items: { m: number; x: number; own?: number }[] = [
		{ m: foam, x: 0.17 * mac, own: mac * mac / 16 }, // 断面の図心は翼弦の約 42%
		{ m: skin, x: 0.25 * mac, own: mac * mac / 12 },
		{ m: spar, x: 0 },
		{ m: M.pod, x: -nose + 0.06 },
		{ m: boom, x: (d.tailArm - nose) / 2, own: (nose + d.tailArm) ** 2 / 12 },
		{ m: tail, x: d.tailArm },
	];
	// 決めた重心になるように、機首（足りなければ尾の端）におもりを載せる
	const excess = items.reduce((s, p) => s + p.m * (p.x - xcg), 0);
	const ballastAt = excess >= 0 ? -nose : d.tailArm + 0.75 * tailChord + 0.05;
	const ballast = Math.abs(excess / (ballastAt - xcg));
	items.push({ m: ballast, x: ballastAt });
	const mass = items.reduce((s, p) => s + p.m, 0);
	const inertia = items.reduce((s, p) => s + p.m * ((p.x - xcg) ** 2 + (p.own ?? 0)), 0);

	// 静安定。主翼の空力中心から後ろに測り、主翼と尾翼の揚力の傾きの重心が中立点になる
	const tailSlope = 2 * Math.PI * M.tailAspect / (M.tailAspect + 2);
	const downwash = 2 * wing.a / (Math.PI * aspect);
	const k = tailSlope / wing.a * d.tailArea / 100 * (1 - downwash);
	const wingX = (aeroCenter - 0.25) * mac;
	const neutralPoint = aeroCenter + (d.tailArm - wingX) / mac * k / (1 + k);

	const build: WingBuild = {
		design: d, nodes, section, area, aspect, mac,
		slope2d, alpha0, aeroCenter, cm0: zero.cm, stall,
		slope: wing.a, efficiency: wing.e, clMax: 0,
		tailArea, tailSlope,
		wingArm: wingX - xcg, tailArm: d.tailArm - xcg,
		bodyDrag: M.bodyDrag + M.boomDrag * (nose + d.tailArm),
		parts: { foam, skin, spar, body: M.pod + boom, tail, ballast },
		mass, inertia, loading: mass * g / area,
		sparMoment: 0, sparStress: 0, sparRatio: 0,
		neutralPoint, staticMargin: neutralPoint - d.cg / 100,
	};
	for (let a = 0; a <= 45; a += 0.25) build.clMax = Math.max(build.clMax, wingCoefficients(build, a * DEG).cl);

	// 桁: 投げた速さで出せるいちばん大きな揚力と、設計の荷重倍数のうち、大きいほうで見る
	const launchLift = WING_FLIGHT.rho / 2 * d.speed ** 2 * area * build.clMax;
	build.sparMoment = rootMoment(Math.max(launchLift, M.designLoad * mass * g), d.span);
	build.sparStress = build.sparMoment / sparModulus(section.thickness * d.root);
	build.sparRatio = build.sparStress / M.sparAllowable;
	return build;
}

//#region 空気の力

function smooth(x: number): number {
	const t = Math.min(1, Math.max(0, x));
	return t * t * (3 - 2 * t);
}

/** 平板の目安の、圧力の中心（翼弦に対する比） */
function platePressureCenter(alpha: number): number {
	return 0.25 + Math.abs(alpha) / (2 * Math.PI);
}

export type WingCoefficients = { cl: number; cd: number; cm: number; stall: number };

/** 主翼の係数（alpha は翼弦の迎角 [rad]、−π〜π）。cm は空力中心のまわり。stall は 0（付いた流れ）〜 1（平板の目安） */
export function wingCoefficients(b: WingBuild, alpha: number): WingCoefficients {
	const lin = b.slope * (alpha - b.alpha0);
	// 誘導の分を引いた有効迎角（揚力 0 から）。2 次元の断面が同じ揚力を出す迎角
	const effective = Math.abs(lin / b.slope2d);
	const s = smooth((effective - b.stall) / WING_FLIGHT.stallBlend);
	if (s === 0) {
		return {
			cl: lin,
			cd: attachedDrag({ t: b.section.thickness, m: b.section.camber }, lin) + lin * lin / (Math.PI * b.efficiency * b.aspect),
			cm: b.cm0,
			stall: 0,
		};
	}
	const sin = Math.sin(alpha);
	const plateCl = 2 * sin * Math.cos(alpha);
	const plateCd = attachedDrag({ t: b.section.thickness, m: b.section.camber }, 0) + 2 * sin * sin;
	const plateCm = -2 * sin * (platePressureCenter(alpha) - b.aeroCenter);
	if (s === 1) return { cl: plateCl, cd: plateCd, cm: plateCm, stall: 1 };
	const cd = attachedDrag({ t: b.section.thickness, m: b.section.camber }, lin) + lin * lin / (Math.PI * b.efficiency * b.aspect);
	return { cl: lin + s * (plateCl - lin), cd: cd + s * (plateCd - cd), cm: b.cm0 + s * (plateCm - b.cm0), stall: s };
}

/** 尾翼の揚力係数と抗力係数（尾翼の面積あたり。薄い対称の翼） */
export function tailCoefficients(b: WingBuild, alpha: number): { cl: number; cd: number } {
	const { tailAspect, tailCd0, tailStall } = WING_MATERIAL;
	const lin = b.tailSlope * alpha;
	const s = smooth((Math.abs(alpha) - tailStall) / WING_FLIGHT.stallBlend);
	const sin = Math.sin(alpha);
	const plateCl = 2 * sin * Math.cos(alpha);
	const plateCd = tailCd0 + 2 * sin * sin;
	if (s === 1) return { cl: plateCl, cd: plateCd };
	const cd = tailCd0 + lin * lin / (Math.PI * 0.9 * tailAspect);
	return { cl: lin + s * (plateCl - lin), cd: cd + s * (plateCd - cd) };
}

/** −π〜π に直す */
function wrap(a: number): number {
	return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

/** x, y, vx, vy, θ, ω */
export type WingState = [number, number, number, number, number, number];

/**
 * 運動方程式。主翼と尾翼は、それぞれの空力中心の速度（重心の速度 + 回転の分）で力を出す。
 * 揚力はその速度に垂直なので、止まった空気の中では仕事をしない。
 * wind は向かい風の速さ（空気が −x の向きに動く速さ）
 */
export function wingDerivative(b: WingBuild, s: WingState, wind: number): WingState {
	const [, , vx, vy, theta, omega] = s;
	const c = Math.cos(theta);
	const sn = Math.sin(theta);
	const ax = vx + wind;
	const q0 = WING_FLIGHT.rho / 2;

	// 主翼
	const wx = ax + omega * b.wingArm * sn;
	const wy = vy - omega * b.wingArm * c;
	const vw = Math.sqrt(wx * wx + wy * wy);
	const alpha = wrap(theta - Math.atan2(wy, wx));
	const w = wingCoefficients(b, alpha);
	const qw = q0 * vw * b.area; // 力の向きの単位ベクトルに速さを 1 つ残してある
	const fwx = qw * (-w.cl * wy - w.cd * wx);
	const fwy = qw * (w.cl * wx - w.cd * wy);

	// 尾翼。吹き下ろしの分だけ迎角が減り、頭が上がる回転のあいだは迎角が増える
	const tx = ax + omega * b.tailArm * sn;
	const ty = vy - omega * b.tailArm * c;
	const vt = Math.sqrt(tx * tx + ty * ty);
	const downwash = 2 * w.cl / (Math.PI * b.aspect);
	const t = tailCoefficients(b, wrap(theta + b.design.tailAngle * DEG - downwash - Math.atan2(ty, tx)));
	const qt = q0 * vt * b.tailArea;
	const ftx = qt * (-t.cl * ty - t.cd * tx);
	const fty = qt * (t.cl * tx - t.cd * ty);

	// 胴体
	const vb = q0 * Math.sqrt(ax * ax + vy * vy) * b.bodyDrag;

	// 重心のまわりのモーメント（機体の軸に垂直な成分 × 腕。後ろにある力は、上向きなら頭下げ）
	const normalWing = fwy * c - fwx * sn;
	const normalTail = fty * c - ftx * sn;
	const moment = -normalWing * b.wingArm - normalTail * b.tailArm + qw * vw * b.mac * w.cm;
	return [
		vx, vy,
		(fwx + ftx - vb * ax) / b.mass,
		(fwy + fty - vb * vy) / b.mass - g,
		omega,
		moment / b.inertia,
	];
}

function offset(s: WingState, k: WingState, h: number): WingState {
	return [s[0] + k[0] * h, s[1] + k[1] * h, s[2] + k[2] * h, s[3] + k[3] * h, s[4] + k[4] * h, s[5] + k[5] * h];
}

/** 4 次のルンゲ・クッタ法で 1 刻み進める */
export function stepWing(b: WingBuild, s: WingState, wind: number, dt: number = WING_FLIGHT.dt): WingState {
	const k1 = wingDerivative(b, s, wind);
	const k2 = wingDerivative(b, offset(s, k1, dt / 2), wind);
	const k3 = wingDerivative(b, offset(s, k2, dt / 2), wind);
	const k4 = wingDerivative(b, offset(s, k3, dt), wind);
	const f = (i: number) => s[i] + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
	return [f(0), f(1), f(2), f(3), f(4), f(5)];
}

//#endregion

//#region 定常の滑空

export type WingTrim = {
	/** 釣り合う迎角 [rad]（主翼の翼弦） */
	alpha: number;
	/** 滑空比（高さ 1 m あたりに進む距離。全体の揚力 ÷ 全体の抗力） */
	ratio: number;
	/** 滑空の速さ [m/s] と、降りる速さ [m/s] */
	speed: number;
	sink: number;
};

/** 回らずに飛ぶときの、機体全体の係数（主翼の面積と平均空力翼弦で割った値。cm は重心のまわり） */
export function totalCoefficients(b: WingBuild, alpha: number): { cl: number; cd: number; cm: number } {
	// 速さ 1、進む向きが水平の状態で力を出し、重さを除いて割る
	const q = WING_FLIGHT.rho / 2 * b.area;
	const k = wingDerivative(b, [0, 0, 1, 0, alpha, 0], 0);
	return { cl: (k[3] + g) * b.mass / q, cd: -k[2] * b.mass / q, cm: k[5] * b.inertia / (q * b.mac) };
}

/** 縦の釣り合い（重心まわりのモーメント 0、傾きが負、揚力が上向き、失速の手前）の迎角を探す。無ければ null */
export function trimWing(b: WingBuild): WingTrim | null {
	const from = b.alpha0;
	const to = b.alpha0 + b.stall * b.slope2d / b.slope;
	const N = 40;
	let prev = totalCoefficients(b, from).cm;
	for (let i = 1; i <= N; i++) {
		const a = from + (to - from) * i / N;
		const cm = totalCoefficients(b, a).cm;
		if (prev > 0 && cm <= 0) {
			let lo = from + (to - from) * (i - 1) / N;
			let hi = a;
			for (let j = 0; j < 40; j++) {
				const mid = (lo + hi) / 2;
				if (totalCoefficients(b, mid).cm > 0) lo = mid;
				else hi = mid;
			}
			const alpha = (lo + hi) / 2;
			const { cl, cd } = totalCoefficients(b, alpha);
			if (!(cl > 0)) return null;
			const speed = Math.sqrt(2 * b.mass * g / (WING_FLIGHT.rho * b.area * Math.hypot(cl, cd)));
			return { alpha, ratio: cl / cd, speed, sink: speed * cd / Math.hypot(cl, cd) };
		}
		prev = cm;
	}
	return null;
}

//#endregion

//#region 飛ばす

export type WingSample = { t: number; x: number; y: number; vx: number; vy: number; pitch: number };

/** 計算の途中（advanceWing で少しずつ進める） */
export type WingRun = {
	build: WingBuild;
	wind: number;
	state: WingState;
	step: number;
	samples: WingSample[];
	maxHeight: number;
	/** 縦の傾きの、投げたときからの最大と最小 [rad]（宙返りの数） */
	pitchMax: number;
	pitchMin: number;
	/** 失速の先に入った時間 [s] */
	stalledTime: number;
	done: boolean;
	timedOut: boolean;
	time: number;
};

export type WingFlight = {
	samples: WingSample[];
	/** 着地した点の x [m]（丘の上に落ちたら 0） */
	distance: number;
	/** 着地までの時間 [s] */
	time: number;
	timedOut: boolean;
	maxHeight: number;
	/** 宙返り（前後どちらでも 1 回転）の数 */
	loops: number;
	/** 飛んでいる時間の 1 割より長く失速していた */
	stalled: boolean;
};

function sampleOf(t: number, s: WingState): WingSample {
	return { t, x: s[0], y: s[1], vx: s[2], vy: s[3], pitch: s[4] };
}

/** 丘の端から投げる。主翼の翼弦は、投げる向きにそろえる */
export function startWing(b: WingBuild, wind = 0): WingRun {
	const a = b.design.angle * DEG;
	const state: WingState = [0, GLIDER.hillHeight, b.design.speed * Math.cos(a), b.design.speed * Math.sin(a), a, 0];
	return {
		build: b, wind, state, step: 0, samples: [sampleOf(0, state)], maxHeight: state[1],
		pitchMax: 0, pitchMin: 0, stalledTime: 0, done: false, timedOut: false, time: 0,
	};
}

/** 最大 maxSteps 刻み進める。着地するか、時間の上限になったら true */
export function advanceWing(run: WingRun, maxSteps: number): boolean {
	const { build: b, wind } = run;
	const { dt, maxTime, sampleSteps } = WING_FLIGHT;
	const theta0 = b.design.angle * DEG;
	const limit = Math.round(maxTime / dt);
	for (let i = 0; i < maxSteps && !run.done; i++) {
		const s = run.state;
		const next = stepWing(b, s, wind);
		const ground = groundHeight(next[0]);
		const landed = next[1] <= ground;
		if (landed || !next.every(Number.isFinite)) {
			// 地面を横切った所を、高さについて線形に補間する
			const before = s[1] - groundHeight(s[0]);
			const after = next[1] - ground;
			const f = landed && before - after > 0 ? Math.min(1, Math.max(0, before / (before - after))) : 0;
			run.state = s.map((v, j) => v + (next[j] - v) * f) as WingState;
			run.state[1] = groundHeight(run.state[0]);
			run.time = (run.step + f) * dt;
			run.samples.push(sampleOf(run.time, run.state));
			run.done = true;
			break;
		}
		run.state = next;
		run.step++;
		run.time = run.step * dt;
		if (next[1] > run.maxHeight) run.maxHeight = next[1];
		const turn = next[4] - theta0;
		if (turn > run.pitchMax) run.pitchMax = turn;
		if (turn < run.pitchMin) run.pitchMin = turn;
		if (run.step % sampleSteps === 0) {
			run.samples.push(sampleOf(run.time, next));
			const alpha = wrap(next[4] - Math.atan2(next[3], next[2] + wind));
			if (Math.abs(b.slope * (alpha - b.alpha0) / b.slope2d) > b.stall) run.stalledTime += sampleSteps * dt;
		}
		if (run.step >= limit) {
			run.samples.push(sampleOf(run.time, next));
			run.done = true;
			run.timedOut = true;
		}
	}
	return run.done;
}

export function finishWing(run: WingRun): WingFlight {
	return {
		samples: run.samples,
		distance: Math.max(0, run.state[0]),
		time: run.time,
		timedOut: run.timedOut,
		maxHeight: run.maxHeight,
		loops: Math.floor(Math.max(run.pitchMax, -run.pitchMin) / (2 * Math.PI)),
		stalled: run.stalledTime > 0.1 * run.time,
	};
}

/** 着地まで一度に計算する */
export function flyWing(b: WingBuild, wind = 0): WingFlight {
	const run = startWing(b, wind);
	advanceWing(run, Infinity);
	return finishWing(run);
}

/** 時刻 t の位置と傾き（samples を線形に補間する） */
export function wingSampleAt(samples: WingSample[], t: number): WingSample {
	const last = samples[samples.length - 1];
	if (t <= samples[0].t) return samples[0];
	if (t >= last.t) return last;
	let lo = 0;
	let hi = samples.length - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (samples[mid].t <= t) lo = mid;
		else hi = mid;
	}
	const a = samples[lo];
	const b = samples[hi];
	const f = (t - a.t) / (b.t - a.t || 1);
	const mix = (p: number, q: number) => p + (q - p) * f;
	return { t, x: mix(a.x, b.x), y: mix(a.y, b.y), vx: mix(a.vx, b.vx), vy: mix(a.vy, b.vy), pitch: mix(a.pitch, b.pitch) };
}

//#endregion

//#region 遊び方

/** far: 遠くへ、long: 長く、aim: ねらった所へ */
export const WING_MODES = ['far', 'long', 'aim'] as const;
export type WingMode = typeof WING_MODES[number];

/** 遊び方ごとの点（遠くへ: 距離 [m]、長く: 時間 [s]、ねらった所へ: 旗とのずれ [m]） */
export function wingScore(mode: WingMode, f: WingFlight): number {
	if (mode === 'far') return f.distance;
	if (mode === 'long') return f.time;
	return Math.abs(f.distance - WING_FLIGHT.target);
}

/** a が b より良い点か（「ねらった所へ」だけ、小さいほど良い） */
export function betterScore(mode: WingMode, a: number, b: number): boolean {
	return mode === 'aim' ? a < b : a > b;
}

//#endregion

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 着陸のパズル（/mech-lander?puzzle=…。Mech-Misskey で追加）の課題と判定。
// 実時間の操作ではなく、噴射の計画（最大 3 区間）を入れて、決まった結果を見る。
// 区間ごとに「始める高さ（着地点からの高さ）・スロットル・姿勢の角度」を決める。区間は高さの順に始まり、次の区間が始まるまで続く。
// 降りるための計画なので、上へ動き出したら（vy > 0）エンジンはそこで止まり、あとは落ちるだけになる（ホバリングや上昇はしない）。
// 計算は lander-game.ts の step を、刻み LANDER_GAME.dt で最後まで流す（区間の始まりの高さをまたぐ刻みは、そこで分ける）。

import {
	LANDER, LANDER_BODIES, LANDER_GAME, initialState, landerMass, makeTerrain, step,
} from '@/utility/lander-game.js';
import type { LanderBody, LanderPad, LanderReason, LanderState, LanderStatus, Terrain } from '@/utility/lander-game.js';

/** 噴射の計画の 1 区間 */
export type LanderPlanSegment = {
	/** 始める高さ（着地点からの高さ）[m]。始めの高さ以上なら最初から */
	height: number;
	/** スロットル [%]（0〜100） */
	throttle: number;
	/** 姿勢の角度 [°]。0 が真上向き、正が右（推力が +x へ傾く）。この角度へ一定の角速度で回す */
	angle: number;
};

export type LanderPuzzle = {
	/** 翻訳の _mech._landerPuzzle の題と説明の鍵 */
	key: string;
	body: LanderBody;
	/** 地形の seed と、降りる着地点の番号 */
	seed: number;
	pad: number;
	/** 始めの状態: 着地点の真ん中からの横のずれ [m]・着地点からの高さ [m]・速度 [m/s]（vy は上向きが正） */
	start: { offset: number; height: number; vx: number; vy: number };
	/** 燃料 [kg] */
	fuel: number;
	/** 区間の数（入力の欄の数） */
	segments: number;
	/** スロットルの上限 [%]（エンジンが弱っている課題）。無ければ 100 */
	maxThrottle?: number;
	/** 解き方の一例（目安の燃料はこの計画の燃料の LANDER_PUZZLE_PAR 倍。試験で着地することを確かめる） */
	plan: LanderPlanSegment[];
};

/** 入力の範囲 */
export const LANDER_PUZZLE_INPUT = {
	maxSegments: 3,
	/** 始める高さ [m] */
	height: { min: 0, max: 5000 },
	/** スロットル [%] */
	throttle: { min: 0, max: 100 },
	/** 姿勢の角度 [°] */
	angle: { min: -90, max: 90 },
} as const;

/** 目安の燃料 = 解き方の一例の燃料 × この倍率（切り上げ） */
export const LANDER_PUZZLE_PAR = 1.05;
/** 1 回の計算の長さの上限（ゲームの中の時間）[s] と、軌跡の点の数の上限 */
export const LANDER_PUZZLE_MAX_TIME = 900;
export const LANDER_PUZZLE_MAX_PATH = 300;

export const LANDER_PUZZLES: LanderPuzzle[] = [
	// 真下へ落ちるだけ。いつ全開にするか
	{ key: 'drop', body: 'moon', seed: 11, pad: 0, start: { offset: 0, height: 1000, vx: 0, vy: -20 }, fuel: 300, segments: 1,
		plan: [{ height: 173, throttle: 99, angle: 0 }] },
	// エンジンが弱っている（上限 40%）。早めに吹き始める
	{ key: 'weak', body: 'moon', seed: 12, pad: 0, start: { offset: 0, height: 1200, vx: 0, vy: -30 }, fuel: 300, segments: 2, maxThrottle: 40,
		plan: [{ height: 557, throttle: 29, angle: -14 }, { height: 553, throttle: 40, angle: 0 }] },
	// 火星。重力が月の 2.3 倍で、推力重量比が小さい
	{ key: 'mars', body: 'mars', seed: 14, pad: 0, start: { offset: 0, height: 1200, vx: 0, vy: -30 }, fuel: 400, segments: 1,
		plan: [{ height: 486, throttle: 100, angle: 0 }] },
	// 速く落ちてくる。燃料が少ない
	{ key: 'fast', body: 'moon', seed: 14, pad: 0, start: { offset: 0, height: 2500, vx: 0, vy: -80 }, fuel: 65, segments: 2,
		plan: [{ height: 629, throttle: 50, angle: -8 }, { height: 504, throttle: 100, angle: 0 }] },
	// 水平速度を消してから降りる
	{ key: 'side', body: 'moon', seed: 15, pad: 0, start: { offset: -500, height: 1200, vx: 25, vy: -10 }, fuel: 300, segments: 2,
		plan: [{ height: 1142, throttle: 8, angle: -62 }, { height: 299, throttle: 54, angle: -1 }] },
	// 火星で水平速度を消す
	{ key: 'sideMars', body: 'mars', seed: 17, pad: 0, start: { offset: 450, height: 1500, vx: -30, vy: -10 }, fuel: 400, segments: 2,
		plan: [{ height: 1507, throttle: 11, angle: 60 }, { height: 524, throttle: 100, angle: 0 }] },
	// 火星で燃料がぎりぎり
	{ key: 'lowFuel', body: 'mars', seed: 17, pad: 0, start: { offset: 0, height: 1000, vx: 0, vy: -40 }, fuel: 55, segments: 1,
		plan: [{ height: 444, throttle: 79, angle: 0 }] },
	// 着地点まで横に動く
	{ key: 'move', body: 'moon', seed: 25, pad: 0, start: { offset: -300, height: 1500, vx: 0, vy: -5 }, fuel: 300, segments: 3,
		plan: [{ height: 1179, throttle: 13, angle: 38 }, { height: 404, throttle: 24, angle: -63 }, { height: 180, throttle: 66, angle: -3 }] },
	// 火星で着地点まで横に動く
	{ key: 'moveMars', body: 'mars', seed: 20, pad: 0, start: { offset: 350, height: 1800, vx: 0, vy: -10 }, fuel: 400, segments: 3,
		plan: [{ height: 1543, throttle: 65, angle: -39 }, { height: 1339, throttle: 3, angle: 59 }, { height: 632, throttle: 89, angle: 3 }] },
	// 着地点から遠ざかりながら速く落ちてくる。燃料が少ない
	{ key: 'final', body: 'moon', seed: 31, pad: 0, start: { offset: 400, height: 2000, vx: 15, vy: -30 }, fuel: 80, segments: 3,
		plan: [{ height: 1882, throttle: 16, angle: -43 }, { height: 764, throttle: 10, angle: 60 }, { height: 139, throttle: 100, angle: 0 }] },
];

/** 課題の鍵の一覧（翻訳の _mech._landerPuzzle.<鍵>.title / .desc に使う） */
export const LANDER_PUZZLE_KEYS = LANDER_PUZZLES.map(p => p.key);

export type LanderPuzzleWorld = {
	terrain: Terrain;
	pad: LanderPad;
	/** 着地点の真ん中の x [m] */
	padCenter: number;
	state: LanderState;
};

/** 課題の地形と始めの状態 */
export function puzzleWorld(p: LanderPuzzle): LanderPuzzleWorld {
	const terrain = makeTerrain(p.seed, p.body);
	const pad = terrain.pads[Math.min(p.pad, terrain.pads.length - 1)];
	const padCenter = (pad.x0 + pad.x1) / 2;
	const state = initialState(terrain, {
		x: padCenter + p.start.offset,
		y: pad.y + p.start.height,
		vx: p.start.vx,
		vy: p.start.vy,
		angle: 0,
		fuel: p.fuel,
	});
	return { terrain, pad, padCenter, state };
}

export type LanderPuzzleResult = {
	/** input: 計画が入力の範囲の外。timeout: 計算の長さの上限まで終わらなかった。null: 終わりまで流した */
	failure: null | 'input' | 'timeout';
	status: LanderStatus;
	reason: LanderReason | null;
	landed: boolean;
	/** 使った燃料と残り [kg] */
	fuelUsed: number;
	fuelLeft: number;
	/** 終わった時刻 [s] */
	time: number;
	/** 地面に触れたときの位置と速度・傾き（触れなければ null） */
	touchdown: { x: number; vx: number; vy: number; angle: number } | null;
	/** 各区間が始まった時刻 [s]（始まらなければ null） */
	starts: (number | null)[];
	/** 上へ動き出してエンジンが止まった時刻 [s]（止まらなければ null） */
	cutAt: number | null;
	/** 軌跡 [x, y]（m。点の数は LANDER_PUZZLE_MAX_PATH まで） */
	path: [number, number][];
};

/** 計画が入力の範囲の内か（区間の数・各値の範囲・高さが下がっていく順） */
export function validPlan(p: LanderPuzzle, plan: LanderPlanSegment[]): boolean {
	if (!Array.isArray(plan) || plan.length !== p.segments) return false;
	const I = LANDER_PUZZLE_INPUT;
	const maxT = p.maxThrottle ?? I.throttle.max;
	let prev = Infinity;
	for (const seg of plan) {
		if (seg == null) return false;
		const { height, throttle, angle } = seg;
		if (![height, throttle, angle].every(Number.isFinite)) return false;
		if (height < I.height.min || height > I.height.max || height > prev) return false;
		if (throttle < I.throttle.min || throttle > maxT) return false;
		if (angle < I.angle.min || angle > I.angle.max) return false;
		prev = height;
	}
	return true;
}

function thin(points: [number, number][]): [number, number][] {
	const max = LANDER_PUZZLE_MAX_PATH;
	if (points.length <= max) return points;
	const out: [number, number][] = [];
	for (let i = 0; i < max - 1; i++) out.push(points[Math.floor(i * (points.length - 1) / (max - 1))]);
	out.push(points[points.length - 1]);
	return out;
}

const DEG = Math.PI / 180;

/** 計画で最後まで飛ばす */
export function flyLanderPuzzle(p: LanderPuzzle, plan: LanderPlanSegment[]): LanderPuzzleResult {
	const world = puzzleWorld(p);
	const { terrain, pad } = world;
	let s = world.state;
	const fuel0 = s.fuel;
	const starts: (number | null)[] = Array.from({ length: p.segments }, () => null);
	const done = (failure: LanderPuzzleResult['failure'], cutAt: number | null, path: [number, number][]): LanderPuzzleResult => {
		return {
			failure,
			status: s.status,
			reason: s.reason,
			landed: failure == null && s.status === 'landed',
			fuelUsed: fuel0 - s.fuel,
			fuelLeft: s.fuel,
			time: s.t,
			touchdown: s.impact != null ? { x: s.x, ...s.impact } : null,
			starts,
			cutAt,
			path: thin(path),
		};
	};
	if (!validPlan(p, plan)) return done('input', null, [[s.x, s.y]]);

	const g = LANDER_BODIES[terrain.body].g;
	const dt = LANDER_GAME.dt;
	const path: [number, number][] = [[s.x, s.y]];
	let active = -1;
	let cut = false;
	let cutAt: number | null = null;
	let force = false;
	const maxIter = Math.ceil(LANDER_PUZZLE_MAX_TIME / dt) * 2 + 10;
	for (let iter = 0; iter < maxIter && s.status === 'flying' && s.t < LANDER_PUZZLE_MAX_TIME; iter++) {
		// 区間を始める（高さを下回ったもの、または前の刻みで高さをまたいだもの）
		while (active + 1 < plan.length && (force || s.y - pad.y <= plan[active + 1].height)) {
			active++;
			starts[active] = s.t;
			force = false;
		}
		force = false;
		const seg = active >= 0 ? plan[active] : null;
		const throttle = seg != null && !cut ? seg.throttle / 100 : 0;
		const input = { throttle, turn: 0, targetAngle: seg != null ? seg.angle * DEG : 0 };
		// 次の区間の高さをこの刻みでまたぐなら、そこで刻みを分ける（いまの加速度で 2 次式を解く）
		let h: number = dt;
		if (active + 1 < plan.length) {
			const gap = s.y - pad.y - plan[active + 1].height;
			const thrust = s.fuel > 0 ? throttle * LANDER.thrust : 0;
			const a = thrust * Math.cos(s.angle) / landerMass(s) - g;
			const tau = firstRoot(0.5 * a, s.vy, gap);
			if (tau != null && tau < dt) {
				h = Math.max(tau, 1e-6);
				force = true;
			}
		}
		s = step(s, input, terrain, h);
		if (!cut && s.vy > 0) {
			cut = true;
			cutAt = s.t;
		}
		path.push([s.x, s.y]);
	}
	return done(s.status === 'flying' ? 'timeout' : null, cutAt, path);
}

/** c2·τ² + c1·τ + c0 = 0 の、いちばん小さい正の根（c0 > 0 で、下がっていく向きに 0 になる所）。無ければ null */
function firstRoot(c2: number, c1: number, c0: number): number | null {
	if (!(c0 > 0)) return null;
	if (Math.abs(c2) < 1e-12) return c1 < 0 ? -c0 / c1 : null;
	const disc = c1 * c1 - 4 * c2 * c0;
	if (disc < 0) return null;
	const sq = Math.sqrt(disc);
	const roots = [(-c1 - sq) / (2 * c2), (-c1 + sq) / (2 * c2)].filter(r => r > 0).sort((m, n) => m - n);
	return roots[0] ?? null;
}

const parCache = new Map<string, number>();

/** 目安の燃料 [kg]（解き方の一例の燃料の LANDER_PUZZLE_PAR 倍。切り上げ） */
export function landerPuzzlePar(p: LanderPuzzle): number {
	const hit = parCache.get(p.key);
	if (hit != null) return hit;
	const r = flyLanderPuzzle(p, p.plan);
	const par = Math.ceil(r.fuelUsed * LANDER_PUZZLE_PAR);
	parCache.set(p.key, par);
	return par;
}

/** 星がつくか（着地して、使った燃料が目安の内） */
export function landerPuzzleStar(p: LanderPuzzle, r: LanderPuzzleResult): boolean {
	return r.landed && r.fuelUsed <= landerPuzzlePar(p);
}

/** 何もしない計画（全区間スロットル 0） */
export function emptyPlan(p: LanderPuzzle): LanderPlanSegment[] {
	return Array.from({ length: p.segments }, () => ({ height: 0, throttle: 0, angle: 0 }));
}

/** URL の ?puzzle= の鍵（無ければ -1、知らない鍵は 1 問目） */
export function puzzleIndexOf(key: string | undefined): number {
	if (key == null) return -1;
	const i = LANDER_PUZZLES.findIndex(p => p.key === key);
	return i >= 0 ? i : 0;
}

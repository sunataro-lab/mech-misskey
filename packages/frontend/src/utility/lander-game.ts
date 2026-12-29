/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 着陸のゲーム MECH LANDER（/mech-lander。Mech-Misskey で追加）の計算の芯。画面には触れない純粋な関数だけを置く。
// 2 次元で、一様な重力と推力を、刻みを固定した RK4 で積む。燃料の消費は dm/dt = −T/(Isp·g0)
// （比推力の定義 T = ṁ·g0·Isp から。NASA Glenn Research Center, "Specific Impulse"）。
// 火星の大気は無視する。地形は整数の seed から決まる折れ線で、平らな着地点を 1〜2 か所置く。
// 座標: x は右へ [m]（0〜幅）、y は上へ [m]。船の位置 (x, y) は脚の下端の真ん中。

import { BODIES, G0 } from '@/utility/aerospace.js';

/** 天体の表面の重力 g = μ/R² [m/s²]（BODIES は km³/s² と km なので ×1e9 ÷ 1e6 = ×1e3） */
function surfaceGravity(b: { mu: number; R: number }): number {
	return b.mu / (b.R * b.R) * 1e3;
}

/** 着陸する天体（月 ≈ 1.624 m/s²、火星 ≈ 3.728 m/s²） */
export const LANDER_BODIES = {
	moon: { g: surfaceGravity(BODIES.moon) },
	mars: { g: surfaceGravity(BODIES.mars) },
} as const;
export type LanderBody = keyof typeof LANDER_BODIES;

/**
 * 着陸船。満タンの 2,000 kg で、火星の推力重量比は 16000 / (2000 × 3.728) ≈ 2.15、月は ≈ 4.9。
 * 燃料を全部使ったときの Δv は Isp·g0·ln(2000/1200) ≈ 1,553 m/s。
 */
export const LANDER = {
	/** 乾燥質量 [kg] */
	dry: 1200,
	/** 燃料（推進剤）の満タン [kg] */
	fuel: 800,
	/** 最大推力 [N] */
	thrust: 16000,
	/** 比推力 [s] */
	isp: 310,
	/** 姿勢を回す速さの上限 [rad/s] */
	turnRate: 30 * Math.PI / 180,
	/** 姿勢の角度の範囲 ±[rad] */
	maxAngle: Math.PI / 2,
	/** 脚の端から端までの幅 [m] と、描くための高さ [m] */
	width: 8,
	height: 6,
} as const;

/** 着地の上限（これを超えて地面に触れると墜落） */
export const LANDING = {
	/** 下向きの速さ [m/s] */
	vy: 4,
	/** 横の速さ [m/s] */
	vx: 2,
	/** 傾き [rad] */
	tilt: 10 * Math.PI / 180,
} as const;

/** 遊びの決まり */
export const LANDER_GAME = {
	/** 左右の範囲 [m] と、地形の折れ線の区間の数 */
	width: 2000,
	segments: 160,
	/** 固定の刻み [s] */
	dt: 0.05,
	/** advance 1 回で進める刻みの数の上限（超えた分は捨てる＝ゆっくりになる） */
	maxSteps: 200,
	/** step 1 回の刻みの上限 [s] */
	maxStepDt: 5,
	/** これより上へ出たら飛び去ったとする [m] */
	ceiling: 3000,
	/** ゲームの始めの高さ [m] と横の速さ [m/s] */
	startY: 1600,
	startSpeed: 15,
	/** ★2・★3 に要る燃料の残りの割合 */
	stars: [0.45, 0.7],
} as const;

export type LanderStatus = 'flying' | 'landed' | 'crashed' | 'lost';
/**
 * 終わった理由。tooFast: 縦が速すぎ、sideways: 横が速すぎ、tilt: 傾きすぎ、offPad: 着地点の外にゆっくり触れた、
 * terrain: 着地点の外で地形にぶつかった、side: 左右の外へ出た、top: 上へ飛び去った、invalid: 状態に数でない値
 */
export type LanderReason = 'tooFast' | 'sideways' | 'tilt' | 'offPad' | 'terrain' | 'side' | 'top' | 'invalid';

export type LanderState = {
	/** 時刻 [s] */
	t: number;
	x: number;
	y: number;
	vx: number;
	vy: number;
	/** 姿勢の角度 [rad]。0 が真上向きで、時計回り（推力が右 = +x へ傾く向き）が正 */
	angle: number;
	/** 燃料の残り [kg] */
	fuel: number;
	status: LanderStatus;
	reason: LanderReason | null;
	/** advance で刻みに満たず持ち越したゲームの時間 [s] */
	carry: number;
	/** 地面に触れたときの速度と傾き（触れるまでは null） */
	impact: { vx: number; vy: number; angle: number } | null;
};

export type LanderInput = {
	/** 0〜1 */
	throttle: number;
	/** -1（左へ＝反時計回り）・0・1（右へ＝時計回り）。一定の速さ turnRate で回す */
	turn: number;
	/** あれば turn の代わりに、この角度 [rad] へ turnRate で回す（パズルで使う） */
	targetAngle?: number;
};

export type LanderPad = { x0: number; x1: number; y: number };

export type Terrain = {
	seed: number;
	body: LanderBody;
	/** 左右の範囲 [m] と頂点の間隔 [m] */
	width: number;
	dx: number;
	/** 頂点の高さ [m]（segments + 1 個。x = i·dx） */
	heights: number[];
	pads: LanderPad[];
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 整数の seed から決まる擬似乱数（mulberry32）。0 以上 1 未満 */
function makeRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6D2B79F5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** seed を 32 ビットの整数にそろえる（数でなければ 0） */
export function normalizeSeed(seed: number): number {
	return Number.isFinite(seed) ? (Math.trunc(seed) % 4294967296 + 4294967296) % 4294967296 : 0;
}

/**
 * 地形を作る。同じ seed と天体なら同じ地形。起伏は sin の重ね合わせと小さなでこぼこで、
 * 火星は大きくなだらか、月は細かい起伏が多め。着地点は幅 4〜6 区間（50〜75 m、船の幅の 6〜9 倍）を 1〜2 か所、
 * 左右の端から離して置き、その区間の頂点を同じ高さにそろえる
 */
export function makeTerrain(seed: number, body: LanderBody = 'moon'): Terrain {
	const s = normalizeSeed(seed);
	const b: LanderBody = Object.hasOwn(LANDER_BODIES, body) ? body : 'moon';
	const rnd = makeRandom(s ^ (b === 'mars' ? 0x9E3779B9 : 0));
	const n = LANDER_GAME.segments;
	const width = LANDER_GAME.width;
	const dx = width / n;
	const waves = b === 'mars'
		? [{ k: 1, a: 140 }, { k: 2, a: 90 }, { k: 5, a: 35 }, { k: 11, a: 12 }]
		: [{ k: 2, a: 80 }, { k: 3, a: 60 }, { k: 7, a: 35 }, { k: 17, a: 14 }];
	const phases = waves.map(() => rnd() * 2 * Math.PI);
	const amps = waves.map(w => w.a * (0.6 + 0.8 * rnd()));
	const jitter = b === 'mars' ? 4 : 8;
	const heights: number[] = [];
	for (let i = 0; i <= n; i++) {
		const u = i / n;
		let h = 0;
		for (let k = 0; k < waves.length; k++) h += amps[k] * Math.sin(2 * Math.PI * waves[k].k * u + phases[k]);
		h += (rnd() * 2 - 1) * jitter;
		heights.push(h);
	}
	const min = Math.min(...heights);
	for (let i = 0; i <= n; i++) heights[i] = Math.round((heights[i] - min + 20) * 10) / 10;

	// 着地点（区間の番号で置く。重ならず、間を 12 区間以上あける）
	const count = rnd() < 0.5 ? 1 : 2;
	const pads: LanderPad[] = [];
	const used: [number, number][] = [];
	const lo = Math.ceil(n * 0.12);
	const hi = Math.floor(n * 0.88);
	for (let p = 0; p < count; p++) {
		const w = 4 + Math.floor(rnd() * 3);
		for (let tries = 0; tries < 20; tries++) {
			const i0 = lo + Math.floor(rnd() * (hi - w - lo + 1));
			const i1 = i0 + w;
			if (used.some(([a, c]) => i0 < c + 12 && i1 > a - 12)) continue;
			let y = 0;
			for (let i = i0; i <= i1; i++) y += heights[i];
			y = Math.round(y / (w + 1) * 10) / 10;
			for (let i = i0; i <= i1; i++) heights[i] = y;
			used.push([i0, i1]);
			pads.push({ x0: i0 * dx, x1: i1 * dx, y });
			break;
		}
	}
	pads.sort((a, c) => a.x0 - c.x0);
	return { seed: s, body: b, width, dx, heights, pads };
}

/** 地面の高さ [m]（x は範囲の内に寄せる） */
export function groundHeight(terrain: Terrain, x: number): number {
	const h = terrain.heights;
	const n = h.length - 1;
	if (!Number.isFinite(x)) return h[0];
	const u = clamp(x, 0, terrain.width) / terrain.dx;
	const i = Math.min(n - 1, Math.floor(u));
	const f = u - i;
	return h[i] + (h[i + 1] - h[i]) * f;
}

/** x が着地点の上なら、その着地点（脚の両端が入っているかは別に見る） */
export function padAt(terrain: Terrain, x: number): LanderPad | null {
	return terrain.pads.find(p => x >= p.x0 && x <= p.x1) ?? null;
}

/** ゲームの始めの状態。始めの x は最初の着地点から遠い側の端の近くで、着地点の向きへ startSpeed で動いている */
export function initialState(terrain: Terrain, start?: Partial<Pick<LanderState, 'x' | 'y' | 'vx' | 'vy' | 'angle' | 'fuel'>>): LanderState {
	const pad = terrain.pads[0];
	const toRight = pad == null || (pad.x0 + pad.x1) / 2 > terrain.width / 2;
	return {
		t: 0,
		x: start?.x ?? (toRight ? terrain.width * 0.1 : terrain.width * 0.9),
		y: start?.y ?? LANDER_GAME.startY,
		vx: start?.vx ?? (toRight ? 1 : -1) * LANDER_GAME.startSpeed,
		vy: start?.vy ?? 0,
		angle: start?.angle ?? 0,
		fuel: clamp(start?.fuel ?? LANDER.fuel, 0, LANDER.fuel),
		status: 'flying',
		reason: null,
		carry: 0,
		impact: null,
	};
}

/** 今の質量 [kg] */
export function landerMass(s: { fuel: number }): number {
	return LANDER.dry + Math.max(0, s.fuel);
}

/** 燃料 1 kg/s あたりの推力 Isp·g0 [m/s] */
export const EXHAUST_VELOCITY = LANDER.isp * G0;

/** 残りの燃料で出せる Δv [m/s]（Isp·g0·ln(m0/m1)） */
export function remainingDv(s: { fuel: number }): number {
	return EXHAUST_VELOCITY * Math.log(landerMass(s) / LANDER.dry);
}

/** 推力重量比（全開のとき） */
export function thrustToWeight(body: LanderBody, s: { fuel: number }): number {
	return LANDER.thrust / (landerMass(s) * LANDER_BODIES[body].g);
}

/** 地面からの高さ [m]（真下の地形から） */
export function heightAboveGround(terrain: Terrain, s: { x: number; y: number }): number {
	return s.y - groundHeight(terrain, s.x);
}

type Vec5 = [number, number, number, number, number];

/** 推力 thrust・姿勢 angle 一定のときの微分（x, y, vx, vy, m） */
function deriv(p: Vec5, thrust: number, sin: number, cos: number, g: number): Vec5 {
	const m = p[4];
	return [p[2], p[3], thrust * sin / m, thrust * cos / m - g, -thrust / EXHAUST_VELOCITY];
}

function rk4(p: Vec5, h: number, thrust: number, angle: number, g: number): Vec5 {
	if (!(h > 0)) return p;
	const sin = Math.sin(angle);
	const cos = Math.cos(angle);
	const add = (a: Vec5, k: Vec5, c: number): Vec5 => [a[0] + k[0] * c, a[1] + k[1] * c, a[2] + k[2] * c, a[3] + k[3] * c, a[4] + k[4] * c];
	const k1 = deriv(p, thrust, sin, cos, g);
	const k2 = deriv(add(p, k1, h / 2), thrust, sin, cos, g);
	const k3 = deriv(add(p, k2, h / 2), thrust, sin, cos, g);
	const k4 = deriv(add(p, k3, h), thrust, sin, cos, g);
	const out = [...p] as Vec5;
	for (let i = 0; i < 5; i++) out[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
	return out;
}

/** 脚の両端と真ん中（位置 x, y・角度 angle のとき）。右の向きは (cos, −sin) */
function feet(x: number, y: number, angle: number): [number, number][] {
	const hw = LANDER.width / 2;
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	return [[x, y], [x - hw * c, y + hw * s], [x + hw * c, y - hw * s]];
}

/**
 * 点が p0 から p1 へ線分で動くとき、地形の折れ線と最初に交わる割合 [0, 1]（交わらなければ null）。
 * 線分の上で「点の高さ − 地面の高さ」は頂点の x をまたぐ所で折れる 1 次式なので、区切りごとに根を求める
 */
function firstCrossing(terrain: Terrain, p0: [number, number], p1: [number, number]): number | null {
	const d = (u: number) => {
		const x = p0[0] + (p1[0] - p0[0]) * u;
		const y = p0[1] + (p1[1] - p0[1]) * u;
		return y - groundHeight(terrain, x);
	};
	const d0 = d(0);
	if (!(d0 > 0)) return 0;
	const cuts = [0];
	const ddx = p1[0] - p0[0];
	if (ddx !== 0) {
		const a = clamp(Math.min(p0[0], p1[0]), 0, terrain.width) / terrain.dx;
		const b = clamp(Math.max(p0[0], p1[0]), 0, terrain.width) / terrain.dx;
		const us: number[] = [];
		// 区切りの数は区間の数を超えない
		for (let i = Math.ceil(a); i <= Math.floor(b) && us.length <= terrain.heights.length; i++) {
			const u = (i * terrain.dx - p0[0]) / ddx;
			if (u > 0 && u < 1) us.push(u);
		}
		// 範囲の端（地面の高さはそこで一定になる）
		for (const edge of [0, terrain.width]) {
			const u = (edge - p0[0]) / ddx;
			if (u > 0 && u < 1) us.push(u);
		}
		us.sort((m, n) => m - n);
		cuts.push(...us);
	}
	cuts.push(1);
	let ua = 0;
	let da = d0;
	for (let k = 1; k < cuts.length; k++) {
		const ub = cuts[k];
		const db = d(ub);
		if (db <= 0) return ua + (ub - ua) * da / (da - db);
		ua = ub;
		da = db;
	}
	return null;
}

/** a·u² + b·u + c = 0 の実数の根（無ければ空） */
function quadraticRoots(a: number, b: number, c: number): number[] {
	const disc = b * b - 4 * a * c;
	if (!(disc >= 0)) return [];
	// 桁落ちしない形。a が 0 のときは c/q が 1 次式の根になる
	const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(disc)) / 2;
	return [q / a, c / q];
}

/**
 * 脚の両端を結ぶ線が before から after へ動くとき、地形の頂点に最初に触れる割合 [0, 1]（触れなければ null）。
 * 両端が線分で動くとすると、線と頂点の上下を決める式（外積）は割合の 2 次式になる
 */
function firstVertexHit(terrain: Terrain, before: [number, number][], after: [number, number][]): number | null {
	const [, [xl0, yl0], [xr0, yr0]] = before;
	const [, [xl1, yl1], [xr1, yr1]] = after;
	const last = terrain.heights.length - 1;
	const from = Math.max(0, Math.ceil(Math.min(xl0, xl1) / terrain.dx));
	const to = Math.min(last, Math.floor(Math.max(xr0, xr1) / terrain.dx));
	let first: number | null = null;
	for (let i = from; i <= to; i++) {
		const x = i * terrain.dx;
		const y = terrain.heights[i];
		const touches = (u: number) => {
			const xl = xl0 + (xl1 - xl0) * u;
			const xr = xr0 + (xr1 - xr0) * u;
			const low = Math.min(yl0 + (yl1 - yl0) * u, yr0 + (yr1 - yr0) * u);
			// 両端とも頂点より高ければ触れていない（横倒しで線が縦になり、2 次式が 0 に近いときのため。余裕は丸めの分）
			return xl <= x && x <= xr && low <= y + 1e-6;
		};
		// 線が頂点より上なら正
		const c = (yl0 - y) * (xr0 - x) + (yr0 - y) * (x - xl0);
		if (c <= 0 && touches(0)) return 0;
		const a = (yl1 - yl0) * (xr1 - xr0) - (yr1 - yr0) * (xl1 - xl0);
		const b = (yl0 - y) * (xr1 - xr0) + (yl1 - yl0) * (xr0 - x) - (yr0 - y) * (xl1 - xl0) + (yr1 - yr0) * (x - xl0);
		for (const u of quadraticRoots(a, b, c)) {
			if (u >= 0 && u <= 1 && touches(u) && (first == null || u < first)) first = u;
		}
	}
	return first;
}

/** 地面に触れたときの判定 */
function judge(terrain: Terrain, x: number, vx: number, vy: number, angle: number): { status: 'landed' | 'crashed'; reason: LanderReason | null } {
	const hw = LANDER.width / 2 * Math.abs(Math.cos(angle));
	const pad = padAt(terrain, x);
	const onPad = pad != null && x - hw >= pad.x0 && x + hw <= pad.x1;
	const soft = -vy <= LANDING.vy && Math.abs(vx) <= LANDING.vx && Math.abs(angle) <= LANDING.tilt;
	if (!onPad) return { status: 'crashed', reason: soft ? 'offPad' : 'terrain' };
	if (-vy > LANDING.vy) return { status: 'crashed', reason: 'tooFast' };
	if (Math.abs(vx) > LANDING.vx) return { status: 'crashed', reason: 'sideways' };
	if (Math.abs(angle) > LANDING.tilt) return { status: 'crashed', reason: 'tilt' };
	return { status: 'landed', reason: null };
}

function isFiniteState(s: LanderState): boolean {
	return [s.t, s.x, s.y, s.vx, s.vy, s.angle, s.fuel].every(Number.isFinite);
}

/** 入力の姿勢で、刻み dt の間に回したあとの角度 */
function turned(angle: number, input: LanderInput, dt: number): number {
	const rate = LANDER.turnRate * dt;
	const target = input.targetAngle;
	if (target != null && Number.isFinite(target)) {
		const t = clamp(target, -LANDER.maxAngle, LANDER.maxAngle);
		return angle + clamp(t - angle, -rate, rate);
	}
	const turn = Number.isFinite(input.turn) ? Math.sign(input.turn) : 0;
	return clamp(angle + turn * rate, -LANDER.maxAngle, LANDER.maxAngle);
}

/**
 * 刻み dt [s] だけ進める（RK4。刻みの間は推力と姿勢を一定とし、姿勢は刻みの始めに回す）。
 * 燃料が刻みの途中で尽きたら、そこで刻みを分けて残りを推力 0 で積む。
 * 地面との当たりは、脚の両端と真ん中が刻みの間に動く線分が地形と交わるかと、脚の間の線が地形の頂点に触れるかで見て、
 * 最初に触れた所の状態で判定する
 */
export function step(s0: LanderState, input: LanderInput, terrain: Terrain, dt: number = LANDER_GAME.dt): LanderState {
	if (s0.status !== 'flying') return s0;
	if (!isFiniteState(s0)) return { ...s0, status: 'lost', reason: 'invalid' };
	if (!(dt > 0)) return s0;
	const h = Math.min(dt, LANDER_GAME.maxStepDt);
	const g = LANDER_BODIES[terrain.body].g;
	const angle = turned(s0.angle, input, h);
	const throttle = Number.isFinite(input.throttle) ? clamp(input.throttle, 0, 1) : 0;
	const thrust = s0.fuel > 0 ? throttle * LANDER.thrust : 0;
	const rate = thrust / EXHAUST_VELOCITY;
	const burnTime = rate > 0 ? Math.min(h, s0.fuel / rate) : 0;

	let p: Vec5 = [s0.x, s0.y, s0.vx, s0.vy, landerMass(s0)];
	p = rk4(p, burnTime, thrust, angle, g);
	p = rk4(p, h - burnTime, 0, angle, g);
	const fuel = burnTime < h && rate > 0 ? 0 : Math.max(0, s0.fuel - rate * burnTime);
	const s: LanderState = { ...s0, t: s0.t + h, x: p[0], y: p[1], vx: p[2], vy: p[3], angle, fuel };

	// 地面に触れたか（脚の 3 点と、脚の間に入る地形の頂点のうち一番早いもの）
	const before = feet(s0.x, s0.y, s0.angle);
	const after = feet(s.x, s.y, angle);
	let hit = firstVertexHit(terrain, before, after);
	for (let k = 0; k < 3; k++) {
		const u = firstCrossing(terrain, before[k], after[k]);
		if (u != null && (hit == null || u < hit)) hit = u;
	}
	if (hit != null) {
		const lerp = (a: number, b: number) => a + (b - a) * hit;
		const c: LanderState = {
			...s,
			t: lerp(s0.t, s.t),
			x: lerp(s0.x, s.x),
			y: lerp(s0.y, s.y),
			vx: lerp(s0.vx, s.vx),
			vy: lerp(s0.vy, s.vy),
			angle: lerp(s0.angle, angle),
			fuel: lerp(s0.fuel, fuel),
		};
		const j = judge(terrain, c.x, c.vx, c.vy, c.angle);
		const impact = { vx: c.vx, vy: c.vy, angle: c.angle };
		if (j.status === 'landed') return { ...c, vx: 0, vy: 0, status: 'landed', reason: null, impact };
		return { ...c, status: 'crashed', reason: j.reason, impact };
	}
	if (s.x < 0 || s.x > terrain.width) return { ...s, status: 'lost', reason: 'side' };
	if (s.y > LANDER_GAME.ceiling) return { ...s, status: 'lost', reason: 'top' };
	if (!isFiniteState(s)) return { ...s, status: 'lost', reason: 'invalid' };
	return s;
}

/**
 * ゲームの中の時間 gameDt だけ進める（早送りにも使う）。固定の刻み dt に分け、端は carry に持ち越す。
 * 1 回の刻みの数は maxSteps まで（超えた分は捨てる）
 */
export function advance(s: LanderState, input: LanderInput, terrain: Terrain, gameDt: number): LanderState {
	if (s.status !== 'flying' || !(gameDt > 0) || !Number.isFinite(gameDt)) return s;
	const dt = LANDER_GAME.dt;
	const total = (Number.isFinite(s.carry) ? Math.max(0, s.carry) : 0) + gameDt;
	const n = Math.floor(total / dt + 1e-9);
	const steps = Math.min(n, LANDER_GAME.maxSteps);
	let cur = s;
	for (let i = 0; i < steps && cur.status === 'flying'; i++) cur = step(cur, input, terrain, dt);
	const carry = n > LANDER_GAME.maxSteps ? 0 : Math.max(0, total - n * dt);
	return { ...cur, carry };
}

export type LanderScore = {
	/** 0〜3（着地できなければ 0） */
	stars: number;
	landed: boolean;
	/** 燃料の残りの割合（満タンに対して） */
	fuelLeft: number;
};

/** 採点。★1: 着地。★2: 燃料の残りが stars[0] 以上。★3: stars[1] 以上 */
export function score(s: LanderState): LanderScore {
	const fuelLeft = clamp(Number.isFinite(s.fuel) ? s.fuel / LANDER.fuel : 0, 0, 1);
	const landed = s.status === 'landed';
	if (!landed) return { stars: 0, landed, fuelLeft };
	const [two, three] = LANDER_GAME.stars;
	return { stars: fuelLeft >= three ? 3 : fuelLeft >= two ? 2 : 1, landed, fuelLeft };
}

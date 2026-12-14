/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ホーマン遷移のパズル（/mech-orbit?puzzle=…。Mech-Misskey で追加）の課題と判定。
// 噴射は接線の向き（前へ ＋、後ろへ −）だけで、1 回目は今いる所（円なら任意の点、楕円なら近点）、
// 2 回目からは前の噴射から半周した所（いまの軌道の反対の端）で吹く。軌道は 2 体問題の式で解く（km・s）。

import { BODIES } from '@/utility/aerospace.js';
import { PLANET } from '@/utility/orbit-game.js';

/** パズルで使う星（km・km³/s²）。small はゲームと同じ小さな星 */
export const PUZZLE_BODIES = {
	small: { mu: PLANET.mu / 1e9, R: PLANET.R / 1000, safe: PLANET.atmTop / 1000 },
	earth: { ...BODIES.earth, safe: 100 },
	moon: { ...BODIES.moon, safe: 10 },
	mars: { ...BODIES.mars, safe: 100 },
} as const;
export type PuzzleBody = keyof typeof PUZZLE_BODIES;

export type OrbitPuzzle = {
	/** 翻訳の _mech._orbitPuzzle の題と説明の鍵 */
	key: string;
	body: PuzzleBody;
	/** 始めと目標の軌道（近点と遠点の高さ [km]） */
	start: { hp: number; ha: number };
	target: { hp: number; ha: number };
	/** 噴射の回数（入力の欄の数） */
	burns: number;
	/** 遠ざかってよい高さの上限 [km] */
	maxAlt: number;
	/** 待ち合わせ（ランデブー）: 目標の衛星が、始めに何度先にいるか */
	phase?: number;
	/** 目標の軌道との合いの許し（半径の割合）。無ければ PUZZLE_TOL.radius。操作に慣れるための最初の問題だけ広くする */
	tol?: number;
	/** 目安の Δv [m/s]（この内で解くと星）。bestPlan の Δv の 1% 増しを関数で出す */
};

export const ORBIT_PUZZLES: OrbitPuzzle[] = [
	{ key: 'first', body: 'small', start: { hp: 100, ha: 100 }, target: { hp: 300, ha: 300 }, burns: 2, maxAlt: 2000, tol: 0.01 },
	{ key: 'down', body: 'small', start: { hp: 400, ha: 400 }, target: { hp: 150, ha: 150 }, burns: 2, maxAlt: 2000, tol: 0.01 },
	{ key: 'apo', body: 'earth', start: { hp: 300, ha: 300 }, target: { hp: 300, ha: 35786 }, burns: 1, maxAlt: 400000 },
	{ key: 'circ', body: 'earth', start: { hp: 300, ha: 35786 }, target: { hp: 35786, ha: 35786 }, burns: 2, maxAlt: 400000 },
	{ key: 'geo', body: 'earth', start: { hp: 300, ha: 300 }, target: { hp: 35786, ha: 35786 }, burns: 2, maxAlt: 400000 },
	{ key: 'moon', body: 'moon', start: { hp: 100, ha: 100 }, target: { hp: 1000, ha: 1000 }, burns: 2, maxAlt: 20000 },
	{ key: 'mars', body: 'mars', start: { hp: 300, ha: 300 }, target: { hp: 17032, ha: 17032 }, burns: 2, maxAlt: 100000 },
	{ key: 'meet', body: 'small', start: { hp: 100, ha: 100 }, target: { hp: 250, ha: 250 }, burns: 2, maxAlt: 2000, phase: 120 },
	{ key: 'meetEarth', body: 'earth', start: { hp: 300, ha: 300 }, target: { hp: 400, ha: 400 }, burns: 2, maxAlt: 400000, phase: 30 },
	{ key: 'far', body: 'earth', start: { hp: 300, ha: 300 }, target: { hp: 127182, ha: 127182 }, burns: 3, maxAlt: 400000 },
];

/** 目標の軌道との合いの許し（半径の割合）と、待ち合わせの角度の許し [°] */
export const PUZZLE_TOL = { radius: 0.003, phase: 1 } as const;
/** 入力の範囲（Δv [m/s] と待ち時間 [分]） */
export const PUZZLE_INPUT = { maxDv: 10000, maxWait: 24 * 60 } as const;

export type PuzzleLeg = {
	/** この噴射の前の軌道と後の軌道（中心からの距離 [km]）。burnAt は噴射した所の半径 */
	burnAt: number;
	rp: number;
	ra: number;
	/** 噴射した所の向き [rad]（始めの点を 0、反時計回り） */
	angle: number;
	/** 噴射した時刻 [s] */
	time: number;
};

/** 噴射の前の手がかり（画面に出す。噴射に着く前に失敗したら、その噴射の分は無い） */
export type BurnGuide = {
	/** 噴射する所の半径 [km] */
	r: number;
	/** 噴射の前の速さ [m/s] */
	vNow: number;
	/** この点から、反対の端を目標の高さにする速さ [m/s]（目標が楕円なら、目標の近点・遠点のうち r から遠いほう） */
	vNeed: number;
};

export type PuzzleResult = {
	/** 噴射ごとの、噴射の後の軌道 */
	legs: PuzzleLeg[];
	guides: BurnGuide[];
	/** 始めの軌道 */
	initial: { rp: number; ra: number };
	totalDv: number;
	/** 失敗の理由（null なら飛び終えた） */
	failure: null | 'crash' | 'escape' | 'tooFar' | 'retrograde' | 'input';
	/** 最後の噴射の時刻 [s]・最後の向き [rad] と、そのときの目標の衛星の向き [rad] */
	arrival: { time: number; angle: number; targetAngle: number | null };
	solved: boolean;
	/** 待ち合わせの角度のずれ [°]（待ち合わせでなければ null） */
	phaseError: number | null;
};

const wrapPi = (a: number) => {
	const t = (a + Math.PI) % (2 * Math.PI);
	return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
};

/** 半径 r の端にいるとき、Δv [km/s] を接線に吹いた後の軌道の反対の端 [km]（飛び去るなら null） */
function otherApse(mu: number, r: number, rp: number, ra: number, dv: number): number | null {
	const a = (rp + ra) / 2;
	const v = Math.sqrt(mu * (2 / r - 1 / a));
	const v2 = v + dv;
	const inv = 2 / r - v2 * v2 / mu;
	if (!(inv > 1e-12)) return null;
	const a2 = 1 / inv;
	return 2 * a2 - r;
}

/** 半径 r の端にいるときの速さ [km/s] */
function speedAt(mu: number, r: number, rp: number, ra: number): number {
	return Math.sqrt(mu * (2 / r - 2 / (rp + ra)));
}

const halfPeriod = (mu: number, rp: number, ra: number) => Math.PI * Math.sqrt(((rp + ra) / 2) ** 3 / mu);
const meanMotion = (mu: number, r: number) => Math.sqrt(mu / r ** 3);

/**
 * 噴射の列（m/s）と待ち時間（分。始めの軌道を回って待つ）で飛ばす。
 * 噴射 i の後、次の噴射があれば半周して反対の端へ行く。最後の噴射の後の軌道が残る
 */
export function flyPuzzle(p: OrbitPuzzle, dvs: number[], waitMin = 0): PuzzleResult {
	const b = PUZZLE_BODIES[p.body];
	const mu = b.mu;
	const safeR = b.R + b.safe;
	const maxR = b.R + p.maxAlt;
	const rp0 = b.R + p.start.hp;
	const ra0 = b.R + p.start.ha;
	const initial = { rp: rp0, ra: ra0 };
	const guides: BurnGuide[] = [];
	const fail = (failure: PuzzleResult['failure'], legs: PuzzleLeg[], totalDv: number, time: number, angle: number): PuzzleResult =>
		({ legs, guides, initial, totalDv, failure, arrival: { time, angle, targetAngle: null }, solved: false, phaseError: null });
	const tHp = b.R + p.target.hp;
	const tHa = b.R + p.target.ha;

	if (dvs.length !== p.burns || dvs.some(v => !Number.isFinite(v) || Math.abs(v) > PUZZLE_INPUT.maxDv) || !Number.isFinite(waitMin) || waitMin < 0 || waitMin > PUZZLE_INPUT.maxWait) {
		return fail('input', [], 0, 0, 0);
	}

	// 待つのは円の始めの軌道だけ（楕円の始めは近点から）
	const wait = p.start.hp === p.start.ha ? waitMin * 60 : 0;
	let time = wait;
	let angle = meanMotion(mu, rp0) * wait;
	let rp = rp0;
	let ra = ra0;
	// 今いる端（楕円の始めは近点）
	let at = rp0;
	const legs: PuzzleLeg[] = [];
	let totalDv = 0;
	for (let i = 0; i < dvs.length; i++) {
		const dv = dvs[i] / 1000;
		totalDv += Math.abs(dvs[i]);
		// 手がかり: 今の速さと、反対の端を目標の高さにする速さ（活力の式 v² = μ(2/r − 1/a)）
		const otherT = Math.abs(at - tHp) >= Math.abs(at - tHa) ? tHp : tHa;
		guides.push({ r: at, vNow: speedAt(mu, at, rp, ra) * 1000, vNeed: speedAt(mu, at, at, otherT) * 1000 });
		// 後ろへ吹きすぎて向きが逆になったら失敗（端の半径は同じでも、逆に回る軌道は目標と違う）
		if (speedAt(mu, at, rp, ra) + dv < 0) return fail('retrograde', legs, totalDv, time, angle);
		const other = otherApse(mu, at, rp, ra, dv);
		if (other == null) return fail('escape', legs, totalDv, time, angle);
		rp = Math.min(at, other);
		ra = Math.max(at, other);
		legs.push({ burnAt: at, rp, ra, angle, time });
		if (ra > maxR) return fail('tooFar', legs, totalDv, time, angle);
		const last = i === dvs.length - 1;
		// 次の噴射まで半周する（最後の噴射の後はずっと回る）。近点が星の大気・地面より下なら落ちる
		if (rp < safeR) return fail('crash', legs, totalDv, time, angle);
		if (!last) {
			time += halfPeriod(mu, rp, ra);
			angle += Math.PI;
			at = other;
		}
	}

	const tol = p.tol ?? PUZZLE_TOL.radius;
	const okR = (r: number, t: number) => Math.abs(r - (b.R + t)) <= tol * (b.R + t);
	let solved = okR(rp, p.target.hp) && okR(ra, p.target.ha);
	let targetAngle: number | null = null;
	let phaseError: number | null = null;
	if (p.phase != null) {
		const rt = b.R + p.target.hp;
		targetAngle = p.phase * Math.PI / 180 + meanMotion(mu, rt) * time;
		phaseError = Math.abs(wrapPi(angle - targetAngle)) * 180 / Math.PI;
		solved &&= phaseError <= PUZZLE_TOL.phase;
	}
	return { legs, guides, initial, totalDv, failure: null, arrival: { time, angle, targetAngle }, solved, phaseError };
}

/** 2 つの円の間のホーマン遷移の Δv [m/s]（符号つき。外へは ＋、内へは −） */
function hohmannBurns(mu: number, r1: number, r2: number): [number, number] {
	const a = (r1 + r2) / 2;
	const v1 = Math.sqrt(mu / r1);
	const v2 = Math.sqrt(mu / r2);
	const vp = Math.sqrt(mu * (2 / r1 - 1 / a));
	const va = Math.sqrt(mu * (2 / r2 - 1 / a));
	return [(vp - v1) * 1000, (v2 - va) * 1000];
}

/** 円から円への 2 楕円遷移（中間の遠点 rb）の Δv [m/s] */
function biEllipticBurns(mu: number, r1: number, r2: number, rb: number): [number, number, number] {
	const a1 = (r1 + rb) / 2;
	const a2 = (r2 + rb) / 2;
	const dv1 = Math.sqrt(mu * (2 / r1 - 1 / a1)) - Math.sqrt(mu / r1);
	const dv2 = Math.sqrt(mu * (2 / rb - 1 / a2)) - Math.sqrt(mu * (2 / rb - 1 / a1));
	const dv3 = Math.sqrt(mu / r2) - Math.sqrt(mu * (2 / r2 - 1 / a2));
	return [dv1 * 1000, dv2 * 1000, dv3 * 1000];
}

/** 解き方の一例（目安の Δv を出すのと、試験で解けることを確かめるのに使う） */
export function bestPlan(p: OrbitPuzzle): { dvs: number[]; wait: number } {
	const b = PUZZLE_BODIES[p.body];
	const mu = b.mu;
	const r1p = b.R + p.start.hp;
	const r1a = b.R + p.start.ha;
	const r2p = b.R + p.target.hp;
	const r2a = b.R + p.target.ha;
	if (p.burns === 3) {
		// 上限の高さまで上がる 2 楕円遷移
		return { dvs: biEllipticBurns(mu, r1p, r2p, b.R + p.maxAlt * 0.999), wait: 0 };
	}
	if (p.burns === 1) {
		// 近点で遠点を上げる（下げる）だけ
		const a1 = (r1p + r1a) / 2;
		const a2 = (r2p + r2a) / 2;
		return { dvs: [(Math.sqrt(mu * (2 / r1p - 1 / a2)) - Math.sqrt(mu * (2 / r1p - 1 / a1))) * 1000], wait: 0 };
	}
	if (r1p !== r1a) {
		// 楕円の始め: 近点では吹かず、遠点で円にする
		const a1 = (r1p + r1a) / 2;
		return { dvs: [0, (Math.sqrt(mu / r1a) - Math.sqrt(mu * (2 / r1a - 1 / a1))) * 1000], wait: 0 };
	}
	const dvs = hohmannBurns(mu, r1p, r2p);
	let wait = 0;
	if (p.phase != null) {
		// 着いたとき目標の衛星と同じ向きになるよう待つ: n1·w + π = φ + n2·(w + tof)
		const n1 = meanMotion(mu, r1p);
		const n2 = meanMotion(mu, r2p);
		const tof = halfPeriod(mu, r1p, r2p);
		const rel = n1 - n2;
		const period = 2 * Math.PI / Math.abs(rel);
		let w = (p.phase * Math.PI / 180 + n2 * tof - Math.PI) / rel;
		w = ((w % period) + period) % period;
		wait = w / 60;
	}
	return { dvs, wait };
}

/** 目安の Δv [m/s]（解き方の一例の 1% 増し。切り上げ） */
export function puzzlePar(p: OrbitPuzzle): number {
	const plan = bestPlan(p);
	return Math.ceil(plan.dvs.reduce((s, v) => s + Math.abs(v), 0) * 1.01);
}

/** 星がつくか（解けていて、Δv が目安の内） */
export function puzzleStar(p: OrbitPuzzle, r: PuzzleResult): boolean {
	return r.solved && r.totalDv <= puzzlePar(p);
}

/** 2 楕円より普通のホーマン遷移のほうが Δv が少ないか（far の課題の確かめ用） */
export function hohmannTotal(p: OrbitPuzzle): number {
	const b = PUZZLE_BODIES[p.body];
	const [a, c] = hohmannBurns(b.mu, b.R + p.start.hp, b.R + p.target.hp);
	return Math.abs(a) + Math.abs(c);
}

/** URL の ?puzzle= の鍵（知らない鍵は 1 問目） */
export function puzzleIndexOf(key: string | undefined): number {
	if (key == null) return -1;
	const i = ORBIT_PUZZLES.findIndex(p => p.key === key);
	return i >= 0 ? i : 0;
}

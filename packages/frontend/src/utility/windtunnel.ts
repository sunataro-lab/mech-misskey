/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 風洞 $[windtunnel …] の描画のための計算（Mech-Misskey で追加）。流れの計算そのものは utility/panel.ts
// 画面（風洞）の座標は、流れが左から右へ水平に流れ、翼を 1/4 翼弦の点のまわりに迎角だけ頭上げに傾けたもの。
// 翼の座標（panel.ts）では翼が水平で、流れが迎角 α で下から当たる。

import type { AirfoilSolution, FlowField, FlowFieldBuilder } from '@/utility/panel.js';
import type { Point } from '@/utility/naca4.js';
import { fillFlowField, insideAirfoil, sampleField, startFlowField, trySolveAirfoil, velocityAt } from '@/utility/panel.js';
import { naca4Params } from '@/utility/naca4.js';

/** 風洞の見える範囲（翼弦 = 1） */
export const VIEW = { x0: -0.6, x1: 1.6, y0: -0.5, y1: 0.5 } as const;
/** 翼を傾ける中心（1/4 翼弦の点） */
const PIVOT: Point = [0.25, 0];
/** 流れの格子の間隔と範囲（翼の座標。迎角 −10°〜20° で VIEW を回した範囲を覆う） */
const FIELD_STEP = 0.025;
const FIELD_RANGE = { x0: -0.95, x1: 1.85, y0: -0.95, y1: 0.95 } as const;

/** 翼の座標 → 画面の座標（頭上げに alpha だけ回す） */
export function toWind(alpha: number, [x, y]: Point): Point {
	const c = Math.cos(alpha);
	const s = Math.sin(alpha);
	const dx = x - PIVOT[0];
	const dy = y - PIVOT[1];
	return [PIVOT[0] + c * dx + s * dy, PIVOT[1] - s * dx + c * dy];
}

/** 画面の座標 → 翼の座標 */
export function toAirfoil(alpha: number, [x, y]: Point): Point {
	const c = Math.cos(alpha);
	const s = Math.sin(alpha);
	const dx = x - PIVOT[0];
	const dy = y - PIVOT[1];
	return [PIVOT[0] + c * dx - s * dy, PIVOT[1] + s * dx + c * dy];
}

/** 流れを読むもの。格子を作るのは重いので、prepare を呼んだときに 1 回だけ作る（作る前はその場で計算する。流線を引くくらいなら足りる） */
export class WindtunnelFlow {
	private field: FlowField | null = null;
	private builder: FlowFieldBuilder | null = null;
	// 迎角ごとの cos・sin（粒子 1 つごとに 4 回出さないように、同じ迎角なら使い回す）
	private trigAlpha = NaN;
	private ca = 1;
	private sa = 0;

	constructor(public readonly sol: AirfoilSolution) {}

	/** 格子ができているか */
	public get ready(): boolean {
		return this.field != null;
	}

	/** 格子を一度に作る（50〜100 ms ほど） */
	public prepare(): void {
		while (!this.prepareSome(Infinity));
	}

	/**
	 * 格子を少しずつ作る。maxMs ほどで止め、できあがったら true。
	 * できるまでは、速さをその場で計算する（主スレッドを長く止めないよう、何回かに分けて呼ぶ）
	 */
	public prepareSome(maxMs: number): boolean {
		if (this.field != null) return true;
		this.builder ??= startFlowField(this.sol, FIELD_RANGE.x0, FIELD_RANGE.x1, FIELD_RANGE.y0, FIELD_RANGE.y1, FIELD_STEP);
		if (!fillFlowField(this.builder, maxMs)) return false;
		this.field = this.builder.field;
		this.builder = null;
		return true;
	}

	private trig(alpha: number): void {
		if (alpha === this.trigAlpha) return;
		this.trigAlpha = alpha;
		this.ca = Math.cos(alpha);
		this.sa = Math.sin(alpha);
	}

	/** 画面の座標の点 p での速さ（画面の座標で、一様流の速さが 1）。翼の中なら null */
	public velocity(alpha: number, p: Point): Point | null {
		// 格子を作るのは prepare を呼んだあとだけ（風洞では「流す」を押したとき。mech.5 の D）。それまではその場で計算する
		this.trig(alpha);
		const c = this.ca;
		const s = this.sa;
		const dx = p[0] - PIVOT[0];
		const dy = p[1] - PIVOT[1];
		const q: Point = [PIVOT[0] + c * dx - s * dy, PIVOT[1] + s * dx + c * dy]; // toAirfoil と同じ
		let v = this.field == null ? null : sampleField(this.field, c, s, q[0], q[1]);
		if (v == null) {
			// 格子の範囲の外か、翼のすぐ近く（格子の点が翼の中にかかる）。翼の中でなければその場で計算する
			if (insideAirfoil(this.sol, q[0], q[1])) return null;
			v = velocityAt(this.sol, alpha, q[0], q[1]);
		}
		// 速さの向きを画面の座標に回す（点ではないので中心はずらさない）
		return [c * v[0] + s * v[1], -s * v[0] + c * v[1]];
	}
}

/**
 * 流線。左の端の高さ y0 から、流れに沿って右の端まで（または翼に当たるまで）たどる。
 * ステップは長さ ds で、2 次のルンゲ・クッタ法。最大 maxSteps ステップ。
 */
export function streamline(flow: WindtunnelFlow, alpha: number, y0: number, ds = 0.012, maxSteps = 400): Point[] {
	const pts: Point[] = [[VIEW.x0, y0]];
	let p: Point = [VIEW.x0, y0];
	for (let i = 0; i < maxSteps; i++) {
		const v1 = flow.velocity(alpha, p);
		if (v1 == null) break;
		const n1 = Math.hypot(v1[0], v1[1]);
		if (n1 < 1e-6) break;
		const half: Point = [p[0] + v1[0] / n1 * ds / 2, p[1] + v1[1] / n1 * ds / 2];
		const v2 = flow.velocity(alpha, half);
		if (v2 == null) break;
		const n2 = Math.hypot(v2[0], v2[1]);
		if (n2 < 1e-6) break;
		p = [p[0] + v2[0] / n2 * ds, p[1] + v2[1] / n2 * ds];
		pts.push(p);
		if (p[0] > VIEW.x1 || p[1] < VIEW.y0 - 0.2 || p[1] > VIEW.y1 + 0.2) break;
	}
	return pts;
}

/** 流れに乗る粒子。trail は過去の位置（新しいものが後ろ） */
export type Particle = { p: Point; trail: Point[]; speed: number };

/** 左の端に粒子を置く（高さは rand() で決める。試験で同じ並びにできるように乱数を渡す） */
export function spawnParticle(rand: () => number, anywhere = false): Particle {
	const x = anywhere ? VIEW.x0 + rand() * (VIEW.x1 - VIEW.x0) : VIEW.x0;
	const y = VIEW.y0 + rand() * (VIEW.y1 - VIEW.y0);
	return { p: [x, y], trail: [], speed: 1 };
}

/**
 * 粒子を時間 dt だけ進める（一様流の速さ 1 で、翼弦を 1 進むのに 1 かかる時間）。
 * 翼に当たったもの・右の端を出たもの・上下に大きく外れたものは、左の端に置き直す。
 */
export function stepParticles(flow: WindtunnelFlow, alpha: number, particles: Particle[], dt: number, rand: () => number, trailLength = 10): void {
	for (let i = 0; i < particles.length; i++) {
		const pt = particles[i];
		const v = flow.velocity(alpha, pt.p);
		const out = pt.p[0] > VIEW.x1 || pt.p[1] < VIEW.y0 - 0.1 || pt.p[1] > VIEW.y1 + 0.1;
		if (v == null || out) {
			particles[i] = spawnParticle(rand);
			continue;
		}
		pt.trail.push(pt.p);
		if (pt.trail.length > trailLength) pt.trail.shift();
		pt.speed = Math.hypot(v[0], v[1]);
		pt.p = [pt.p[0] + v[0] * dt, pt.p[1] + v[1] * dt];
	}
}

/** 同じ番号の風洞をいくつ置いても、翼を解くのと流れの格子を作るのは 1 回で済むように取っておく数 */
const CACHE_SIZE = 8;
const cache = new Map<string, WindtunnelFlow | null>();

/**
 * 番号 code の翼を解いた流れ（解けない番号は null）。同じ番号は解き直さない（mech.5 の D。
 * 1 つのノートやタイムラインに同じ風洞が並んだとき、1 枚ずつ解いて格子を作らない）
 */
export function windtunnelFor(code: string): WindtunnelFlow | null {
	if (cache.has(code)) {
		const hit = cache.get(code) ?? null;
		cache.delete(code);
		cache.set(code, hit); // 新しく使ったものを後ろへ
		return hit;
	}
	const params = naca4Params(code);
	const sol = params == null ? null : trySolveAirfoil(params);
	const flow = sol == null ? null : new WindtunnelFlow(sol);
	cache.set(code, flow);
	while (cache.size > CACHE_SIZE) {
		const oldest = cache.keys().next().value;
		if (oldest == null) break;
		cache.delete(oldest);
	}
	return flow;
}

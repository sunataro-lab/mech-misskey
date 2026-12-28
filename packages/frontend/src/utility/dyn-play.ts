/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（Mech-Misskey で追加）の再生と記録。画面の 1 コマごとに、実際の時間に合う回数だけ 1/60 秒ずつ進める。
// 進める量は画面の速さによらず 1/60 秒なので、描く回数が違っても結果は同じになる

import { DYN_FRAME } from '@/utility/dyn-model.js';
import { angleOf } from '@/utility/dyn-edit.js';
import type { DynPose } from '@/utility/dyn-edit.js';
import type { DynSim } from '@/utility/dyn-solver.js';

/** 画面の 1 コマで計算に使う時間の上限 [ms] */
export const DYN_BUDGET_MS = 25;
/** 記録する長さ [s] */
export const DYN_RECORD_SECONDS = 60;

export const DYN_QUANTITIES = ['x', 'y', 'speed', 'accel', 'angle', 'spin'] as const;
export type DynQuantity = typeof DYN_QUANTITIES[number];
export const DYN_UNITS: Record<DynQuantity, string> = { x: 'm', y: 'm', speed: 'm/s', accel: 'm/s²', angle: '°', spin: 'rad/s' };

//#region 記録

/** 1 コマ・1 物体で控える数（x・y・vx・vy・ax・ay・角度 [rad]・角速度） */
const FIELDS = 8;
const DEG = 180 / Math.PI;

/** 物体の動きの記録。始めから 60 秒まで（そのあとは増やさない） */
export class DynRecorder {
	/** 控えたコマの数（始めの形を含む） */
	public count = 0;
	private readonly max = Math.round(DYN_RECORD_SECONDS / DYN_FRAME) + 1;
	private data: Float64Array;
	/** 始めの向き [°]（sim の turn は、始めからの回転だけなので足す） */
	private angle0: number[] = [];

	constructor(private readonly bodies: number) {
		this.data = new Float64Array(bodies * FIELDS * Math.min(this.max, 601));
	}

	public get full(): boolean {
		return this.count >= this.max;
	}

	public push(sim: Pick<DynSim, 'body'>): void {
		if (this.full) return;
		let at = this.count * this.bodies * FIELDS;
		if (at + this.bodies * FIELDS > this.data.length) {
			// 短い再生で大きな場所を取らないよう、足りなくなったら倍にする
			const next = new Float64Array(Math.min(this.max * this.bodies * FIELDS, this.data.length * 2));
			next.set(this.data);
			this.data = next;
		}
		for (let i = 0; i < this.bodies; i++) {
			const b = sim.body(i);
			if (this.count === 0) this.angle0[i] = angleOf(b) - b.turn * DEG;
			for (const v of [b.x, b.y, b.vx, b.vy, b.ax, b.ay, b.turn, b.w]) this.data[at++] = v;
		}
		this.count++;
	}

	/** body 番目の物体の、k コマ目（時刻 k/60 秒）の値 */
	public value(body: number, q: DynQuantity, k: number): number {
		const at = (k * this.bodies + body) * FIELDS;
		const d = this.data;
		switch (q) {
			case 'x': return d[at];
			case 'y': return d[at + 1];
			case 'speed': return Math.hypot(d[at + 2], d[at + 3]);
			case 'accel': return Math.hypot(d[at + 4], d[at + 5]);
			case 'angle': return this.angle0[body] + d[at + 6] * DEG;
			case 'spin': return d[at + 7];
		}
	}

	/** グラフに描く点。多いときは、区切りごとの最小と最大だけにする（山と谷は残る） */
	public series(body: number, q: DynQuantity, maxPoints = 400): [number, number][] {
		if (body < 0 || body >= this.bodies) return [];
		const point = (k: number): [number, number] => [k * DYN_FRAME, this.value(body, q, k)];
		if (this.count <= maxPoints) return Array.from({ length: this.count }, (_, k) => point(k));
		// 区切りの幅は決まった段階にする（コマが増えるたびに区切りがずれて、線が揺れて見えないように）
		let width = 4;
		while (this.count / width * 2 > maxPoints) width *= 2;
		const out: [number, number][] = [];
		for (let from = 0; from < this.count; from += width) {
			let lo = from;
			let hi = from;
			for (let k = from + 1; k < Math.min(this.count, from + width); k++) {
				const v = this.value(body, q, k);
				if (v < this.value(body, q, lo)) lo = k;
				if (v > this.value(body, q, hi)) hi = k;
			}
			out.push(point(Math.min(lo, hi)));
			if (lo !== hi) out.push(point(Math.max(lo, hi)));
		}
		return out;
	}

	/** 1 つの物体の記録を CSV にする（1 行目は列の名前。有効数字 7 桁） */
	public csv(body: number): string {
		const lines = ['t_s,x_m,y_m,vx_m_s,vy_m_s,speed_m_s,ax_m_s2,ay_m_s2,accel_m_s2,angle_deg,omega_rad_s'];
		const text = (v: number) => Number.isFinite(v) ? String(Number(v.toPrecision(7))) : '';
		for (let k = 0; k < this.count; k++) {
			const at = (k * this.bodies + body) * FIELDS;
			const d = this.data;
			lines.push([
				k * DYN_FRAME, d[at], d[at + 1], d[at + 2], d[at + 3], this.value(body, 'speed', k),
				d[at + 4], d[at + 5], this.value(body, 'accel', k), this.value(body, 'angle', k), d[at + 7],
			].map(text).join(','));
		}
		return lines.join('\r\n') + '\r\n';
	}
}

//#endregion

//#region 再生

type SimLike = Pick<DynSim, 'step' | 'status' | 'body' | 't'>;

/**
 * 再生。requestAnimationFrame で進め、onFrame を呼ぶ（描くのは呼ぶ側）。
 * status が ok でなくなったら、自分で止まる
 */
export class DynPlayer {
	public playing = false;
	/** 再生の速さの倍率 */
	public speed = 1;
	/** 計算が追いつかず、遅く再生しているか */
	public slow = false;
	private raf: number | null = null;
	private last: number | null = null;
	/** まだ進めていない時間 [s]。1/60 秒に満たない分は、次のコマに回す */
	private rest = 0;
	private lag = 0;
	private before: DynPose[];

	constructor(
		public readonly sim: SimLike,
		private readonly bodies: number,
		private readonly hooks: { onStep: () => void; onFrame: () => void },
	) {
		this.before = this.poses();
	}

	private poses(): DynPose[] {
		return Array.from({ length: this.bodies }, (_, i) => {
			const { x, y, c, s } = this.sim.body(i);
			return { x, y, c, s };
		});
	}

	private advance(): void {
		this.before = this.poses();
		this.sim.step();
		// 止まったコマでは、時刻も形も進んでいない
		if (this.sim.status === 'ok') this.hooks.onStep();
	}

	public play(): void {
		if (this.playing || this.sim.status !== 'ok') return;
		this.playing = true;
		this.last = null;
		this.rest = 0;
		this.raf = window.requestAnimationFrame(this.frame);
	}

	public pause(): void {
		if (this.raf != null) window.cancelAnimationFrame(this.raf);
		this.raf = null;
		this.playing = false;
		this.rest = 0;
		this.lag = 0;
		this.slow = false;
	}

	/** 1/60 秒だけ進める */
	public stepOnce(): void {
		this.pause();
		if (this.sim.status === 'ok') this.advance();
		this.hooks.onFrame();
	}

	private frame = (now: number): void => {
		const passed = this.last == null ? DYN_FRAME : (now - this.last) / 1000;
		this.last = now;
		// 長く止まっていたあとに、まとめて進めない
		this.rest += Math.min(0.1, Math.max(0, passed)) * this.speed;
		const start = performance.now();
		let late = passed > 0.1;
		while (this.rest >= DYN_FRAME - 1e-9 && this.sim.status === 'ok') {
			if (performance.now() - start >= DYN_BUDGET_MS) {
				// 飛ばさずに、遅く再生する
				late = true;
				this.rest = 0;
				break;
			}
			this.advance();
			this.rest = Math.max(0, this.rest - DYN_FRAME);
		}
		// 1 コマだけの遅れでは知らせない
		this.lag = Math.min(40, Math.max(0, this.lag + (late ? 2 : -1)));
		if (this.lag >= 20) this.slow = true;
		else if (this.lag === 0) this.slow = false;
		if (this.sim.status !== 'ok') {
			this.pause();
		} else {
			this.raf = window.requestAnimationFrame(this.frame);
		}
		this.hooks.onFrame();
	};

	/**
	 * 描くための位置と向き。再生中は、1 つ前と今の間を、まだ進めていない時間の割合でつなぐ
	 * （0.25 倍や、1 秒に 60 回より多く描く画面でも、なめらかに見えるように）
	 */
	public pose(i: number): DynPose {
		const now = this.sim.body(i);
		const old = this.before.at(i);
		if (!this.playing || old == null) return now;
		const f = Math.min(1, this.rest / DYN_FRAME);
		const c = old.c + (now.c - old.c) * f;
		const s = old.s + (now.s - old.s) * f;
		const len = Math.hypot(c, s);
		// 1 コマで半周近く回ると、間をつなげない
		if (!(len > 0.2)) return now;
		return { x: old.x + (now.x - old.x) * f, y: old.y + (now.y - old.y) * f, c: c / len, s: s / len };
	}
}

//#endregion

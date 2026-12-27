/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面で軌道を回る、立体のロケット（Mech-Misskey で追加）。canvas に描く。
// 胴体は回転体を輪切りにして奥から塗る。座標は x が右、y が下、z が手前。長さの単位は、機体の長さが 166 になる長さ

import type { Orbit } from '@/utility/mech-entrance-art.js';

type Vec = [number, number, number];
type Vec2 = [number, number];
/** 暗い所と明るい所の色 */
type Tone = [Vec, Vec];

const bezier = (p: Vec2[], t: number): Vec2 => {
	const at = (i: 0 | 1): number => (1 - t) ** 3 * p[0][i] + 3 * (1 - t) ** 2 * t * p[1][i] + 3 * (1 - t) * t * t * p[2][i] + t ** 3 * p[3][i];
	return [at(0), at(1)];
};

/** 胴体の断面: [軸の上の位置, 半径]。しっぽから先端へ */
const BODY: Vec2[] = [
	...Array.from({ length: 13 }, (_, i) => bezier([[-58, 15], [-40, 23], [-14, 27], [14, 27]], i / 12)),
	...Array.from({ length: 20 }, (_, i) => bezier([[14, 27], [52, 27], [84, 20], [108, 0]], (i + 1) / 20)),
];

/** 胴体の半径と、その傾き */
const radius = (s: number): number => {
	let i = 1;
	while (i < BODY.length - 1 && BODY[i][0] < s) i++;
	const [a, b] = [BODY[i - 1], BODY[i]];
	return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (s - a[0]) / (b[0] - a[0])));
};
const slope = (s: number): number => (radius(s + 2) - radius(s - 2)) / 4;

/** 翼。根元は胴体の表面に沿わせる（中に食い込ませると、前後が入れ替わるときに急に見える） */
const FIN: Vec2[] = [
	...[0, 0.25, 0.5, 0.75, 1].map(t => bezier([[2, 24], [-20, 30], [-44, 42], [-60, 57]], t)),
	...[0.25, 0.5, 0.75, 1].map(t => bezier([[-60, 57], [-69, 42], [-69, 26], [-56, 12]], t)),
	...[-45, -33, -21, -9].map((s): Vec2 => [s, 0]),
].map(([s, r]): Vec2 => [s, Math.max(r - 2, radius(s) + 1.5)]);

const WHITE: Tone = [[158, 180, 204], [255, 255, 255]];
const ORANGE: Tone = [[196, 98, 26], [250, 166, 88]];
const LIGHT: Vec = [-0.46, -0.62, 0.636];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smooth = (v: number): number => { const q = clamp(v, 0, 1); return q * q * (3 - 2 * q); };
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tone = ([dark, light]: Tone, i: number): string => {
	const q = smooth((i + 0.5) / 1.35);
	return `rgb(${dark.map((v, n) => Math.round(v + (light[n] - v) * q)).join()})`;
};

/** u は先端の向き（長さ 1）、roll は機体の回転 [rad]、flick は炎の長さの倍率。原点は機体の軸の上（真ん中は先端のほうへ 22） */
export function drawRocket(ctx: CanvasRenderingContext2D, u: Vec, roll: number, size: number, flick: number): void {
	const k = Math.max(0.04, Math.hypot(u[0], u[1]));
	// 軸に垂直な 2 方向。e1 は画面と平行、e2 は手前向き
	const e1: Vec = [-u[1] / k, u[0] / k, 0];
	const e2: Vec = [-u[2] * u[0] / k, -u[2] * u[1] / k, k];
	const at = (s: number, r: number, a: number): Vec2 => {
		const c = Math.cos(a) * r;
		const d = Math.sin(a) * r;
		return [s * u[0] + c * e1[0] + d * e2[0], s * u[1] + c * e1[1] + d * e2[1]];
	};
	const poly = (pts: Vec2[]): void => {
		ctx.beginPath();
		for (const p of pts) ctx.lineTo(p[0], p[1]);
		ctx.closePath();
	};
	const ang = Math.atan2(e1[1], e1[0]);
	const paint = (color: string | Tone, r: number): string | CanvasGradient => {
		if (typeof color === 'string') return color;
		const g = ctx.createLinearGradient(-r, 0, r, 0);
		for (let i = 0; i <= 10; i++) {
			const t = i / 5 - 1;
			const n = Math.sqrt(1 - t * t);
			g.addColorStop(i / 10, tone(color, dot(LIGHT, [t * e1[0] + n * e2[0], t * e1[1] + n * e2[1], t * e1[2] + n * e2[2]])));
		}
		return g;
	};
	// 輪切りを奥から手前へ。となりの輪との間は台形で埋める
	const solid = (profile: Vec2[], colorAt: (s: number) => string | Tone): void => {
		const near = u[2] >= 0;
		for (let j = 0; j < profile.length; j++) {
			const i = near ? j : profile.length - 1 - j;
			const [s, r] = profile[i];
			const next: Vec2 | undefined = profile[near ? i + 1 : i - 1];
			ctx.save();
			ctx.translate(s * u[0], s * u[1]);
			ctx.rotate(ang);
			ctx.fillStyle = paint(colorAt(next ? (s + next[0]) / 2 : s), Math.max(r, 0.5));
			ctx.beginPath();
			ctx.ellipse(0, 0, r, r * Math.abs(u[2]), 0, 0, 7);
			ctx.fill();
			if (next) {
				const y = (s - next[0]) * k;
				const w = Math.sign(y) * 0.4;
				ctx.beginPath();
				ctx.moveTo(-r, -w);
				ctx.lineTo(r, -w);
				ctx.lineTo(next[1], y + w);
				ctx.lineTo(-next[1], y + w);
				ctx.fill();
			}
			ctx.restore();
		}
	};
	const flame = (): void => {
		const cone = (len: number, w: number): Vec2[] => [1, 0.85, 0.7, 0.5, 0.3, 0.15, 0].map((t): Vec2 => [-58 - len * t, w * (1 + 0.35 * Math.sin(Math.PI * Math.min(1, t * 1.6))) * (1 - t) ** 0.8]);
		solid(cone(78 * flick, 12), () => '#f39a4a');
		solid(cone(44 * flick, 7), () => '#fbd58c');
	};
	const fins = (front: boolean): void => {
		for (let i = 0; i < 4; i++) {
			const a = roll + i * Math.PI / 2;
			// 根元の面がこちらを向いているほど 1 に近い。奥の翼はいつも描き、手前の分は少しずつ重ねる
			const shown = smooth((Math.sin(a) * k - slope(-32) * u[2]) / 0.3);
			if (front && shown === 0) continue;
			const n: Vec = [-Math.sin(a) * e1[0] + Math.cos(a) * e2[0], -Math.sin(a) * e1[1] + Math.cos(a) * e2[1], -Math.sin(a) * e1[2] + Math.cos(a) * e2[2]];
			ctx.save();
			if (front) ctx.globalAlpha = shown;
			// 真横を向くときに、表と裏の明るさをなめらかにつなぐ
			ctx.fillStyle = ctx.strokeStyle = tone(ORANGE, dot(LIGHT, n) * clamp(n[2] * 3, -1, 1));
			ctx.lineWidth = 5;
			ctx.lineJoin = 'round';
			poly(FIN.map(([s, r]) => at(s, r, a)));
			ctx.fill();
			ctx.stroke();
			ctx.restore();
		}
	};
	const portholes = (): void => {
		for (const side of [Math.PI / 4, Math.PI * 5 / 4]) {
			for (const [q, color] of [[13, '#ee8f3f'], [9, '#3f8fd6'], [3.5, '#bfe0f8']] as const) {
				const o = q < 4 ? 3 : 0;
				let seen = false;
				const pts = Array.from({ length: 48 }, (_, i): Vec2 => {
					const b = i * Math.PI / 24;
					const s = 27 + o + q * Math.cos(b);
					const r = radius(s);
					// 胴体のふちより向こうへ回った点は、ふちの上に留める。窓はふちで少しずつ欠けていく
					const lim = Math.PI / 2 - Math.asin(clamp(slope(s) * u[2] / k, -1, 1));
					let d = roll + side + Math.asin((q * Math.sin(b) - o) / r) - Math.PI / 2;
					d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
					if (Math.abs(d) < lim) seen = true;
					return at(s, r, Math.PI / 2 + clamp(d, -lim, lim));
				});
				if (!seen) continue;
				poly(pts);
				ctx.fillStyle = color;
				ctx.fill();
			}
		}
	};
	const tail = (): void => {
		ctx.save();
		ctx.translate(-58 * u[0], -58 * u[1]);
		ctx.rotate(ang);
		ctx.fillStyle = '#6d8299';
		ctx.beginPath();
		ctx.ellipse(0, 0, 15, 15 * Math.abs(u[2]), 0, 0, 7);
		ctx.fill();
		ctx.restore();
	};

	ctx.save();
	ctx.scale(size, size);
	const nose = u[2] >= 0;
	if (nose) flame();
	fins(false);
	solid(BODY, s => s > 66 ? ORANGE : WHITE);
	portholes();
	if (!nose) {
		tail();
		flame();
	}
	fins(true);
	ctx.restore();
}

/** 軌道の上の位置と、進む向き */
export function orbitAt({ radius: r, tilt, heading }: Orbit, a: number): { p: Vec; u: Vec } {
	const [c, s] = [Math.cos(tilt * Math.PI / 180), Math.sin(tilt * Math.PI / 180)];
	const [ch, sh] = [Math.cos(heading * Math.PI / 180), Math.sin(heading * Math.PI / 180)];
	const turn = (x: number, y: number, z: number): Vec => [x * ch - y * sh, x * sh + y * ch, z];
	return { p: turn(r * Math.cos(a), r * Math.sin(a) * c, r * Math.sin(a) * s), u: turn(Math.sin(a), -Math.cos(a) * c, -Math.cos(a) * s) };
}

/**
 * 重なりの順（z-index）。うしろの歯車 1 < 奥の線 100 < 奥の物 101〜 < 真ん中の歯車 1000 < 手前の線 1001 < 手前の物 1101〜。
 * 奥へ回っても、端から 25° までは手前に置く。そこでは 1000 の歯車にも手前の線にも重ならないので、入れ替わりが見えない
 */
export const orbitLayer = (a: number, z: number): number => (Math.sin(a) > -Math.sin(25 * Math.PI / 180) ? 1600 : 600) + Math.round(z);

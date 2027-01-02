/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケット（/mech-rocket。Mech-Misskey で追加）の、空と打ち上げの絵。canvas に描く。
// 位置は実際の縦横の比で、機体だけは見えるように大きく描く

import type { Point } from '@/utility/naca4.js';
import type { RocketBuild, RocketDesign } from '@/utility/model-rocket.js';
import type { RocketFlight, RocketSample } from '@/utility/model-rocket-flight.js';
import { noseRadius } from '@/utility/model-rocket.js';
import { rocketSampleAt } from '@/utility/model-rocket-flight.js';
import { GLIDER_COLOR, drawTrail, sceneLabel } from '@/utility/wing-scene.js';

const COLOR = {
	...GLIDER_COLOR,
	body: '#f7f7fb',
	fin: '#ff6b6b',
	flame: '#ffb627',
	chute: '#ff4f8b',
	chuteStripe: '#ffffff',
} as const;

/** 見せる範囲 [m]（左下の点）と、1 m の画素数 */
export type RocketBox = { x0: number; y0: number; scale: number };

/** 飛ぶ前に見せる高さ [m] */
const IDLE_HEIGHT = 120;

/** 軌跡の全体と、目標の高さと着地点（あれば）が収まる範囲。縦横の縮尺は同じ */
export function rocketBox(w: number, h: number, ratio: number, flight: RocketFlight | null, target: number | null, landing: number | null): RocketBox {
	// 地面の帯。画面のほうで、高度と速さの札を重ねる
	const ground = Math.min(0.3, 34 * ratio / h);
	const sky = h * (1 - ground);
	let top = target ?? 0;
	let left = 0;
	let right = landing ?? 0;
	if (flight == null) {
		top = Math.max(top, IDLE_HEIGHT);
	} else {
		for (const s of flight.samples) {
			top = Math.max(top, s.y);
			left = Math.min(left, s.x);
			right = Math.max(right, s.x);
		}
		top = Math.max(top, 10);
	}
	// 上には機体とパラシュートと札の分、左には高さの目盛りの分をあける
	const margin = { top: 90 * ratio, left: 56 * ratio, right: 40 * ratio };
	const scale = Math.min((sky - margin.top) / top, (w - margin.left - margin.right) / Math.max(1, right - left));
	// 横の動きが小さいときは、真ん中に置く
	const spare = (w - margin.left - margin.right) - (right - left) * scale;
	return { x0: left - (margin.left + spare / 2) / scale, y0: -(h * ground) / scale, scale };
}

/** 空・雲・地面・高さの目盛り */
export function drawSky(ctx: CanvasRenderingContext2D, w: number, h: number, ratio: number, box: RocketBox, target: number | null) {
	const py = (y: number) => h - (y - box.y0) * box.scale;
	const groundY = py(0);
	const sky = ctx.createLinearGradient(0, 0, 0, h);
	sky.addColorStop(0, COLOR.skyTop);
	sky.addColorStop(1, COLOR.skyBottom);
	ctx.fillStyle = sky;
	ctx.fillRect(0, 0, w, h);
	ctx.fillStyle = COLOR.cloud;
	ctx.globalAlpha = 0.75;
	for (const [x, y, s] of [[0.68, 0.3, 1], [0.82, 0.62, 0.7], [0.2, 0.72, 0.6]]) {
		ctx.beginPath();
		for (const [dx, dy, r] of [[0, 8, 16], [20, 0, 22], [44, 8, 16]]) ctx.ellipse(w * x + dx * s * ratio, h * y + dy * s * ratio, r * s * ratio, r * s * ratio, 0, 0, Math.PI * 2);
		ctx.fill();
	}
	ctx.globalAlpha = 1;
	ctx.fillStyle = COLOR.grass;
	ctx.fillRect(0, groundY, w, h - groundY);
	ctx.fillStyle = COLOR.edge;
	ctx.fillRect(0, groundY - ratio, w, 3 * ratio);

	// 高さの目盛り。画面の高さに 3〜6 本
	const top = box.y0 + h / box.scale;
	const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(v => top / v <= 6) ?? 1000;
	ctx.lineWidth = ratio;
	ctx.strokeStyle = 'rgba(37, 48, 107, 0.25)';
	for (let y = step; y < top; y += step) {
		if (py(y) < 44 * ratio) break;
		ctx.beginPath();
		ctx.moveTo(0, py(y));
		ctx.lineTo(w, py(y));
		ctx.stroke();
		sceneLabel(ctx, `${y} m`, 30 * ratio, py(y), ratio, 'rgba(255, 255, 255, 0.85)', COLOR.ink);
	}
	if (target != null) {
		ctx.strokeStyle = COLOR.best;
		ctx.lineWidth = 2.5 * ratio;
		ctx.setLineDash([8 * ratio, 6 * ratio]);
		ctx.beginPath();
		ctx.moveTo(58 * ratio, py(target));
		ctx.lineTo(w, py(target));
		ctx.stroke();
		ctx.setLineDash([]);
	}
}

/** ランチャー（台と棒） */
export function drawLauncher(ctx: CanvasRenderingContext2D, x: number, y: number, ratio: number, tilt: number) {
	ctx.strokeStyle = COLOR.ink;
	ctx.lineCap = 'round';
	ctx.lineWidth = 2 * ratio;
	ctx.beginPath();
	ctx.moveTo(x, y);
	ctx.lineTo(x + Math.sin(tilt) * 62 * ratio, y - Math.cos(tilt) * 62 * ratio);
	ctx.stroke();
	ctx.lineWidth = 4 * ratio;
	ctx.beginPath();
	ctx.moveTo(x - 12 * ratio, y);
	ctx.lineTo(x + 12 * ratio, y);
	ctx.stroke();
}

/** 機体。(x, y) は後ろの端、heading は真上から右回りの角度 [rad] */
export function drawRocket(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, d: RocketDesign, ratio: number, flame: number) {
	const total = d.noseLength + d.bodyLength;
	const length = 52 * ratio;
	const along = length / total;
	// 細い機体も見えるように、太さの向きだけ広げる
	const across = Math.max(along, 9 * ratio / d.diameter);
	const r = d.diameter / 2 * across;
	const nose = d.noseLength * along;
	const neck = -length + nose;
	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(heading);
	ctx.lineJoin = 'round';
	ctx.lineWidth = 1.5 * ratio;
	ctx.strokeStyle = COLOR.ink;
	if (flame > 0) {
		ctx.fillStyle = COLOR.flame;
		ctx.beginPath();
		ctx.moveTo(-r * 0.7, 0);
		ctx.quadraticCurveTo(0, 2 * flame, r * 0.7, 0);
		ctx.closePath();
		ctx.fill();
	}
	// フィン（左右の 2 枚。ほかは手前の線で示す）
	ctx.fillStyle = COLOR.fin;
	const root = d.finRoot * along;
	const finAcross = Math.min(across, 24 * ratio / d.finSpan);
	for (const side of [-1, 1]) {
		ctx.beginPath();
		ctx.moveTo(side * r, -root);
		ctx.lineTo(side * (r + d.finSpan * finAcross), -root + d.finSweep * along);
		ctx.lineTo(side * (r + d.finSpan * finAcross), -root + (d.finSweep + d.finTip) * along);
		ctx.lineTo(side * r, 0);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}
	ctx.fillStyle = COLOR.body;
	ctx.fillRect(-r, neck, 2 * r, -neck);
	ctx.strokeRect(-r, neck, 2 * r, -neck);
	ctx.beginPath();
	ctx.moveTo(0, 0);
	ctx.lineTo(0, -root);
	ctx.stroke();
	ctx.fillStyle = COLOR.wing;
	ctx.beginPath();
	ctx.moveTo(-r, neck);
	const slender = d.noseLength / (d.diameter / 2);
	for (let i = 11; i >= 0; i--) ctx.lineTo(-noseRadius(d.nose, i / 12, slender) * r, neck - nose * (1 - i / 12));
	for (let i = 1; i <= 12; i++) ctx.lineTo(noseRadius(d.nose, i / 12, slender) * r, neck - nose * (1 - i / 12));
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	ctx.restore();
}

function drawChute(ctx: CanvasRenderingContext2D, x: number, y: number, ratio: number) {
	const r = 24 * ratio;
	const top = y - 36 * ratio;
	ctx.strokeStyle = COLOR.ink;
	ctx.lineWidth = ratio;
	ctx.beginPath();
	for (const k of [-1, -0.4, 0.4, 1]) {
		ctx.moveTo(x + k * r, top);
		ctx.lineTo(x, y);
	}
	ctx.stroke();
	ctx.lineWidth = 1.5 * ratio;
	ctx.fillStyle = COLOR.chute;
	ctx.beginPath();
	ctx.arc(x, top, r, Math.PI, 0);
	ctx.closePath();
	ctx.fill();
	ctx.fillStyle = COLOR.chuteStripe;
	ctx.beginPath();
	ctx.ellipse(x, top, r * 0.4, r, 0, Math.PI, 0);
	ctx.closePath();
	ctx.fill();
	ctx.beginPath();
	ctx.arc(x, top, r, Math.PI, 0);
	ctx.closePath();
	ctx.stroke();
}

/** 首を振る大きさ [rad]。静安定の余裕が 1 口径より小さいほど大きく、時間とともに収まる（絵だけ。計算の結果ではない） */
export function wobble(margin: number, t: number): number {
	if (margin >= 1 || t <= 0) return 0;
	if (margin <= 0) return t * 9;
	return (1 - margin) * 0.6 * Math.sin(t * 14) * Math.exp(-t * margin * 2);
}

export type RocketView = { design: RocketDesign; build: RocketBuild; flight: RocketFlight };

/** 飛んでいる所を描く。t は打ち上げてからの時間 [s]。done は見せ終えたあと */
export function drawFlight(ctx: CanvasRenderingContext2D, h: number, ratio: number, box: RocketBox, { design, build, flight }: RocketView, t: number, done: boolean, label: string) {
	const px = (x: number) => (x - box.x0) * box.scale;
	const py = (y: number) => h - (y - box.y0) * box.scale;
	const now = rocketSampleAt(flight.samples, t);
	drawLauncher(ctx, px(0), py(0), ratio, build.tilt);
	const trail: Point[] = [];
	for (const s of flight.samples) {
		if (s.t > t) break;
		trail.push([px(s.x), py(s.y)]);
	}
	trail.push([px(now.x), py(now.y)]);
	if (trail.length > 1) drawTrail(ctx, trail, ratio);
	if (done && flight.status === 'ok') {
		sceneLabel(ctx, label, px(flight.apogee.x), py(flight.apogee.y) - 16 * ratio, ratio, COLOR.trail, '#ffffff');
	}
	drawRocketAt(ctx, px(now.x), py(now.y), now, { design, build, flight }, ratio);
}

function drawRocketAt(ctx: CanvasRenderingContext2D, x: number, y: number, now: RocketSample, { design, build, flight }: RocketView, ratio: number) {
	const exit = flight.railExit?.t ?? Infinity;
	const speed = Math.hypot(now.vx, now.vy);
	if (now.chute) {
		// パラシュートからは、先端を上にして吊るす
		drawChute(ctx, x, y - 30 * ratio, ratio);
		drawRocket(ctx, x, y, 0, design, ratio * 0.7, 0);
		return;
	}
	let heading = now.t <= exit || speed < 0.05 ? build.tilt : Math.atan2(now.vx, now.vy);
	heading += wobble(build.margin, now.t - exit);
	const burning = now.t > 0 && now.t < build.engine.burnTime && flight.status !== 'noLiftoff';
	drawRocket(ctx, x, y, heading, design, ratio, burning ? 22 * ratio : 0);
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// グライダーのゲーム（/mech-glider）の、空と丘の絵（Mech-Misskey で追加。NACA の翼と、自分の翼の 2 つのゲームで使う）

import type { Point } from '@/utility/naca4.js';
import { GLIDER } from '@/utility/glider.js';

// ゲームの絵の色（テーマによらず、空と草原の明るい色で描く）
export const GLIDER_COLOR = {
	skyTop: '#3fa9ff',
	skyBottom: '#d6f3ff',
	sun: '#ffd34d',
	cloud: '#ffffff',
	grass: '#6fd35c',
	hill: '#4cbf4a',
	edge: '#2f9a3a',
	ink: '#25306b',
	trail: '#ff4f8b',
	wing: '#ffd93d',
	tail: '#4d7cff',
	nose: '#ff6b6b',
	best: '#ffb627',
} as const;

/** 見せる範囲 [m]（左下の点）と、1 m の画素数 */
export type SceneBox = { x0: number; y0: number; scale: number };

/** canvas の画素を、画面での大きさに合わせる */
export function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number; ratio: number } | null {
	const ratio = window.devicePixelRatio || 1;
	const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
	const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext('2d');
	return ctx == null ? null : { ctx, w, h, ratio };
}

/** 見せる範囲。飛ぶ前は丘のまわり、飛んだあとは軌跡の全体（縦横の縮尺は同じ） */
export function sceneBox(width: number, height: number, ratio: number, flight: { samples: readonly { x: number }[]; maxHeight: number } | null, minWidth = 80): SceneBox {
	const aspect = width / height;
	// 地面の帯（距離の目盛りの札を描く所）の高さの割合。狭い画面（スマホ）でも札が下の枠にかからないよう、36 px を下限にする
	const ground = Math.min(0.4, Math.max(0.12, 36 * ratio / height));
	let w = minWidth;
	if (flight != null) {
		const xMax = flight.samples.reduce((m, s) => Math.max(m, s.x), 0);
		// 地面より上に、いちばん高い所まで収まるように
		w = Math.max(w, xMax * 1.08 + 15, (flight.maxHeight * 1.25 + 5) * aspect / (1 - ground) * 0.88);
	}
	return { x0: -15, y0: -w / aspect * ground, scale: width / w };
}

function cloud(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
	ctx.beginPath();
	ctx.arc(x, y + 8 * s, 16 * s, 0, Math.PI * 2);
	ctx.arc(x + 20 * s, y, 22 * s, 0, Math.PI * 2);
	ctx.arc(x + 44 * s, y + 8 * s, 16 * s, 0, Math.PI * 2);
	ctx.rect(x, y + 8 * s, 44 * s, 16 * s);
	ctx.fill();
}

/** 丸い札（距離の目盛り・着地の距離） */
export function sceneLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, ratio: number, fill: string, color: string) {
	ctx.font = `bold ${Math.round(11 * ratio)}px sans-serif`;
	const w = ctx.measureText(text).width + 12 * ratio;
	const h = 18 * ratio;
	ctx.fillStyle = fill;
	ctx.beginPath();
	ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
	ctx.fill();
	ctx.fillStyle = color;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, x, y + ratio * 0.5);
}

/** 旗（着地・最高の印） */
export function sceneFlag(ctx: CanvasRenderingContext2D, x: number, groundY: number, ratio: number, color: string) {
	const h = 34 * ratio;
	ctx.strokeStyle = '#5b3a1e';
	ctx.lineWidth = 3 * ratio;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.moveTo(x, groundY);
	ctx.lineTo(x, groundY - h);
	ctx.stroke();
	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.moveTo(x, groundY - h);
	ctx.lineTo(x + 20 * ratio, groundY - h + 7 * ratio);
	ctx.lineTo(x, groundY - h + 14 * ratio);
	ctx.closePath();
	ctx.fill();
}

/** 空・太陽・雲・地面・丘・距離の目盛り */
export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, ratio: number, { x0, y0, scale }: SceneBox) {
	const px = (x: number) => (x - x0) * scale;
	const py = (y: number) => h - (y - y0) * scale;
	const groundY = py(0);

	// 空・太陽・雲
	const sky = ctx.createLinearGradient(0, 0, 0, h);
	sky.addColorStop(0, GLIDER_COLOR.skyTop);
	sky.addColorStop(1, GLIDER_COLOR.skyBottom);
	ctx.fillStyle = sky;
	ctx.fillRect(0, 0, w, h);
	const sunX = w - 48 * ratio;
	const sunY = 44 * ratio;
	ctx.strokeStyle = GLIDER_COLOR.sun;
	ctx.globalAlpha = 0.7;
	ctx.lineWidth = 4 * ratio;
	ctx.lineCap = 'round';
	for (let i = 0; i < 8; i++) {
		const a = i * Math.PI / 4;
		ctx.beginPath();
		ctx.moveTo(sunX + Math.cos(a) * 30 * ratio, sunY + Math.sin(a) * 30 * ratio);
		ctx.lineTo(sunX + Math.cos(a) * 40 * ratio, sunY + Math.sin(a) * 40 * ratio);
		ctx.stroke();
	}
	ctx.globalAlpha = 1;
	ctx.fillStyle = GLIDER_COLOR.sun;
	ctx.beginPath();
	ctx.arc(sunX, sunY, 22 * ratio, 0, Math.PI * 2);
	ctx.fill();
	ctx.fillStyle = GLIDER_COLOR.cloud;
	ctx.globalAlpha = 0.9;
	cloud(ctx, w * 0.12, h * 0.16, ratio);
	cloud(ctx, w * 0.48, h * 0.1, ratio * 0.8);
	cloud(ctx, w * 0.7, h * 0.3, ratio * 0.6);
	ctx.globalAlpha = 1;

	// 地面と丘
	ctx.fillStyle = GLIDER_COLOR.grass;
	ctx.fillRect(0, groundY, w, h - groundY);
	ctx.fillStyle = GLIDER_COLOR.hill;
	ctx.beginPath();
	ctx.moveTo(0, h);
	ctx.lineTo(0, py(GLIDER.hillHeight * 0.9));
	ctx.quadraticCurveTo(px(-8), py(GLIDER.hillHeight * 1.08), px(0), py(GLIDER.hillHeight));
	ctx.lineTo(px(0) + 4 * ratio, groundY);
	ctx.lineTo(px(0) + 4 * ratio, h);
	ctx.closePath();
	ctx.fill();
	ctx.strokeStyle = GLIDER_COLOR.edge;
	ctx.lineWidth = 3 * ratio;
	ctx.beginPath();
	ctx.moveTo(0, groundY);
	ctx.lineTo(w, groundY);
	ctx.stroke();

	// 距離の目盛り（きりのよい間隔で）
	const span = w / scale;
	const tick = [10, 20, 50, 100, 200].find(t => span / t <= 8) ?? 500;
	for (let x = tick; x < x0 + span; x += tick) {
		sceneLabel(ctx, `${x} m`, px(x), groundY + 16 * ratio, ratio, 'rgba(255, 255, 255, 0.85)', GLIDER_COLOR.ink);
	}
}

/** 軌跡（白い縁どりの上に濃い色） */
export function drawTrail(ctx: CanvasRenderingContext2D, trail: Point[], ratio: number) {
	for (const [color, width] of [['#ffffff', 7], [GLIDER_COLOR.trail, 3.5]] as const) {
		ctx.strokeStyle = color;
		ctx.lineWidth = width * ratio;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.beginPath();
		trail.forEach(([x, y], i) => {
			if (i === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		});
		ctx.stroke();
	}
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材の絵（Mech-Misskey で追加。mech.9）。画面と動画の書き出しで同じ関数を使う。
// 軸対称なので、粒子を軸の両側に映して描く（断面の絵）

import { KIND_CLAMP, KIND_FAILED, KIND_HIT, VAL_MAX } from '@/utility/sph-impact-common.js';
import type { ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';

/** 当てる側（鳥の圧力・破片の速さ）: 水色から紫へ */
export function hitColor(s: number): string {
	const v = Math.max(0, Math.min(1, s));
	return `hsl(${Math.round(195 + 85 * v)}, 80%, ${Math.round(60 - 15 * v)}%)`;
}

/** 当てられる側の相当応力（降伏応力に対して）: 緑から赤へ。降伏したところは赤 */
export function targetColor(s: number): string {
	const v = Math.max(0, Math.min(1, s));
	return `hsl(${Math.round(120 * (1 - v))}, 75%, 45%)`;
}

export const FAILED_COLOR = 'hsl(30, 25%, 55%)';

/** 相の色（固体・溶融・気化し始め・気化）。相で塗るときは、破断した粒子も相の色にする */
export const PHASE_COLORS = ['hsl(210, 15%, 60%)', 'hsl(25, 90%, 55%)', 'hsl(48, 95%, 55%)', 'hsl(300, 70%, 70%)'] as const;

/** 描く大きさ [CSS px] と倍率（m → px）。横は maxW、縦は maxH まで */
export function sceneSize(view: ImpactView, maxW: number, maxH: number): { w: number; h: number; scale: number } {
	const worldW = 2 * view.r1;
	const worldH = view.z1 - view.z0;
	let scale = Math.max(1, maxW) / worldW;
	if (worldH * scale > maxH) scale = maxH / worldH;
	return { w: Math.max(1, Math.round(worldW * scale)), h: Math.max(1, Math.round(worldH * scale)), scale };
}

export type DrawOptions = {
	/** 背景（透明なら null） */
	background: string | null;
	/** 押さえの色 */
	clampColor: string;
	/** 何で塗るか。value は色の値（既定）、phase は相（押さえは押さえの色のまま） */
	colorBy?: 'value' | 'phase';
};

/** 1 コマを描く。ctx は CSS px の座標にしておく（大きさは sceneSize の w・h） */
export function drawFrame(ctx: CanvasRenderingContext2D, view: ImpactView, dx: number, frame: ImpactFrame, size: { w: number; h: number; scale: number }, opts: DrawOptions): void {
	const { w, h, scale } = size;
	if (opts.background == null) ctx.clearRect(0, 0, w, h);
	else {
		ctx.fillStyle = opts.background;
		ctx.fillRect(0, 0, w, h);
	}
	const r = Math.max(0.6, dx * scale * 0.5);
	const cx = w / 2;
	const n = frame.kind.length;
	for (let k = 0; k < n; k++) {
		const kind = frame.kind[k];
		const s = frame.val[k] / 255 * VAL_MAX;
		ctx.fillStyle = opts.colorBy === 'phase' && kind !== KIND_CLAMP ? PHASE_COLORS[Math.min(3, frame.phase[k])] : kind === KIND_HIT ? hitColor(s) : kind === KIND_CLAMP ? opts.clampColor : kind === KIND_FAILED ? FAILED_COLOR : targetColor(s);
		const px = frame.pos[k * 2] * scale;
		const py = (view.z1 - frame.pos[k * 2 + 1]) * scale;
		ctx.fillRect(cx + px - r, py - r, 2 * r, 2 * r);
		ctx.fillRect(cx - px - r, py - r, 2 * r, 2 * r);
	}
}

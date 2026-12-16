/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材の絵（Mech-Misskey で追加。mech.9）。画面と動画の書き出しで同じ関数を使う。
// 軸対称なので、粒子を軸の両側に映して描く（断面の絵）。
// mech.2（2026-12-16 のユーザーの要望）: 衝突の向きを左右にした（軸を横に描き、当てる側が左から右へ進む）。
// 塗る値を速さ・相当応力・圧力・相から選び、長さの物差しと数値つきの色の帯を絵の中に描く

import { KIND_CLAMP, KIND_FAILED, VAL_MAX } from '@/utility/sph-impact-common.js';
import type { ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';
import { niceLength, niceTicks, pressureUnit } from '@/utility/scale-bar.js';

/** 何で塗るか */
export type SphColorBy = 'speed' | 'stress' | 'pressure' | 'phase';
export const SPH_COLOR_BY: readonly SphColorBy[] = ['speed', 'stress', 'pressure', 'phase'];

/** 値の色（0〜1）: 青 → 水色 → 緑 → 黄 → 赤 */
export function valueColor(s: number): string {
	const v = Math.max(0, Math.min(1, s));
	return `hsl(${Math.round(240 * (1 - v))}, 80%, ${Math.round(50 + 5 * Math.sin(Math.PI * v))}%)`;
}

export const FAILED_COLOR = 'hsl(30, 25%, 55%)';

/** 相の色（固体・溶融・気化し始め・気化）。相で塗るときは、破断した粒子も相の色にする */
export const PHASE_COLORS = ['hsl(210, 15%, 60%)', 'hsl(25, 90%, 55%)', 'hsl(48, 95%, 55%)', 'hsl(300, 70%, 70%)'] as const;

/** 描く大きさ [CSS px] と倍率（m → px）。横（軸の向き）は maxW、縦（半径の向き、軸の両側）は maxH まで */
export function sceneSize(view: ImpactView, maxW: number, maxH: number): { w: number; h: number; scale: number } {
	const worldW = view.z1 - view.z0;
	const worldH = 2 * view.r1;
	let scale = Math.max(1, maxW) / worldW;
	if (worldH * scale > maxH) scale = maxH / worldH;
	return { w: Math.max(1, Math.round(worldW * scale)), h: Math.max(1, Math.round(worldH * scale)), scale };
}

/** 色の帯の数値の範囲（0〜max）と単位（相で塗るときは null） */
export function colorScale(frame: ImpactFrame, colorBy: SphColorBy): { max: number; div: number; unit: string } | null {
	if (colorBy === 'phase') return null;
	if (colorBy === 'speed') return { max: VAL_MAX * frame.ref.v, div: 1, unit: 'm/s' };
	const max = VAL_MAX * (colorBy === 'stress' ? frame.ref.seq : frame.ref.p);
	return { max, ...pressureUnit(max) };
}

export type DrawOptions = {
	/** 背景（透明なら null） */
	background: string | null;
	/** 押さえの色 */
	clampColor: string;
	/** 何で塗るか（既定は速さ） */
	colorBy?: SphColorBy;
	/** 物差しと色の帯を描くときの文字の色と、色の帯の題（無ければ描かない） */
	overlay?: SphOverlay;
};

/** 物差しと色の帯。legend は色ごとの凡例（相の色、破断の色。画面では HTML で出すので、動画のときだけ渡す） */
export type SphOverlay = { fg: string; title: string; legend?: readonly { color: string; label: string }[] };

/** 1 コマを描く。ctx は CSS px の座標にしておく（大きさは sceneSize の w・h） */
export function drawFrame(ctx: CanvasRenderingContext2D, view: ImpactView, dx: number, frame: ImpactFrame, size: { w: number; h: number; scale: number }, opts: DrawOptions): void {
	const { w, h, scale } = size;
	const colorBy = opts.colorBy ?? 'speed';
	if (opts.background == null) ctx.clearRect(0, 0, w, h);
	else {
		ctx.fillStyle = opts.background;
		ctx.fillRect(0, 0, w, h);
	}
	const r = Math.max(0.6, dx * scale * 0.5);
	const cy = h / 2;
	const ch = colorBy === 'speed' ? frame.spd : colorBy === 'stress' ? frame.seq : frame.prs;
	const n = frame.kind.length;
	for (let k = 0; k < n; k++) {
		const kind = frame.kind[k];
		if (kind === KIND_CLAMP) ctx.fillStyle = opts.clampColor;
		else if (colorBy === 'phase') ctx.fillStyle = PHASE_COLORS[Math.min(3, frame.phase[k])];
		// 破断した粒子は応力を持たないので、応力で塗るときだけ破断の色にする
		else if (colorBy === 'stress' && kind === KIND_FAILED) ctx.fillStyle = FAILED_COLOR;
		else ctx.fillStyle = valueColor(ch[k] / 255);
		// 軸（z）を横に、当てる側（z の大きい方）を左に
		const px = (view.z1 - frame.pos[k * 2 + 1]) * scale;
		const py = frame.pos[k * 2] * scale;
		ctx.fillRect(px - r, cy + py - r, 2 * r, 2 * r);
		ctx.fillRect(px - r, cy - py - r, 2 * r, 2 * r);
	}
	if (opts.overlay != null) drawOverlay(ctx, frame, size, colorBy, opts.overlay);
}

/** 長さの物差し（左下）と、数値つきの色の帯（右上） */
function drawOverlay(ctx: CanvasRenderingContext2D, frame: ImpactFrame, size: { w: number; h: number; scale: number }, colorBy: SphColorBy, o: SphOverlay): void {
	const { w, h, scale } = size;
	const font = Math.max(10, Math.min(13, Math.round(h / 22)));
	ctx.save();
	ctx.font = `${font}px sans-serif`;
	ctx.fillStyle = o.fg;
	ctx.strokeStyle = o.fg;
	ctx.lineWidth = 1.5;
	// 物差し: 絵の横幅の 1/4 まで
	const bar = niceLength(w / 4 / scale);
	if (bar != null) {
		const len = bar.m * scale;
		const x0 = 8;
		const y0 = h - 8;
		ctx.beginPath();
		ctx.moveTo(x0, y0 - 5); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0); ctx.lineTo(x0 + len, y0 - 5);
		ctx.stroke();
		ctx.textBaseline = 'bottom';
		ctx.textAlign = 'left';
		ctx.fillText(bar.label, x0, y0 - 6);
	}
	const cs = colorScale(frame, colorBy);
	// 凡例を置き始める高さ（色の帯があればその下）
	let legendTop = 8;
	if (cs != null) {
		const title = `${o.title} [${cs.unit}]`;
		const bw = 10;
		const bh = Math.max(40, Math.min(120, h * 0.45));
		const bx = w - 8 - bw - 4 - ctx.measureText('0000.0').width;
		const by = 8 + font + 4;
		const steps = 24;
		for (let k = 0; k < steps; k++) {
			ctx.fillStyle = valueColor((k + 0.5) / steps);
			ctx.fillRect(bx, by + bh - (k + 1) * bh / steps, bw, bh / steps + 0.5);
		}
		ctx.fillStyle = o.fg;
		ctx.strokeRect(bx, by, bw, bh);
		ctx.textAlign = 'left';
		ctx.textBaseline = 'top';
		ctx.fillText(title, Math.max(4, Math.min(bx, w - 4 - ctx.measureText(title).width)), 6);
		ctx.textBaseline = 'middle';
		for (const t of niceTicks(cs.max / cs.div)) {
			const y = by + bh - (t * cs.div / cs.max) * bh;
			ctx.beginPath();
			ctx.moveTo(bx + bw, y); ctx.lineTo(bx + bw + 3, y);
			ctx.stroke();
			ctx.fillText(Number(t.toPrecision(4)).toString(), bx + bw + 5, y);
		}
		legendTop = by + bh + 10;
	}
	const items = o.legend ?? [];
	if (items.length > 0) {
		// 右上（色の帯の下）に、色の四角と名前を縦に並べる
		const sq = Math.round(font * 0.8);
		let tw = 0;
		for (const it of items) tw = Math.max(tw, ctx.measureText(it.label).width);
		const x = Math.max(4, w - 8 - tw - sq - 5);
		let y = legendTop;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		for (const it of items) {
			ctx.fillStyle = it.color;
			ctx.fillRect(x, y, sq, sq);
			ctx.fillStyle = o.fg;
			ctx.fillText(it.label, x + sq + 5, y + sq / 2);
			y += font + 4;
		}
	}
	ctx.restore();
}

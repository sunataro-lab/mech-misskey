/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（/mech-dynamics。Mech-Misskey で追加）の絵。編集のページと添付の帯で同じ関数を使う。
// 世界の座標は m で y が上、画面の座標は CSS px で y が下

import { anchorWorld, findBody, toWorld } from '@/utility/dyn-edit.js';
import type { DynPose, DynRef } from '@/utility/dyn-edit.js';
import { shapePoints, shapeRadius } from '@/utility/dyn-geometry.js';
import type { DynBody, DynDoc, DynForce, DynPin, DynShape, DynSpring, Vec } from '@/utility/dyn-model.js';
import { niceLength } from '@/utility/scale-bar.js';

/** 物体の色。白い面と、暗いテーマの面（#2d2d2d くらいまで）の両方に対して、明るさの比が 3 以上になる 8 色 */
export const DYN_COLORS = ['#3f83d6', '#d3701c', '#3a9150', '#9b63d1', '#d9534f', '#1f9191', '#d0559a', '#8f8420'] as const;

export type DynTheme = { fg: string; panel: string; accent: string; warn: string; font: string };

/** 要素に当たっているテーマの色 */
export function dynTheme(el: Element): DynTheme {
	const style = window.getComputedStyle(el);
	const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
	return {
		fg: get('--MI_THEME-fg', '#888'),
		panel: get('--MI_THEME-panel', '#fff'),
		accent: get('--MI_THEME-accent', '#86b300'),
		warn: get('--MI_THEME-warn', '#d97706'),
		font: style.fontFamily || 'sans-serif',
	};
}

//#region 見る範囲

/** 画面の真ん中に来る点 [m] と、倍率 [px/m]、画面の大きさ [CSS px] */
export type DynView = { cx: number; cy: number; scale: number; w: number; h: number };

export const DYN_ZOOM = [0.5, 20000] as const;

export function toScreen(v: DynView, x: number, y: number): Vec {
	return [v.w / 2 + (x - v.cx) * v.scale, v.h / 2 - (y - v.cy) * v.scale];
}

export function fromScreen(v: DynView, px: number, py: number): Vec {
	return [v.cx + (px - v.w / 2) / v.scale, v.cy - (py - v.h / 2) / v.scale];
}

/** 倍率を変える。at [m] の点は画面の同じ所に残す */
export function zoomView(v: DynView, factor: number, at?: Vec): DynView {
	const scale = Math.min(DYN_ZOOM[1], Math.max(DYN_ZOOM[0], v.scale * factor));
	const [x, y] = at ?? [v.cx, v.cy];
	const k = v.scale / scale;
	return { ...v, scale, cx: x + (v.cx - x) * k, cy: y + (v.cy - y) * k };
}

/** 方眼の細かい目 [m]（12 px 以上になる、1・2・5 × 10ⁿ）。太い線は 5 目か 10 目ごと */
export function gridStep(scale: number): { minor: number; major: number } {
	const least = 12 / scale;
	const base = 10 ** Math.floor(Math.log10(least));
	const f = [1, 2, 5, 10].find(k => k * base >= least * (1 - 1e-9)) ?? 10;
	const minor = Number((f * base).toPrecision(12));
	return { minor, major: Number((minor * (f === 2 ? 5 : 10)).toPrecision(12)) };
}

/** 置いたものが全部入るように。何も無ければ 10 m ほどの範囲 */
export function fitView(doc: DynDoc, w: number, h: number): DynView {
	let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
	const grow = (x: number, y: number, r = 0) => {
		x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r);
		y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r);
	};
	// 床や壁のように長い固定の物体は、ほかのものがあれば、近く（動くものの広がりの 2.5 倍）だけ入ればよい
	const moving = doc.bodies.filter(b => !b.fixed);
	for (const b of moving) grow(b.x, b.y, shapeRadius(b.shape));
	for (const l of [...doc.springs, ...doc.rods, ...doc.pins]) {
		grow(...anchorWorld(doc, l.a));
		grow(...anchorWorld(doc, l.b));
	}
	for (const r of swingRanges(doc)) {
		grow(r.x - r.r, r.y - r.r);
		grow(r.x + r.r, r.top);
	}
	// 地面のピンを中心にモーターで回る物体は、1 周するぶん
	for (const p of doc.pins) {
		const b = p.motor == null ? null : p.a.body == null ? findBody(doc, p.b.body) : p.b.body == null ? findBody(doc, p.a.body) : null;
		if (b == null || b.fixed) continue;
		const [x, y] = anchorWorld(doc, p.a);
		grow(x, y, Math.hypot(b.x - x, b.y - y) + shapeRadius(b.shape));
	}
	const span = Math.max(x1 - x0, y1 - y0);
	const [xr, yr] = [[x0 - 2.5 * span, x1 + 2.5 * span], [y0 - 2.5 * span, y1 + 2.5 * span]];
	for (const b of doc.bodies.filter(i => i.fixed)) {
		for (const [x, y] of outline(b)) {
			if (!Number.isFinite(span)) grow(x, y);
			else grow(Math.min(xr[1], Math.max(xr[0], x)), Math.min(yr[1], Math.max(yr[0], y)));
		}
	}
	if (!Number.isFinite(x0)) return { cx: 0, cy: 0, scale: Math.max(1, Math.min(w, h) / 6), w, h };
	const pad = 1.25;
	const scale = Math.min(w / (Math.max(x1 - x0, 0.05) * pad), h / (Math.max(y1 - y0, 0.05) * pad));
	return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale: Math.min(DYN_ZOOM[1], Math.max(DYN_ZOOM[0], scale)), w, h };
}

/**
 * 振り子のように、地面の 1 点から棒とピンでつり下がったものが振れる範囲。
 * 始めの形だけに合わせると、動き出してすぐ画面の外に出る。どれも支点より下にあれば、支点より上は含めない
 */
function swingRanges(doc: DynDoc): { x: number; y: number; r: number; top: number }[] {
	const joints = [...doc.rods, ...doc.pins];
	const rest = new Set(doc.bodies.filter(b => !b.fixed).map(b => b.id));
	const out: { x: number; y: number; r: number; top: number }[] = [];
	while (rest.size > 0) {
		const group = new Set([[...rest][0]]);
		const ground: Vec[] = [];
		for (const id of group) {
			for (const j of joints) {
				for (const [near, far] of [[j.a, j.b], [j.b, j.a]]) {
					if (near.body !== id) continue;
					if (far.body != null && rest.has(far.body)) group.add(far.body);
					else if (!group.has(far.body ?? '')) ground.push(anchorWorld(doc, far));
				}
			}
		}
		for (const id of group) rest.delete(id);
		const at = ground.at(0);
		// 2 か所以上で支えたリンクは、始めの形からあまりはみ出さない
		if (at == null || ground.some(p => Math.hypot(p[0] - at[0], p[1] - at[1]) > 1e-6)) continue;
		const bodies = doc.bodies.filter(b => group.has(b.id));
		const r = Math.max(...bodies.map(b => Math.hypot(b.x - at[0], b.y - at[1]) + shapeRadius(b.shape)));
		out.push({ x: at[0], y: at[1], r, top: bodies.every(b => b.y < at[1]) ? at[1] : at[1] + r });
	}
	return out;
}

/** 動いている物体が画面の端に近づいたら、見る範囲をずらして追いかける（倍率は変えない）。端に近くなければ、同じものを返す */
export function followView(v: DynView, x: number, y: number): DynView {
	const hw = v.w / v.scale * 0.35;
	const hh = v.h / v.scale * 0.35;
	const cx = Math.min(x + hw, Math.max(x - hw, v.cx));
	const cy = Math.min(y + hh, Math.max(y - hh, v.cy));
	return cx === v.cx && cy === v.cy ? v : { ...v, cx, cy };
}

function outline(b: DynBody): Vec[] {
	const v = shapePoints(b.shape);
	const r = shapeRadius(b.shape);
	return v == null ? [[b.x - r, b.y - r], [b.x + r, b.y + r]] : v.map(p => toWorld(b, p[0], p[1]));
}

/** 力の矢印の長さ [px]（大きさの対数で伸ばす） */
export function forcePx(f: Pick<DynForce, 'fx' | 'fy'>): number {
	return Math.min(110, 22 + 18 * Math.log10(1 + Math.hypot(f.fx, f.fy)));
}

/** 力の矢印の先 [m]。物体と一緒に回る力は、物体の向きぶん回す */
export function forceTip(doc: DynDoc, f: DynForce, scale: number, pose?: DynPose): Vec {
	const b = pose ?? findBody(doc, f.body) ?? { x: 0, y: 0, c: 1, s: 0 };
	const size = Math.hypot(f.fx, f.fy) || 1;
	const [ux, uy] = [f.fx / size, f.fy / size];
	const [dx, dy] = f.follow ? [b.c * ux - b.s * uy, b.s * ux + b.c * uy] : [ux, uy];
	const [x, y] = toWorld(b, f.x, f.y);
	const len = forcePx(f) / scale;
	return [x + dx * len, y + dy * len];
}

//#endregion

//#region 描く

export type DynDrawOptions = {
	theme: DynTheme;
	/** 動いている間の、物体の位置と向き（doc.bodies と同じ順）。無ければ置いた位置 */
	pose?: (i: number) => DynPose;
	selected?: DynRef | null;
	/** 置く前の影 */
	ghost?: { shape: DynShape; x: number; y: number } | null;
	/** 線の途中（ばね・棒・多角形の、これまでに置いた点と、いま指している点） */
	draft?: readonly Vec[] | null;
	/** キーボードで動かす十字 */
	cursor?: Vec | null;
};

export function drawDyn(ctx: CanvasRenderingContext2D, doc: DynDoc, view: DynView, o: DynDrawOptions): void {
	const { theme } = o;
	const poses = doc.bodies.map((b, i): DynPose => o.pose?.(i) ?? b);
	const index = new Map(doc.bodies.map((b, i) => [b.id, i]));
	const poseOf = (id: string): DynPose | null => {
		const i = index.get(id);
		return i == null ? null : poses[i];
	};
	const at = (a: { body: string | null; x: number; y: number }): Vec => {
		const p = a.body == null ? null : poseOf(a.body);
		return toScreen(view, ...(p == null ? [a.x, a.y] as Vec : toWorld(p, a.x, a.y)));
	};
	const chosen = (kind: DynRef['kind'], id: string) => o.selected?.kind === kind && o.selected.id === id;

	ctx.clearRect(0, 0, view.w, view.h);
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	drawGrid(ctx, view, theme);

	for (const fixed of [true, false]) {
		doc.bodies.forEach((b, i) => {
			if (b.fixed === fixed) drawBody(ctx, b, poses[i], view, theme, chosen('body', b.id));
		});
	}
	for (const r of doc.rods) {
		const [p, q] = [at(r.a), at(r.b)];
		line(ctx, p, q, theme.panel, 7);
		line(ctx, p, q, chosen('rod', r.id) ? theme.accent : theme.fg, 3.5);
		for (const [e, a] of [[p, r.a], [q, r.b]] as const) drawEnd(ctx, e, a.body == null, theme, chosen('rod', r.id));
	}
	for (const s of doc.springs) {
		const [p, q] = [at(s.a), at(s.b)];
		drawSpring(ctx, s, p, q, view, chosen('spring', s.id) ? theme.accent : theme.fg, theme);
		for (const [e, a] of [[p, s.a], [q, s.b]] as const) drawEnd(ctx, e, a.body == null, theme, chosen('spring', s.id));
	}
	for (const p of doc.pins) drawPin(ctx, p, at(p.b), p.a.body == null || p.b.body == null, theme, chosen('pin', p.id));
	for (const f of doc.forces) {
		const pose = poseOf(f.body);
		if (pose != null) arrow(ctx, toScreen(view, ...toWorld(pose, f.x, f.y)), toScreen(view, ...forceTip(doc, f, view.scale, pose)), chosen('force', f.id) ? theme.accent : theme.warn, theme);
	}
	if (o.ghost != null) {
		ctx.save();
		path(ctx, o.ghost.shape, { ...o.ghost, c: 1, s: 0 }, view);
		ctx.globalAlpha = 0.25;
		ctx.fillStyle = theme.accent;
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.setLineDash([4, 3]);
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.restore();
	}
	if (o.draft != null && o.draft.length > 0) {
		const pts = o.draft.map(p => toScreen(view, p[0], p[1]));
		ctx.save();
		ctx.setLineDash([6, 4]);
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 2;
		ctx.beginPath();
		pts.forEach((p, i) => i === 0 ? ctx.moveTo(...p) : ctx.lineTo(...p));
		ctx.stroke();
		ctx.restore();
		for (const p of pts) dot(ctx, p, 3.5, theme.accent, theme.panel);
	}
	if (o.cursor != null) {
		const [x, y] = toScreen(view, ...o.cursor);
		line(ctx, [x - 11, y], [x + 11, y], theme.panel, 5);
		line(ctx, [x, y - 11], [x, y + 11], theme.panel, 5);
		line(ctx, [x - 10, y], [x + 10, y], theme.accent, 2.5);
		line(ctx, [x, y - 10], [x, y + 10], theme.accent, 2.5);
	}
	drawScaleBar(ctx, view, theme);
}

function line(ctx: CanvasRenderingContext2D, p: Vec, q: Vec, color: string, width: number): void {
	ctx.beginPath();
	ctx.moveTo(p[0], p[1]);
	ctx.lineTo(q[0], q[1]);
	ctx.strokeStyle = color;
	ctx.lineWidth = width;
	ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, p: Vec, r: number, fill: string, stroke: string): void {
	ctx.beginPath();
	ctx.arc(p[0], p[1], r, 0, 2 * Math.PI);
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.strokeStyle = stroke;
	ctx.lineWidth = 1.5;
	ctx.stroke();
}

function drawGrid(ctx: CanvasRenderingContext2D, view: DynView, theme: DynTheme): void {
	const { minor, major } = gridStep(view.scale);
	const [x0, y1] = fromScreen(view, 0, 0);
	const [x1, y0] = fromScreen(view, view.w, view.h);
	const ratio = Math.round(major / minor);
	ctx.save();
	ctx.strokeStyle = theme.fg;
	ctx.lineWidth = 1;
	for (const wide of [false, true]) {
		ctx.globalAlpha = wide ? 0.16 : 0.06;
		ctx.beginPath();
		for (let i = Math.ceil(x0 / minor); i * minor <= x1; i++) {
			if ((i % ratio === 0) !== wide) continue;
			const x = Math.round(toScreen(view, i * minor, 0)[0]) + 0.5;
			ctx.moveTo(x, 0);
			ctx.lineTo(x, view.h);
		}
		for (let i = Math.ceil(y0 / minor); i * minor <= y1; i++) {
			if ((i % ratio === 0) !== wide) continue;
			const y = Math.round(toScreen(view, 0, i * minor)[1]) + 0.5;
			ctx.moveTo(0, y);
			ctx.lineTo(view.w, y);
		}
		ctx.stroke();
	}
	ctx.restore();
}

function drawScaleBar(ctx: CanvasRenderingContext2D, view: DynView, theme: DynTheme): void {
	const len = niceLength(Math.min(130, view.w * 0.3) / view.scale);
	if (len == null) return;
	const x = 12;
	const y = view.h - 12;
	const w = len.m * view.scale;
	ctx.save();
	ctx.lineCap = 'butt';
	line(ctx, [x, y], [x + w, y], theme.fg, 2);
	line(ctx, [x + 0.5, y - 4], [x + 0.5, y + 4], theme.fg, 1.5);
	line(ctx, [x + w - 0.5, y - 4], [x + w - 0.5, y + 4], theme.fg, 1.5);
	ctx.font = `11px ${theme.font}`;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	ctx.lineWidth = 3;
	ctx.strokeStyle = theme.panel;
	ctx.strokeText(len.label, x + 3, y - 6);
	ctx.fillStyle = theme.fg;
	ctx.fillText(len.label, x + 3, y - 6);
	ctx.restore();
}

function path(ctx: CanvasRenderingContext2D, shape: DynShape, pose: DynPose, view: DynView): void {
	ctx.beginPath();
	const v = shapePoints(shape);
	if (v == null) {
		const [x, y] = toScreen(view, pose.x, pose.y);
		ctx.arc(x, y, Math.max(1.5, shapeRadius(shape) * view.scale), 0, 2 * Math.PI);
		return;
	}
	v.forEach((p, i) => {
		const q = toScreen(view, ...toWorld(pose, p[0], p[1]));
		if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
	});
	ctx.closePath();
}

function drawBody(ctx: CanvasRenderingContext2D, b: DynBody, pose: DynPose, view: DynView, theme: DynTheme, selected: boolean): void {
	const color = DYN_COLORS[b.color] ?? DYN_COLORS[0];
	path(ctx, b.shape, pose, view);
	ctx.save();
	if (b.fixed) {
		// 固定の物体は、薄い面に斜めの線（動く物体と、色のほかでも見分けられるように）
		ctx.globalAlpha = 0.18;
		ctx.fillStyle = theme.fg;
		ctx.fill();
		ctx.clip();
		ctx.globalAlpha = 0.3;
		hatch(ctx, pose, shapeRadius(b.shape), view, theme.fg);
	} else {
		ctx.globalAlpha = 0.9;
		ctx.fillStyle = color;
		ctx.fill();
	}
	ctx.restore();
	path(ctx, b.shape, pose, view);
	ctx.strokeStyle = selected ? theme.accent : b.fixed ? color : theme.fg;
	ctx.lineWidth = selected ? 3 : 1.5;
	ctx.stroke();
	if (b.fixed) return;
	const [x, y] = toScreen(view, pose.x, pose.y);
	// 円は、回っているのが分かるように、重心から 1 本の線
	if (b.shape.kind === 'circle') {
		const r = b.shape.r * 0.8;
		line(ctx, [x, y], toScreen(view, ...toWorld(pose, r, 0)), theme.panel, 1.5);
	}
	dot(ctx, [x, y], 1.6, theme.panel, theme.panel);
}

function hatch(ctx: CanvasRenderingContext2D, pose: DynPose, r: number, view: DynView, color: string): void {
	const [cx, cy] = toScreen(view, pose.x, pose.y);
	// 画面に見える分だけ描く（長い床を拡大したとき、線が何千本にもならないように）
	const R = r * view.scale;
	const x0 = Math.max(0, cx - R);
	const x1 = Math.min(view.w, cx + R);
	const y0 = Math.max(0, cy - R);
	const y1 = Math.min(view.h, cy + R);
	if (x0 >= x1 || y0 >= y1) return;
	const step = 9;
	ctx.beginPath();
	for (let k = Math.floor((x0 + y0) / step) * step; k <= x1 + y1; k += step) {
		ctx.moveTo(k - y0, y0);
		ctx.lineTo(k - y1, y1);
	}
	ctx.strokeStyle = color;
	ctx.lineWidth = 1;
	ctx.stroke();
}

/** 取り付けた点。地面に固定なら、三角と斜線 */
function drawEnd(ctx: CanvasRenderingContext2D, p: Vec, ground: boolean, theme: DynTheme, selected: boolean): void {
	if (ground) drawGround(ctx, p, theme);
	dot(ctx, p, selected ? 5 : 2.8, selected ? theme.panel : theme.fg, selected ? theme.accent : theme.panel);
}

function drawGround(ctx: CanvasRenderingContext2D, [x, y]: Vec, theme: DynTheme): void {
	ctx.beginPath();
	ctx.moveTo(x, y);
	ctx.lineTo(x - 7, y + 11);
	ctx.lineTo(x + 7, y + 11);
	ctx.closePath();
	ctx.fillStyle = theme.panel;
	ctx.fill();
	ctx.strokeStyle = theme.fg;
	ctx.lineWidth = 1.5;
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(x - 10, y + 11);
	ctx.lineTo(x + 10, y + 11);
	for (let i = -8; i <= 8; i += 4) {
		ctx.moveTo(x + i, y + 11);
		ctx.lineTo(x + i - 3, y + 15);
	}
	ctx.stroke();
}

/** ばねはジグザグ、ダンパは筒とピストン。両方あれば並べて描く。折れの幅は自然長で決め、伸び縮みで山の間隔だけが変わる */
function drawSpring(ctx: CanvasRenderingContext2D, s: DynSpring, p: Vec, q: Vec, view: DynView, color: string, theme: DynTheme): void {
	const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
	if (len < 1) return;
	const u: Vec = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
	const point = (along: number, side: number): Vec => [p[0] + u[0] * along - u[1] * side, p[1] + u[1] * along + u[0] * side];
	const width = Math.max(4, Math.min(9, s.L0 * view.scale * 0.12 + 3));
	const both = s.k > 0 && s.c > 0;
	const lead = Math.min(len * 0.12, 14);
	const paths: Vec[][] = [];
	const drawPath = (pts: Vec[]) => paths.push(pts);
	if (both) {
		for (const at of [lead, len - lead]) drawPath([point(at, -width * 1.1), point(at, width * 1.1)]);
		drawPath([point(0, 0), point(lead, 0)]);
		drawPath([point(len - lead, 0), point(len, 0)]);
	}
	const from = both ? lead : 0;
	const to = len - from;
	if (s.k > 0 || s.c <= 0) {
		const side = both ? -width * 1.1 : 0;
		const w = both ? width * 0.75 : width;
		const inner = Math.min((to - from) * 0.12, 10);
		const n = 12;
		const pts: Vec[] = [point(from, side), point(from + inner, side)];
		for (let i = 0; i < n; i++) pts.push(point(from + inner + (to - from - 2 * inner) * (i + 0.5) / n, side + (i % 2 === 0 ? w : -w)));
		pts.push(point(to - inner, side), point(to, side));
		drawPath(pts);
	}
	if (s.c > 0) {
		const side = both ? width * 1.1 : 0;
		const w = both ? width * 0.6 : width * 0.8;
		const span = to - from;
		const head = from + span * 0.3;
		const tail = from + span * 0.7;
		const piston = from + span * 0.5;
		drawPath([point(from, side), point(head, side)]);
		drawPath([point(tail, side - w), point(head, side - w), point(head, side + w), point(tail, side + w)]);
		drawPath([point(piston, side - w * 0.75), point(piston, side + w * 0.75)]);
		drawPath([point(piston, side), point(to, side)]);
	}
	// 縁取りを先に全部描く（1 本ずつ重ねると、隣の線を消してしまう）
	for (const [c, w] of [[theme.panel, 4.5], [color, 1.8]] as const) {
		ctx.beginPath();
		for (const pts of paths) pts.forEach((a, i) => i === 0 ? ctx.moveTo(...a) : ctx.lineTo(...a));
		ctx.strokeStyle = c;
		ctx.lineWidth = w;
		ctx.stroke();
	}
}

function drawPin(ctx: CanvasRenderingContext2D, pin: DynPin, p: Vec, ground: boolean, theme: DynTheme, selected: boolean): void {
	if (ground) drawGround(ctx, p, theme);
	const color = selected ? theme.accent : theme.fg;
	if (pin.motor != null) {
		// 回る向きの矢印（反時計回りが正。止めておくモーターは、輪だけ）
		const r = 14;
		const ccw = pin.motor.w > 0;
		for (const [c, w] of [[theme.panel, 5], [selected ? theme.accent : theme.warn, 2.5]] as const) {
			ctx.beginPath();
			if (pin.motor.w === 0) ctx.arc(p[0], p[1], r, 0, 2 * Math.PI);
			else ctx.arc(p[0], p[1], r, ccw ? Math.PI * 0.35 : Math.PI * 0.65, ccw ? Math.PI * -1.15 : Math.PI * 2.15, ccw);
			ctx.strokeStyle = c;
			ctx.lineWidth = w;
			ctx.stroke();
		}
		if (pin.motor.w !== 0) {
			const th = ccw ? Math.PI * -1.15 : Math.PI * 2.15;
			const dir = ccw ? -1 : 1;
			const tip: Vec = [p[0] + r * Math.cos(th), p[1] + r * Math.sin(th)];
			const t: Vec = [-Math.sin(th) * dir, Math.cos(th) * dir];
			head(ctx, [tip[0] + t[0] * 5, tip[1] + t[1] * 5], t, 8, selected ? theme.accent : theme.warn);
		}
	}
	dot(ctx, p, selected ? 6.5 : 5.5, theme.panel, color);
	dot(ctx, p, 1.5, color, color);
}

function head(ctx: CanvasRenderingContext2D, tip: Vec, u: Vec, size: number, color: string): void {
	ctx.beginPath();
	ctx.moveTo(tip[0], tip[1]);
	ctx.lineTo(tip[0] - u[0] * size - u[1] * size * 0.5, tip[1] - u[1] * size + u[0] * size * 0.5);
	ctx.lineTo(tip[0] - u[0] * size + u[1] * size * 0.5, tip[1] - u[1] * size - u[0] * size * 0.5);
	ctx.closePath();
	ctx.fillStyle = color;
	ctx.fill();
}

function arrow(ctx: CanvasRenderingContext2D, p: Vec, q: Vec, color: string, theme: DynTheme): void {
	const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
	if (len < 1) return;
	const u: Vec = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
	const neck: Vec = [q[0] - u[0] * 9, q[1] - u[1] * 9];
	line(ctx, p, neck, theme.panel, 6);
	line(ctx, p, neck, color, 3);
	head(ctx, q, u, 12, color);
	dot(ctx, p, 2.5, color, theme.panel);
}

//#endregion

/** canvas の大きさを、端末の細かさに合わせる（3 倍まで）。変わっていなければ何もしない */
export function prepareCanvas(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
	const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
	if (ctx == null) return null;
	const dpr = Math.min(3, window.devicePixelRatio || 1);
	const [W, H] = [Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(h * dpr))];
	if (canvas.width !== W || canvas.height !== H) {
		canvas.width = W;
		canvas.height = H;
	}
	ctx.setTransform(W / Math.max(1, w), 0, 0, H / Math.max(1, h), 0, 0);
	return ctx;
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描く板（/mech-sketch）で描いた線と形のデータ（Mech-Misskey で追加）。板の座標は左上が (0, 0) で、x は右、y は下。
// 「風洞」は太さのある線と塗りつぶした形の集まり、「強度」は輪郭 1 本（sketch-cae.ts）

export type Pt = [number, number];

/** 板の大きさ（板の座標） */
export const BOARD_W = 240;
export const BOARD_H = 180;

/** 線の太さ（板の座標）。並びはリンクの形の一部なので、変えるときは sketch-link.ts の版を上げる */
export const PEN_WIDTHS = [4, 8, 14] as const;

/** 風洞の絵の線 1 本。width が 0 なら、線で囲んだ中を塗りつぶした形 */
export type Stroke = { width: 0 | typeof PEN_WIDTHS[number]; points: Pt[] };

export const SKETCH_MAX_STROKES = 20;
export const SKETCH_MAX_POINTS = 400;

/** 1 本の線で受け取る点の数の上限（描いている途中。描き終わると減らす） */
export const RAW_MAX_POINTS = 2000;

export function clampToBoard([x, y]: Pt): Pt {
	return [Math.max(0, Math.min(BOARD_W, x)), Math.max(0, Math.min(BOARD_H, y))];
}

export function countPoints(strokes: readonly Stroke[]): number {
	return strokes.reduce((s, k) => s + k.points.length, 0);
}

/** 点と線分の距離 */
export function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax;
	const dy = by - ay;
	const len2 = dx * dx + dy * dy;
	const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
	return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** 近すぎる点を落とす（最後の点は残す） */
export function dropNear(points: readonly Pt[], min: number): Pt[] {
	const out: Pt[] = [];
	for (const p of points) {
		const q = out[out.length - 1];
		if (q == null || Math.hypot(p[0] - q[0], p[1] - q[1]) >= min) out.push([p[0], p[1]]);
	}
	const last = points[points.length - 1];
	const end = out[out.length - 1];
	if (last != null && out.length > 1 && (end[0] !== last[0] || end[1] !== last[1])) out[out.length - 1] = [last[0], last[1]];
	return out;
}

/** 折れ線の点を減らす（Ramer–Douglas–Peucker 法）。もとの線からのずれは tol まで。両端は残る */
export function simplifyLine(points: readonly Pt[], tol: number): Pt[] {
	const n = points.length;
	if (n <= 2) return points.map(p => [p[0], p[1]]);
	const keep = new Uint8Array(n);
	keep[0] = 1;
	keep[n - 1] = 1;
	const stack: [number, number][] = [[0, n - 1]];
	while (stack.length > 0) {
		const [a, b] = stack.pop()!;
		let far = -1;
		let best = tol;
		for (let i = a + 1; i < b; i++) {
			const d = segmentDistance(points[i][0], points[i][1], points[a][0], points[a][1], points[b][0], points[b][1]);
			if (d > best) {
				best = d;
				far = i;
			}
		}
		if (far >= 0) {
			keep[far] = 1;
			stack.push([a, far], [far, b]);
		}
	}
	return points.filter((_, i) => keep[i] === 1).map(p => [p[0], p[1]]);
}

/** もとの線からのずれの許し（板の座標）。幅 360 px の画面で 1 px ほど */
const LINE_TOLERANCE = 0.7;

/** 描いた点の列を、風洞の絵の線にする（点を減らして整数の座標に丸める）。塗りつぶしにならない線なら null */
export function toStroke(raw: readonly Pt[], width: Stroke['width']): Stroke | null {
	const line = simplifyLine(dropNear(raw.map(clampToBoard), 0.5), LINE_TOLERANCE).map(([x, y]): Pt => [Math.round(x), Math.round(y)]);
	const points = line.filter((p, i) => i === 0 || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]);
	if (points.length === 0) return null;
	if (width === 0) {
		// 閉じた形なので、始点と同じ終点は要らない
		while (points.length > 1 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1]) points.pop();
		if (points.length < 3 || Math.abs(ringArea(points)) < 9) return null;
	}
	return { width, points };
}

/** 閉じた折れ線の面積（符号付き） */
export function ringArea(points: readonly Pt[]): number {
	let a = 0;
	for (let i = 0; i < points.length; i++) {
		const [x0, y0] = points[i];
		const [x1, y1] = points[(i + 1) % points.length];
		a += x0 * y1 - x1 * y0;
	}
	return a / 2;
}

/** 点が閉じた折れ線の中か（巻き数が 0 でない。画面の塗りつぶしの初めの決まりと同じ） */
export function insideRing(x: number, y: number, points: readonly Pt[]): boolean {
	let w = 0;
	for (let i = 0; i < points.length; i++) {
		const [x0, y0] = points[i];
		const [x1, y1] = points[(i + 1) % points.length];
		const side = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0);
		if (y0 <= y) {
			if (y1 > y && side > 0) w++;
		} else if (y1 <= y && side < 0) w--;
	}
	return w !== 0;
}

/** 絵が占める範囲（線の太さの半分を含む）。線が無ければ null */
export function strokesBox(strokes: readonly Stroke[]): { x0: number; y0: number; x1: number; y1: number } | null {
	let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
	for (const { width, points } of strokes) {
		const r = width / 2;
		for (const [x, y] of points) {
			x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r);
			x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
		}
	}
	return x1 >= x0 ? { x0, y0, x1, y1 } : null;
}

/** 読み込んだ絵が決まりに収まっているか */
export function validStrokes(v: unknown): v is Stroke[] {
	if (!Array.isArray(v) || v.length === 0 || v.length > SKETCH_MAX_STROKES) return false;
	let total = 0;
	for (const s of v) {
		if (typeof s !== 'object' || s == null) return false;
		const { width, points } = s as Record<string, unknown>;
		if (width !== 0 && !(PEN_WIDTHS as readonly unknown[]).includes(width)) return false;
		if (!Array.isArray(points) || points.length < (width === 0 ? 3 : 1)) return false;
		total += points.length;
		if (total > SKETCH_MAX_POINTS) return false;
		for (const p of points) {
			if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) return false;
			if (p[0] < 0 || p[0] > BOARD_W || p[1] < 0 || p[1] > BOARD_H) return false;
		}
	}
	return true;
}

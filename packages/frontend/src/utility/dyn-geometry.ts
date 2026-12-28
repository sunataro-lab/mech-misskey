/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の形の計算と当たり判定（Mech-Misskey で追加）。
// 時間を進める計算（dyn-solver.ts）が使うので、端末ごとに最後の 1 桁が違いうる Math.sin などを使わない（+ − × ÷ と平方根だけ）。
// 慣性モーメント・分離軸・クリッピングは教科書の標準の式。原典とは突き合わせていない

import type { DynShape, Vec } from '@/utility/dyn-model.js';

//#region 向き

/** 0 に近い角度の cos・sin（テイラー展開。|a| ≤ π/4 で倍精度の丸めまで） */
function smallRotation(a: number): Vec {
	const q = a * a;
	const c = 1 - q / 2 * (1 - q / 12 * (1 - q / 30 * (1 - q / 56 * (1 - q / 90 * (1 - q / 132 * (1 - q / 182 * (1 - q / 240)))))));
	const s = a * (1 - q / 6 * (1 - q / 20 * (1 - q / 42 * (1 - q / 72 * (1 - q / 110 * (1 - q / 156 * (1 - q / 210)))))));
	return [c, s];
}

/** 角度 [rad] → 向き (cos, sin)。画面で角度を入れたときに使う。端末によらず同じ値になる */
export function dynRotation(angle: number): Vec {
	const quarter = Math.round(angle / (Math.PI / 2));
	const [c, s] = smallRotation(angle - quarter * (Math.PI / 2));
	const k = 1 / Math.sqrt(c * c + s * s);
	switch (((quarter % 4) + 4) % 4) {
		case 0: return [c * k, s * k];
		case 1: return [-s * k, c * k];
		case 2: return [-c * k, -s * k];
		default: return [s * k, -c * k];
	}
}

/** 向き (c, s) を角度 a だけ回す。1 ステップの回転（0.4 rad くらいまで）用 */
export function rotateBy(c: number, s: number, a: number): Vec {
	const [dc, ds] = smallRotation(a);
	const nc = c * dc - s * ds;
	const ns = s * dc + c * ds;
	const k = 1 / Math.sqrt(nc * nc + ns * ns);
	return [nc * k, ns * k];
}

/** 向き (c, s) の角度 [rad]（−π〜π）。表示用。計算には使わない */
export function dynAngle(c: number, s: number): number {
	return Math.atan2(s, c);
}

//#endregion

//#region 形

export function boxPoints(w: number, h: number): Vec[] {
	return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
}

/** 円は null。長方形と多角形は、反時計回りの頂点（物体の中の座標） */
export function shapePoints(shape: DynShape): Vec[] | null {
	switch (shape.kind) {
		case 'circle': return null;
		case 'box': return boxPoints(shape.w, shape.h);
		case 'poly': return shape.pts;
	}
}

/** 多角形の面積（反時計回りが正）・重心・重心まわりの断面二次極モーメント */
export function polygonProps(pts: readonly Vec[]): { area: number; x: number; y: number; polar: number } {
	// 最初の頂点を基準にして、原点から遠い多角形での桁落ちを避ける
	const [ox, oy] = pts[0] ?? [0, 0];
	let area2 = 0;
	let sx = 0;
	let sy = 0;
	let sj = 0;
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % pts.length];
		const px = p[0] - ox;
		const py = p[1] - oy;
		const qx = q[0] - ox;
		const qy = q[1] - oy;
		const cross = px * qy - qx * py;
		area2 += cross;
		sx += cross * (px + qx);
		sy += cross * (py + qy);
		sj += cross * (px * px + px * qx + qx * qx + py * py + py * qy + qy * qy);
	}
	const area = area2 / 2;
	const gx = area2 === 0 ? 0 : sx / (3 * area2);
	const gy = area2 === 0 ? 0 : sy / (3 * area2);
	return { area, x: ox + gx, y: oy + gy, polar: sj / 12 - area * (gx * gx + gy * gy) };
}

/** 面積 [m²] */
export function shapeArea(shape: DynShape): number {
	if (shape.kind === 'circle') return Math.PI * shape.r * shape.r;
	if (shape.kind === 'box') return shape.w * shape.h;
	return polygonProps(shape.pts).area;
}

/** 重心まわりの慣性モーメント [kg·m²]（一様な板） */
export function shapeInertia(shape: DynShape, m: number): number {
	if (shape.kind === 'circle') return m * shape.r * shape.r / 2;
	if (shape.kind === 'box') return m * (shape.w * shape.w + shape.h * shape.h) / 12;
	const p = polygonProps(shape.pts);
	return m * p.polar / p.area;
}

/** いちばん薄い向きの厚みの半分 [m]（円は半径） */
export function shapeHalfThickness(shape: DynShape): number {
	const pts = shapePoints(shape);
	if (pts == null) return (shape as { r: number }).r;
	let thin = Infinity;
	for (let i = 0; i < pts.length; i++) {
		const [ax, ay] = pts[i];
		const [bx, by] = pts[(i + 1) % pts.length];
		const ex = bx - ax;
		const ey = by - ay;
		const len = Math.sqrt(ex * ex + ey * ey);
		let depth = 0;
		for (const [px, py] of pts) depth = Math.max(depth, (ex * (py - ay) - ey * (px - ax)) / len);
		thin = Math.min(thin, depth);
	}
	return thin / 2;
}

/** 重心からいちばん遠い点までの距離 [m] */
export function shapeRadius(shape: DynShape): number {
	const pts = shapePoints(shape);
	if (pts == null) return (shape as { r: number }).r;
	let q = 0;
	for (const [x, y] of pts) q = Math.max(q, x * x + y * y);
	return Math.sqrt(q);
}

/**
 * 凸で反時計回りか。頂点の重なり・一直線に並んだ頂点・自分と交わる形も断る。
 * 曲がりは、隣の 2 辺の長さに比べて 1e-6 より大きいことを求める
 */
export function isConvexCcw(pts: readonly Vec[]): boolean {
	const n = pts.length;
	if (n < 3) return false;
	for (let i = 0; i < n; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % n];
		const c = pts[(i + 2) % n];
		const ex = b[0] - a[0];
		const ey = b[1] - a[1];
		const fx = c[0] - b[0];
		const fy = c[1] - b[1];
		const le = Math.sqrt(ex * ex + ey * ey);
		const lf = Math.sqrt(fx * fx + fy * fy);
		if (!(le > 0 && lf > 0) || !(ex * fy - ey * fx > 1e-6 * le * lf)) return false;
		// 角ごとの曲がりだけでは星形（2 周する形）が残るので、ほかの頂点が全部この辺の左にあることも見る
		for (let j = 2; j < n; j++) {
			const p = pts[(i + j) % n];
			if (!(ex * (p[1] - a[1]) - ey * (p[0] - a[0]) > 0)) return false;
		}
	}
	return true;
}

/**
 * 画面で打った点から、重心が原点の凸多角形を作る。x・y は元の座標での重心（物体の位置にする）。
 * へこんだ所は外側の形（凸包）にする。面積が無ければ null
 */
export function makePolygon(points: readonly Vec[]): { pts: Vec[]; x: number; y: number } | null {
	const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	if (sorted.length < 3) return null;
	const size = Math.max(sorted[sorted.length - 1][0] - sorted[0][0], ...sorted.map(p => Math.abs(p[1] - sorted[0][1])));
	// 一直線に近い点と重なった点は落とす（isConvexCcw で断られる形を作らない）
	const half = (list: Vec[]): Vec[] => {
		const out: Vec[] = [];
		for (const p of list) {
			while (out.length > 0) {
				const b = out[out.length - 1];
				const fx = p[0] - b[0];
				const fy = p[1] - b[1];
				const lf = Math.sqrt(fx * fx + fy * fy);
				if (lf <= 1e-6 * size) break;
				if (out.length === 1) break;
				const a = out[out.length - 2];
				const ex = b[0] - a[0];
				const ey = b[1] - a[1];
				if (ex * fy - ey * fx > 1e-5 * Math.sqrt(ex * ex + ey * ey) * lf) break;
				out.pop();
			}
			const last = out[out.length - 1];
			if (last == null || Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) > 1e-6 * size) out.push(p);
		}
		return out;
	};
	const lower = half(sorted);
	const upper = half(sorted.reverse());
	const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
	if (hull.length < 3) return null;
	const { area, x, y } = polygonProps(hull);
	if (!(area > 0)) return null;
	const pts = hull.map(([px, py]): Vec => [px - x, py - y]);
	return isConvexCcw(pts) ? { pts, x, y } : null;
}

/** 物体の中の座標 (x, y) が形の中か（pad だけ外側まで含む。指で選ぶとき用） */
export function shapeContains(shape: DynShape, x: number, y: number, pad = 0): boolean {
	const pts = shapePoints(shape);
	if (pts == null) {
		const r = (shape as { r: number }).r + pad;
		return x * x + y * y <= r * r;
	}
	for (let i = 0; i < pts.length; i++) {
		const [ax, ay] = pts[i];
		const [bx, by] = pts[(i + 1) % pts.length];
		const ex = bx - ax;
		const ey = by - ay;
		if (ex * (y - ay) - ey * (x - ax) < -pad * Math.sqrt(ex * ex + ey * ey)) return false;
	}
	return true;
}

//#endregion

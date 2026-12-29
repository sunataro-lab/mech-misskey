/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3D の図（MkMech3dView）の形と、斜めから見た正射影の計算（Mech-Misskey で追加。mech.12）。Z が上

export type Vec3 = [number, number, number];

export type View3dLine = {
	pts: Vec3[];
	/** 線の見た目（MkMech3dView の style のクラス名） */
	cls: 'muted' | 'c0' | 'c1' | 'c2' | 'c3' | 'tension' | 'compression';
	/** 線の太さ [px]。省略時はクラスの太さ */
	width?: number;
};

export type View3dPoint = { p: Vec3; kind: 'fix' | 'pin' | 'node' };

/** 荷重の矢印: p に向かって d の向きで刺さる */
export type View3dArrow = { p: Vec3; d: Vec3 };

/**
 * 向きだけの回転。yaw は Z まわり、pitch は見下ろす角 [°]。
 * 戻り値は画面の右・上・奥（奥が正）
 */
export function rotateView(v: Vec3, yawDeg: number, pitchDeg: number): Vec3 {
	const ps = yawDeg * Math.PI / 180;
	const ph = pitchDeg * Math.PI / 180;
	const x = Math.cos(ps) * v[0] - Math.sin(ps) * v[1];
	const y1 = Math.sin(ps) * v[0] + Math.cos(ps) * v[1];
	return [x, v[2] * Math.cos(ph) + y1 * Math.sin(ph), y1 * Math.cos(ph) - v[2] * Math.sin(ph)];
}

/** 点の集まりを囲む球（箱の真ん中と、そこからいちばん遠い点までの距離）。空なら原点と 1 */
export function boundingSphere(pts: Vec3[]): { c: Vec3; r: number } {
	if (pts.length === 0) return { c: [0, 0, 0], r: 1 };
	const lo: Vec3 = [Infinity, Infinity, Infinity];
	const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (const p of pts) {
		for (let k = 0; k < 3; k++) {
			lo[k] = Math.min(lo[k], p[k]);
			hi[k] = Math.max(hi[k], p[k]);
		}
	}
	const c: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
	let r = 0;
	for (const p of pts) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
	return { c, r: r > 0 ? r : 1 };
}

/** 上下に回せる角の上限 [°]（真上・真下の手前） */
export const VIEW3D_PITCH_MAX = 89;

/** yaw を -180〜180 に回し、pitch を ±VIEW3D_PITCH_MAX に収める */
export function clampAngles(yawDeg: number, pitchDeg: number): [number, number] {
	return [((yawDeg + 180) % 360 + 360) % 360 - 180, Math.max(-VIEW3D_PITCH_MAX, Math.min(VIEW3D_PITCH_MAX, pitchDeg))];
}

/**
 * 前後を交点で比べる線分の数の上限。組ごとに比べるので、多いと描き直しのたびに重くなる
 * （G コードの図は 1 秒に 20 回まで描き直す）。超えたら平均の奥行きだけで並べる
 */
export const VIEW3D_MAX_CROSS_SEGMENTS = 1200;

/** 交わる所の奥行きの差がこれ以下なら、つながっている（同じ節点を通る）とみなす [px] */
const DEPTH_EPS = 1e-3;

type Box = { x0: number; y0: number; x1: number; y1: number };

function boxOf(pts: Vec3[]): Box {
	const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
	for (const [x, y] of pts) {
		b.x0 = Math.min(b.x0, x);
		b.y0 = Math.min(b.y0, y);
		b.x1 = Math.max(b.x1, x);
		b.y1 = Math.max(b.y1, y);
	}
	return b;
}

function apart(a: Box, b: Box): boolean {
	return a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0;
}

/** 画面で交わる所の奥行きの差 a − b（正なら a が奥）。いくつもの所で交わるときは差の大きい所で決める。交わらなければ 0 */
function depthGap(a: Vec3[], b: Vec3[], boxB: Box): number {
	let gap = 0;
	for (let i = 0; i + 1 < a.length; i++) {
		const p = a[i];
		const q = a[i + 1];
		if (Math.max(p[0], q[0]) < boxB.x0 || Math.min(p[0], q[0]) > boxB.x1 || Math.max(p[1], q[1]) < boxB.y0 || Math.min(p[1], q[1]) > boxB.y1) continue;
		const rx = q[0] - p[0];
		const ry = q[1] - p[1];
		for (let j = 0; j + 1 < b.length; j++) {
			const c = b[j];
			const d = b[j + 1];
			const sx = d[0] - c[0];
			const sy = d[1] - c[1];
			const den = rx * sy - ry * sx;
			// 画面で平行な線は 1 点で交わらない
			if (den * den <= 1e-18 * (rx * rx + ry * ry) * (sx * sx + sy * sy)) continue;
			const t = ((c[0] - p[0]) * sy - (c[1] - p[1]) * sx) / den;
			const u = ((c[0] - p[0]) * ry - (c[1] - p[1]) * rx) / den;
			if (!(t >= 0 && t <= 1 && u >= 0 && u <= 1)) continue;
			const g = (p[2] + t * (q[2] - p[2])) - (c[2] + u * (d[2] - c[2]));
			if (Math.abs(g) > Math.abs(gap)) gap = g;
		}
	}
	return Math.abs(gap) > DEPTH_EPS ? gap : 0;
}

/**
 * 線を描く順（奥が先）を番号で返す。点は画面の [x, y, 奥行き]（奥が正。3 つとも px）。
 * 画面で交わる組は、交わる所で奥にあるほうを必ず先にする。ほかは平均の奥行きの順。
 * 三すくみで前後が決まらない線は、平均の奥行きの順に戻す
 */
export function drawOrder(lines: Vec3[][]): number[] {
	const n = lines.length;
	const mean = lines.map(l => l.reduce((a, p) => a + p[2], 0) / Math.max(1, l.length));
	const byMean = lines.map((_, i) => i).sort((a, b) => mean[b] - mean[a]);
	const segments = lines.reduce((a, l) => a + Math.max(0, l.length - 1), 0);
	if (segments > VIEW3D_MAX_CROSS_SEGMENTS) return byMean;

	const boxes = lines.map(boxOf);
	/** i より後に描く線 */
	const after: number[][] = lines.map(() => []);
	/** i より先に描く線のうち、まだ描いていない数 */
	const waiting = new Array<number>(n).fill(0);
	for (let i = 1; i < n; i++) {
		for (let j = 0; j < i; j++) {
			if (apart(boxes[i], boxes[j])) continue;
			const gap = depthGap(lines[i], lines[j], boxes[j]);
			if (gap === 0) continue;
			const [far, near] = gap > 0 ? [i, j] : [j, i];
			after[far].push(near);
			waiting[near]++;
		}
	}

	const rest = byMean;
	const order: number[] = [];
	while (rest.length > 0) {
		const k = Math.max(0, rest.findIndex(i => waiting[i] === 0));
		const [i] = rest.splice(k, 1);
		order.push(i);
		for (const j of after[i]) waiting[j]--;
	}
	return order;
}

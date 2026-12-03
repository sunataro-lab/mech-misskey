/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// NACA 4 桁の翼型（Mech-Misskey で追加。MFM の $[naca 2412]）
// 翼弦の長さを 1 とした座標で、前縁が (0, 0)、後縁が (1, 0)。y は上が正。

export type Point = [number, number];

export type Naca4Params = {
	/** 最大キャンバー（翼弦に対する比。2412 なら 0.02） */
	m: number;
	/** 最大キャンバーの位置（翼弦に対する比。2412 なら 0.4） */
	p: number;
	/** 最大厚み（翼弦に対する比。2412 なら 0.12） */
	t: number;
};

export type Naca4Shape = {
	/** 上面（前縁 → 後縁） */
	upper: Point[];
	/** 下面（前縁 → 後縁） */
	lower: Point[];
	/** キャンバー線（前縁 → 後縁） */
	camber: Point[];
};

/** `2412` → { m: 0.02, p: 0.4, t: 0.12 }。4 桁の数字でなければ null */
export function naca4Params(code: string): Naca4Params | null {
	if (!/^[0-9]{4}$/.test(code)) return null;
	const m = Number(code[0]) / 100;
	const p = Number(code[1]) / 10;
	const t = Number(code.slice(2)) / 100;
	if (m > 0 && p === 0) return null;
	if (t === 0) return null;
	return { m, p, t };
}

/** 厚みの分布（翼弦線から片側の厚み）。後縁を閉じる係数 −0.1036 を使う */
export function naca4Thickness(x: number, t: number): number {
	return 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);
}

/** キャンバー線の高さと傾き */
export function naca4Camber(x: number, m: number, p: number): { yc: number, slope: number } {
	if (m === 0 || p === 0) return { yc: 0, slope: 0 };
	if (x < p) {
		return {
			yc: (m / p ** 2) * (2 * p * x - x ** 2),
			slope: (2 * m / p ** 2) * (p - x),
		};
	}
	return {
		yc: (m / (1 - p) ** 2) * ((1 - 2 * p) + 2 * p * x - x ** 2),
		slope: (2 * m / (1 - p) ** 2) * (p - x),
	};
}

/** 翼型の形。点は余弦の間隔（前縁と後縁の近くを細かく）で `points` 個ずつ */
export function naca4Shape(params: Naca4Params, points = 80): Naca4Shape {
	const upper: Point[] = [];
	const lower: Point[] = [];
	const camber: Point[] = [];
	for (let i = 0; i < points; i++) {
		const x = (1 - Math.cos(Math.PI * i / (points - 1))) / 2;
		const yt = naca4Thickness(x, params.t);
		const { yc, slope } = naca4Camber(x, params.m, params.p);
		const theta = Math.atan(slope);
		upper.push([x - yt * Math.sin(theta), yc + yt * Math.cos(theta)]);
		lower.push([x + yt * Math.sin(theta), yc - yt * Math.cos(theta)]);
		camber.push([x, yc]);
	}
	return { upper, lower, camber };
}

/**
 * SVG の path の d 属性。翼弦を `width` に引き伸ばし、y を反転して `originY` を翼弦線にする。
 * closed なら上面の後縁 → 前縁 → 下面の後縁の順に一周する。
 */
export function toSvgPath(points: Point[], width: number, originX: number, originY: number, closedWith?: Point[]): string {
	const fmt = (n: number) => n.toFixed(2);
	const xy = ([x, y]: Point) => `${fmt(originX + x * width)},${fmt(originY - y * width)}`;
	if (closedWith == null) {
		return 'M' + points.map(xy).join(' L');
	}
	const loop = [...points].reverse().concat(closedWith.slice(1));
	return 'M' + loop.map(xy).join(' L') + ' Z';
}

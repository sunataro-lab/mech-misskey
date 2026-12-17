/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[gear m2 z20 z40] の、インボリュート平歯車の寸法と歯形（Mech-Misskey で追加）。
// 並歯（歯末のたけ 1m、歯元のたけ 1.25m）。転位したときの歯先円は m(z + 2 + 2x) のまま（歯先の短縮はしない）。
// 歯車の砂場（mech.5 の予定）でも、歯形はここを使う。

export type GearParams = {
	/** モジュール [mm] */
	module: number;
	/** 歯数（1 枚なら 1 つ、かみ合う 2 枚なら 2 つ） */
	teeth: number[];
	/** 圧力角 [°] */
	pressureAngle: number;
	/** 転位係数（歯数と同じ数） */
	shift: number[];
};

export const GEAR_LIMITS = {
	module: [0.05, 100],
	teeth: [6, 300],
	pressureAngle: [10, 30],
	shift: [-1, 1.5],
} as const;

/** インボリュート関数 inv α = tan α − α */
export function inv(a: number): number {
	return Math.tan(a) - a;
}

/** inv α = v となる α（ニュートン法） */
export function invInverse(v: number): number {
	let a = Math.cbrt(3 * v); // 小さい α での近似 inv α ≈ α³/3
	for (let i = 0; i < 30; i++) {
		const f = inv(a) - v;
		const df = Math.tan(a) ** 2;
		if (df === 0) break;
		const next = a - f / df;
		if (!Number.isFinite(next)) break;
		if (Math.abs(next - a) < 1e-14) return next;
		a = Math.min(Math.max(next, 1e-6), Math.PI / 2 - 1e-6);
	}
	return a;
}

const NUM = /^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/;

function inRange(v: number, [lo, hi]: readonly [number, number]): boolean {
	return Number.isFinite(v) && v >= lo && v <= hi;
}

/**
 * `$[gear …]` の中身。読めなければ null。
 * `m2 z20`（1 枚）、`m2 z20 z40`（かみ合う 2 枚）。`m=2` `z=20` とも書ける。`pa=20` で圧力角、`x=0.3`（2 枚なら `x=0.3,-0.3`）で転位係数。
 */
export function parseGear(text: string): GearParams | null {
	const tokens = text.trim().split(/\s+/).filter(t => t !== '');
	if (tokens.length === 0 || tokens.length > 6) return null;
	let module: number | null = null;
	const teeth: number[] = [];
	let pressureAngle: number | null = null;
	let shift: number[] | null = null;

	for (const token of tokens) {
		const m = /^([a-z]+)=?(.+)$/i.exec(token);
		if (m == null) return null;
		const key = m[1].toLowerCase();
		const raw = m[2];
		if (key === 'm') {
			if (module != null || !NUM.test(raw)) return null;
			module = Number(raw);
		} else if (key === 'z') {
			if (!/^[0-9]{1,3}$/.test(raw)) return null;
			teeth.push(Number(raw));
		} else if (key === 'pa' && token.includes('=')) {
			if (pressureAngle != null || !NUM.test(raw)) return null;
			pressureAngle = Number(raw);
		} else if (key === 'x' && token.includes('=')) {
			if (shift != null) return null;
			const parts = raw.split(',');
			if (!parts.every(p => NUM.test(p))) return null;
			shift = parts.map(Number);
		} else {
			return null;
		}
	}

	if (module == null || teeth.length === 0 || teeth.length > 2) return null;
	pressureAngle ??= 20;
	shift ??= teeth.map(() => 0);
	if (shift.length === 1 && teeth.length === 2) shift = [shift[0], 0];
	if (shift.length !== teeth.length) return null;
	if (!inRange(module, GEAR_LIMITS.module) || !inRange(pressureAngle, GEAR_LIMITS.pressureAngle)) return null;
	if (!teeth.every(z => inRange(z, GEAR_LIMITS.teeth)) || !shift.every(x => inRange(x, GEAR_LIMITS.shift))) return null;
	return { module, teeth, pressureAngle, shift };
}

export type GearDims = {
	z: number;
	x: number;
	/** ピッチ円の直径 */
	d: number;
	/** 歯先円の直径 */
	da: number;
	/** 歯底円の直径 */
	df: number;
	/** 基礎円の直径 */
	db: number;
	/** ピッチ円の上の歯厚 */
	s: number;
	/** 歯先の歯厚（0 以下ならとがっている） */
	sa: number;
	/** 切り下げが起きる歯数か（z < 2(1 − x)/sin²α） */
	undercut: boolean;
};

export type GearPair = {
	/** 中心距離 */
	a: number;
	/** かみ合い圧力角 [°] */
	operatingAngle: number;
	/** 速比 z2/z1 */
	ratio: number;
	/** かみ合い率 */
	contactRatio: number;
	/**
	 * 頂げき [mm]: [歯車 1 の歯先と歯車 2 の歯底, 歯車 2 の歯先と歯車 1 の歯底]。c = a − da/2 − df/2（相手）。
	 * 歯先を短くしない（da = m(z + 2 + 2x)）ので、転位の和が正で中心距離が広がると、標準の 0.25m より小さくなり、負にもなる
	 */
	clearance: [number, number];
};

export type GearResult = {
	params: GearParams;
	/** ピッチ（円ピッチ）πm */
	pitch: number;
	gears: GearDims[];
	pair: GearPair | null;
	/** 2 枚の転位の組でかみ合いが成り立たない（inv αw ≤ 0）。このときは pair を出さない */
	noMesh: boolean;
};

/** 歯先の歯厚 [mm] */
function tipThickness(z: number, m: number, alpha: number, x: number): number {
	const r = m * z / 2;
	const rb = r * Math.cos(alpha);
	const ra = m * (z + 2 + 2 * x) / 2;
	const s = m * (Math.PI / 2 + 2 * x * Math.tan(alpha));
	const aa = Math.acos(Math.min(1, rb / ra));
	return 2 * ra * (s / (2 * r) + inv(alpha) - inv(aa));
}

export function gearDims(params: GearParams): GearResult {
	const m = params.module;
	const alpha = params.pressureAngle * Math.PI / 180;
	const gears = params.teeth.map((z, i): GearDims => {
		const x = params.shift[i];
		const d = m * z;
		return {
			z,
			x,
			d,
			da: m * (z + 2 + 2 * x),
			df: m * (z - 2.5 + 2 * x),
			db: d * Math.cos(alpha),
			s: m * (Math.PI / 2 + 2 * x * Math.tan(alpha)),
			sa: tipThickness(z, m, alpha, x),
			undercut: z < 2 * (1 - x) / Math.sin(alpha) ** 2 - 1e-9,
		};
	});

	let pair: GearPair | null = null;
	if (gears.length === 2) {
		const [g1, g2] = gears;
		const zs = g1.z + g2.z;
		// かみ合い圧力角: inv αw = 2 tan α (x1 + x2) / (z1 + z2) + inv α。
		// inv αw ≤ 0 なら、その組はかみ合わない（負の転位が大きすぎる）ので、寸法を出さない
		const invW = 2 * Math.tan(alpha) * (g1.x + g2.x) / zs + inv(alpha);
		if (!(invW > 0)) return { params, pitch: Math.PI * m, gears, pair: null, noMesh: true };
		const alphaW = invInverse(invW);
		const a = (zs * m / 2) * Math.cos(alpha) / Math.cos(alphaW);
		const contact = (Math.sqrt((g1.da / 2) ** 2 - (g1.db / 2) ** 2) + Math.sqrt((g2.da / 2) ** 2 - (g2.db / 2) ** 2) - a * Math.sin(alphaW))
			/ (Math.PI * m * Math.cos(alpha));
		const clearance: [number, number] = [a - g1.da / 2 - g2.df / 2, a - g2.da / 2 - g1.df / 2];
		pair = { a, operatingAngle: alphaW * 180 / Math.PI, ratio: g2.z / g1.z, contactRatio: contact, clearance };
	}
	return { params, pitch: Math.PI * m, gears, pair, noMesh: false };
}

/**
 * 歯車 1 枚の輪郭の SVG の path（中心が原点、y は下向き、1 = 1 mm）。
 * rotation [rad] だけ反時計回り（画面では y が下向きなので時計回りに見える向きに注意）に回す。歯の中心線が角度 rotation にくる。
 */
export function gearOutlinePath(z: number, m: number, pressureAngleDeg: number, x: number, rotation = 0, flankSamples = 8): string {
	const alpha = pressureAngleDeg * Math.PI / 180;
	const r = m * z / 2;
	const rb = r * Math.cos(alpha);
	const ra = m * (z + 2 + 2 * x) / 2;
	const rf = Math.max(m * (z - 2.5 + 2 * x) / 2, m * 0.5);
	const s = m * (Math.PI / 2 + 2 * x * Math.tan(alpha));
	const halfPitch = s / (2 * r) + inv(alpha);
	// 半径 rr での歯の半分の角度（インボリュートの上）
	const half = (rr: number) => halfPitch - inv(Math.acos(Math.min(1, rb / rr)));

	const rStart = Math.max(rb, rf);
	// 歯先がとがるなら、とがる半径で止める
	let rTop = ra;
	if (half(ra) <= 0) {
		let lo = rStart;
		let hi = ra;
		for (let i = 0; i < 40; i++) {
			const mid = (lo + hi) / 2;
			if (half(mid) > 0) lo = mid; else hi = mid;
		}
		rTop = lo;
	}
	const startHalf = half(rStart);
	const pitchAngle = 2 * Math.PI / z;
	const pt = (rr: number, th: number) => `${(rr * Math.cos(th)).toFixed(4)} ${(-rr * Math.sin(th)).toFixed(4)}`;

	const parts: string[] = [];
	for (let k = 0; k < z; k++) {
		const c = rotation + k * pitchAngle;
		// 歯元（歯底円から基礎円までは半径の向きの線）
		parts.push(`${k === 0 ? 'M' : 'L'} ${pt(rf, c - startHalf)}`);
		// 片側の歯面（歯元から歯先へ）
		for (let i = 0; i <= flankSamples; i++) {
			const rr = rStart + (rTop - rStart) * (i / flankSamples);
			parts.push(`L ${pt(rr, c - half(rr))}`);
		}
		// 歯先の円弧
		const tipHalf = Math.max(half(rTop), 0);
		parts.push(`A ${rTop.toFixed(4)} ${rTop.toFixed(4)} 0 0 0 ${pt(rTop, c + tipHalf)}`);
		// 反対側の歯面（歯先から歯元へ）
		for (let i = flankSamples; i >= 0; i--) {
			const rr = rStart + (rTop - rStart) * (i / flankSamples);
			parts.push(`L ${pt(rr, c + half(rr))}`);
		}
		parts.push(`L ${pt(rf, c + startHalf)}`);
		// 次の歯までの歯底の円弧
		parts.push(`A ${rf.toFixed(4)} ${rf.toFixed(4)} 0 0 0 ${pt(rf, c + pitchAngle - startHalf)}`);
	}
	parts.push('Z');
	return parts.join(' ');
}

/** 寸法の表示（小数 3 桁まで、末尾の 0 は落とす） */
export function formatMm(v: number): string {
	return String(Number(v.toFixed(3)));
}

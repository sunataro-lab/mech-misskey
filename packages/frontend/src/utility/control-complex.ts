/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 複素平面に描く制御の図（$[nyquist …] ナイキスト線図・$[pzmap …] 極・零点の配置）の計算（Mech-Misskey で追加）

import type { Complex, TransferFunction } from '@/utility/control.js';
import { addPoly, evalPolyComplex, formatNumber, polyRoots } from '@/utility/control.js';

/** 根が虚軸の上にあるとみなす幅（根の大きさに比べて） */
const AXIS_TOL = 1e-7;
/** 原点のそばの根を同じ群と見る幅の下限（いちばん大きい根に比べて） */
const ORIGIN_WIDTH = 1e-7;
/** 原点のそばの群の実部・虚部を 0 と見る幅の、もとにする大きさの下限（いちばん大きい根に比べて） */
const ORIGIN_SCALE = 1e-3;

export type RootSide = 'left' | 'axis' | 'right';

export function rootSide([re, im]: Complex): RootSide {
	const tol = AXIS_TOL * Math.max(1, Math.hypot(re, im));
	if (re < -tol) return 'left';
	if (re > tol) return 'right';
	return 'axis';
}

function countSides(roots: Complex[]): Record<RootSide, number> {
	const c = { left: 0, axis: 0, right: 0 };
	for (const r of roots) c[rootSide(r)]++;
	return c;
}

//#region ナイキスト線図

export type NyquistResult = {
	/** ω が正の側（10^lo から 10^hi まで）の G(jω) */
	points: Complex[];
	/** 開ループの極のうち右半面にあるもの（P）と、虚軸の上にあるもの */
	openRight: number;
	openAxis: number;
	/** 単位フィードバックの閉ループの極のうち右半面にあるもの（Z）と、虚軸の上にあるもの */
	closedRight: number;
	closedAxis: number;
	/** 閉ループの極に、虚軸の上の重根がある（あれば不安定） */
	closedAxisRepeated: boolean;
	/** −1 を時計回りに囲む回数 N = Z − P（ナイキストの安定判別。虚軸の上の極は右に避けて回る） */
	encirclements: number;
};

export function nyquist(tf: TransferFunction, decades: [number, number], samples = 600): NyquistResult {
	const [lo, hi] = decades;
	const points: Complex[] = [];
	for (let i = 0; i < samples; i++) {
		const w = 10 ** (lo + (hi - lo) * i / (samples - 1));
		points.push(evalTf(tf, w));
	}
	const openSides = countSides(polyRoots(tf.den));
	const closed = countSides(polyRoots(addPoly(tf.den, tf.num)));
	return {
		points,
		openRight: openSides.right,
		openAxis: openSides.axis,
		closedRight: closed.right,
		closedAxis: closed.axis,
		closedAxisRepeated: hasRepeatedAxisRoot(polyRoots(addPoly(tf.den, tf.num))),
		encirclements: closed.right - openSides.right,
	};
}

function evalTf(tf: TransferFunction, w: number): Complex {
	const [nr, ni] = evalPolyComplex(tf.num, [0, w]);
	const [dr, di] = evalPolyComplex(tf.den, [0, w]);
	const d = dr * dr + di * di;
	if (d === 0) return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
	return [(nr * dr + ni * di) / d, (ni * dr - nr * di) / d];
}

export type PlaneBounds = { x: [number, number]; y: [number, number] };

/**
 * ナイキスト線図を見る範囲。原点と −1 は必ず入れる。
 * 虚軸の上の極の近くで |G| が大きくなる分は、|G| の中央値の 4 倍（少なくとも 1.5）で切る（はみ出た線は枠で隠れる）。
 */
export function nyquistBounds(points: Complex[]): PlaneBounds {
	const mags = points.map(([r, i]) => Math.hypot(r, i)).filter(Number.isFinite).sort((a, b) => a - b);
	const median = mags.length > 0 ? mags[Math.floor(mags.length / 2)] : 1;
	const maxMag = mags.length > 0 ? mags[mags.length - 1] : 1;
	const limit = Math.max(1.5, Math.min(maxMag, 4 * median));
	let xMin = -1;
	let xMax = 0;
	let yMax = 0;
	for (const [r, i] of points) {
		if (!(Math.hypot(r, i) <= limit * 1.0001)) continue;
		xMin = Math.min(xMin, r);
		xMax = Math.max(xMax, r);
		yMax = Math.max(yMax, Math.abs(i));
	}
	const pad = 0.1 * Math.max(xMax - xMin, 2 * yMax, 1);
	return { x: [xMin - pad, xMax + pad], y: [-yMax - pad, yMax + pad] };
}

//#endregion

//#region 極・零点

export type PoleZeroEntry = {
	re: number;
	/** 虚部の大きさ（共役の組は 1 つにまとめる） */
	im: number;
	/** 共役の組なら 2、実数の根なら 1。同じ値の重根はまとめて数える */
	count: number;
	side: RootSide;
	/** 複素の組の減衰係数 ζ と固有角周波数 ωn（実数の根なら null） */
	zeta: number | null;
	wn: number | null;
};

/**
 * 根を、共役の組と重根をまとめて並べる（実部の大きい順）。
 * 重根は数値の計算で少しずれた根に割れる（3 重根なら 1e-5 ほど。共役にもならない）ので、
 * 近い根（その根の大きさの 1e-3 以内）を先に 1 つの群に集め、群の平均（重根の値はこちらのほうが正確）で表す。
 * まとめる幅は根ごとの大きさで決める（いちばん大きい根で決めると、−1 と −1.05 のような離れた小さい根を重根と見る）。
 * 虚部・実部を 0 と見る幅も、群の大きさで決める（いちばん大きい根で決めると、−10000 があるときの −0.005 を 0 と見る）
 */
export function groupRoots(roots: Complex[]): PoleZeroEntry[] {
	const scale = rootScale(roots);
	const tolOf = (re: number, im: number) => 1e-6 * Math.max(Math.hypot(re, im), ORIGIN_SCALE * scale);
	const clusters: { members: Complex[]; re: number; im: number }[] = [];
	for (const root of roots) {
		const c = clusters.find(k => Math.hypot(k.re - root[0], k.im - root[1]) < nearWidth(root, [k.re, k.im], scale, 1e-3));
		if (c == null) {
			clusters.push({ members: [root], re: root[0], im: root[1] });
			continue;
		}
		c.members.push(root);
		c.re = c.members.reduce((s, m) => s + m[0], 0) / c.members.length;
		c.im = c.members.reduce((s, m) => s + m[1], 0) / c.members.length;
	}
	const list: PoleZeroEntry[] = [];
	for (const c of clusters) {
		const tol = tolOf(c.re, c.im);
		// 共役の負の側の群は、正の側の群で 2 つずつ数える
		if (c.im < -tol) continue;
		const isComplex = c.im > tol;
		const re = Math.abs(c.re) < tol ? 0 : c.re;
		const im = isComplex ? c.im : 0;
		const wn = Math.hypot(re, im);
		list.push({
			re,
			im,
			count: isComplex ? 2 * c.members.length : c.members.length,
			side: rootSide([re, im]),
			zeta: isComplex && wn > 0 ? -re / wn : null,
			wn: isComplex ? wn : null,
		});
	}
	return list.sort((a, b) => b.re - a.re || a.im - b.im);
}

/** 根の表示（`-1 ± 3j`、`-2`） */
export function formatRoot(entry: PoleZeroEntry): string {
	const re = formatNumber(entry.re);
	return entry.im === 0 ? re : `${entry.re === 0 ? '' : `${re} `}± ${formatNumber(entry.im)}j`;
}

export type PzResult = {
	poles: Complex[];
	zeros: Complex[];
	poleGroups: PoleZeroEntry[];
	zeroGroups: PoleZeroEntry[];
	/** 極の位置で決まる安定性: 全部が左半面なら stable、虚軸の上にあり右半面に無ければ marginal */
	stability: 'stable' | 'marginal' | 'unstable';
	bounds: PlaneBounds;
};

/**
 * 虚軸の上に重根があるか。重根は数値の計算で少しずれた根に割れるので、groupRoots でまとめた群で見る。
 * 実数の根の群は count が重複度、複素の組の群は count / 2 が重複度
 */
export function hasRepeatedAxisRoot(roots: Complex[]): boolean {
	const scale = rootScale(roots);
	// 群にまとめる幅（1e-3）は広いので、近いだけの別々の単根（s² + 1 と s² + 1.001 の根など）も 1 つの群に入る。
	// 重根の割れは 3 重根でも 1e-5 ほどなので、群の中の広がりが 1e-4 以内のものだけを重根と見る（幅は根の大きさから）
	return groupRoots(roots).some(g => {
		if (g.side !== 'axis' || (g.im === 0 ? g.count <= 1 : g.count <= 2)) return false;
		const center: Complex = [g.re, g.im];
		const members = roots.filter(r => Math.hypot(r[0] - g.re, r[1] - g.im) < nearWidth(r, center, scale, 1e-3));
		return members.every(r => Math.hypot(r[0] - g.re, r[1] - g.im) < nearWidth(r, center, scale, 1e-4));
	});
}

/** 根の大きさの目安（いちばん大きい根。1 より小さくはしない） */
function rootScale(roots: Complex[]): number {
	return Math.max(1, ...roots.map(([r, i]) => Math.hypot(r, i)));
}

/**
 * 2 つの根を同じ群と見る幅: 大きい方の根の大きさ × rel。原点のそばの根は、全体の大きさの 1e-7 を下限にする
 * （0 の重根は割れたあとの大きさが 0 にならないため。2 重根の割れは全体の大きさの 1e-8 ほど）。
 * 下限を rel によらない幅にするのは、群の中の広がり（rel = 1e-4）の下限を前と同じ 1e-7 に保ち、
 * 群にまとめる幅（rel = 1e-3）の下限だけを狭めるため（前は 1e-6 で、1e6 倍ほど離れた根（−0.005 と −0.01 と −10000）の
 * 小さい 2 つを 1 つにまとめていた）
 */
function nearWidth(a: Complex, b: Complex, scale: number, rel: number): number {
	return Math.max(rel * Math.max(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])), ORIGIN_WIDTH * scale);
}

export function poleZero(tf: TransferFunction): PzResult {
	const poles = polyRoots(tf.den);
	const zeros = polyRoots(tf.num);
	const sides = countSides(poles);
	// 虚軸の上の極が重根なら、応答が t や t·sin のように伸びるので不安定（単根なら安定限界）
	const stability = sides.right > 0 || hasRepeatedAxisRoot(poles) ? 'unstable' : sides.axis > 0 ? 'marginal' : 'stable';
	const all = [...poles, ...zeros];
	let xMin = 0;
	let xMax = 0;
	let yMax = 0;
	for (const [r, i] of all) {
		xMin = Math.min(xMin, r);
		xMax = Math.max(xMax, r);
		yMax = Math.max(yMax, Math.abs(i));
	}
	const span = Math.max(xMax - xMin, 2 * yMax, 1);
	const pad = 0.15 * span;
	return {
		poles,
		zeros,
		poleGroups: groupRoots(poles),
		zeroGroups: groupRoots(zeros),
		stability,
		bounds: { x: [xMin - pad, xMax + pad], y: [-yMax - pad, yMax + pad] },
	};
}

//#endregion

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 複素平面に描く制御の図（$[nyquist …] ナイキスト線図・$[pzmap …] 極・零点の配置）の計算（Mech-Misskey で追加）

import type { Complex, Poly, RootGroup, RootSide, Stability, TransferFunction } from '@/utility/control.js';
import { closedLoopPoles, evalPolyComplex, formatNumber, frequencySamples, groupPolyRoots, isRepeatedAxis, polyRoots, stabilityOf } from '@/utility/control.js';

/** 係数の分からない根（行列の固有値など）が虚軸の上にあるとみなす幅（根の大きさに比べて） */
const AXIS_TOL = 1e-7;

export type { RootSide };

export function rootSide([re, im]: Complex): RootSide {
	const tol = AXIS_TOL * Math.max(1, Math.hypot(re, im));
	if (re < -tol) return 'left';
	if (re > tol) return 'right';
	return 'axis';
}

/** 群ごとの側で数える（割れた重根の 1 つ 1 つで数えると、虚軸の上の重根が左右に散る） */
function countSides(groups: RootGroup[]): Record<RootSide, number> {
	const c = { left: 0, axis: 0, right: 0 };
	for (const g of groups) c[g.side] += g.count;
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
	/**
	 * −1 を時計回りに囲む回数 N = Z − P（ナイキストの安定判別。虚軸の上の極は右に避けて回る）。
	 * 閉ループの極が虚軸の上にあると線図が −1 を通り、囲む回数が決まらないので null
	 */
	encirclements: number | null;
};

export function nyquist(tf: TransferFunction, decades: [number, number], samples = 600): NyquistResult {
	const points = frequencySamples(tf, decades, samples).map(w => evalTf(tf, w));
	const openSides = countSides(groupPolyRoots(tf.den));
	const closedGroups = closedLoopPoles(tf);
	const closed = countSides(closedGroups);
	return {
		points,
		openRight: openSides.right,
		openAxis: openSides.axis,
		closedRight: closed.right,
		closedAxis: closed.axis,
		closedAxisRepeated: closedGroups.some(isRepeatedAxis),
		encirclements: closed.axis > 0 ? null : closed.right - openSides.right,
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

/** 虚部は大きさ（共役の組は 1 つにまとめる）。count は共役の組なら 2、実数の根なら 1 で、同じ値の重根はまとめて数える */
export type PoleZeroEntry = RootGroup & {
	/** 複素の組の減衰係数 ζ と固有角周波数 ωn（実数の根なら null） */
	zeta: number | null;
	wn: number | null;
};

/** 重根が割れる幅の目安に掛ける余裕 */
const SPLIT_MARGIN = 5;

/** m 重根が、倍精度の丸めの誤差 ε で割れる幅（根の大きさに対する割合）。ε の m 乗根ほど */
function splitWidth(m: number): number {
	return Math.max(1e-6, SPLIT_MARGIN * Number.EPSILON ** (1 / m));
}

type RootCluster = { re: number; im: number; count: number; radius: number };

function clusterOf(members: Complex[]): RootCluster {
	const re = members.reduce((s, m) => s + m[0], 0) / members.length;
	const im = members.reduce((s, m) => s + m[1], 0) / members.length;
	return { re, im, count: members.length, radius: Math.max(...members.map(m => Math.hypot(m[0] - re, m[1] - im))) };
}

/**
 * 重根の割れた根を群に集める。m 個の根が重心から splitWidth(m) × 重心の大きさ の中にあれば、m 重根が割れたものと見る。
 * 数の多い群から決める。幅は群ごとの大きさで決まるので、桁の違う大きい根があっても小さい根どうしはまとまらない
 */
function clusterRoots(roots: Complex[]): RootCluster[] {
	const clusters: RootCluster[] = [];
	let rest = roots;
	for (let m = roots.length; m > 1; m--) {
		for (let i = 0; i < rest.length && rest.length >= m;) {
			const [x, y] = rest[i];
			const near = [...rest].sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
			const c = clusterOf(near.slice(0, m));
			if (c.radius <= Math.max(splitWidth(m) * Math.hypot(c.re, c.im), AXIS_TOL)) {
				clusters.push(c);
				rest = near.slice(m);
				i = 0;
			} else {
				i++;
			}
		}
	}
	return [...clusters, ...rest.map(r => clusterOf([r]))];
}

function toEntry(g: RootGroup): PoleZeroEntry {
	const wn = Math.hypot(g.re, g.im);
	return { ...g, zeta: g.im > 0 ? 0 - g.re / wn : null, wn: g.im > 0 ? wn : null };
}

/**
 * 根を、共役の組と重根をまとめて並べる（実部の大きい順）。
 * 多項式の根なら、その係数 p も渡す（近いだけの別々の根と、割れた重根を係数で見分ける）。行列の固有値のように係数の無いものや、
 * 係数に丸めより大きい誤差のあるものは、根の散らばりだけで決める。
 * 重根は数値の計算で少しずれた根に割れる（共役にもならない）ので、先に群に集め、
 * 群の重心（重根の値はこちらのほうが正確）で表す。実数か、虚軸の上かは、重心のずれを群の広がりと比べて決める
 */
export function groupRoots(roots: Complex[], p?: Poly): PoleZeroEntry[] {
	if (p != null) return groupPolyRoots(p, roots).map(toEntry);
	const clusters = clusterRoots(roots).map((c) => {
		const tol = Math.max(AXIS_TOL * Math.max(1, Math.hypot(c.re, c.im)), c.radius / 2);
		return { ...c, re: Math.abs(c.re) <= tol ? 0 : c.re, im: Math.abs(c.im) <= tol ? 0 : c.im };
	});
	// 共役の負の側の群は、いちばん近い正の側の群に足す。写しの無いものは捨てずに残す
	const list = clusters.filter(c => c.im >= 0);
	for (const c of clusters.filter(k => k.im < 0)) {
		const dist = (k: RootCluster) => Math.hypot(k.re - c.re, k.im + c.im);
		const pair = list.filter(k => k.im > 0 && dist(k) <= 2 * splitWidth(k.count + c.count) * Math.hypot(c.re, c.im)).sort((a, b) => dist(a) - dist(b)).at(0);
		if (pair == null) list.push({ ...c, im: -c.im });
		else pair.count += c.count;
	}
	return list.map(({ re, im, count }) => toEntry({ re, im, count, side: rootSide([re, im]) })).sort((a, b) => b.re - a.re || a.im - b.im);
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
	stability: Stability;
	bounds: PlaneBounds;
};

/** 虚軸の上に重根があるか。重根は数値の計算で少しずれた根に割れるので、groupRoots でまとめた群で見る */
export function hasRepeatedAxisRoot(roots: Complex[]): boolean {
	return groupRoots(roots).some(isRepeatedAxis);
}

export function poleZero(tf: TransferFunction): PzResult {
	const poles = polyRoots(tf.den);
	const zeros = polyRoots(tf.num);
	const poleGroups = groupRoots(poles, tf.den);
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
		poleGroups,
		zeroGroups: groupRoots(zeros, tf.num),
		stability: stabilityOf(poleGroups),
		bounds: { x: [xMin - pad, xMax + pad], y: [-yMax - pad, yMax + pad] },
	};
}

//#endregion

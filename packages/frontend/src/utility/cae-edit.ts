/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の編集ページの操作（頂点・穴の足し引きと、支え・荷重・熱の条件の付け外し）。番号のずれを直す（Mech-Misskey で追加。mech.5。熱は mech.6）

import { CAE_LIMITS, densityOf, distToSegment, heatDefaults, isAxisym, syncVersion } from '@/utility/cae-model.js';
import type { CaeBody, CaeHeat, CaeHeatBc, CaeHeatBcSpec, CaeModel, CaeTarget } from '@/utility/cae-model.js';

function clone(m: CaeModel): CaeModel {
	return JSON.parse(JSON.stringify(m)) as CaeModel;
}

function sameTarget(a: CaeTarget, b: CaeTarget): boolean {
	return a.kind === b.kind && a.i === b.i;
}

/** 支え・荷重の番号を付け替える。map が null を返したものは消す */
function remap(m: CaeModel, kind: CaeTarget['kind'], map: (i: number) => number | null): void {
	const fix = (t: CaeTarget): CaeTarget | null => {
		if (t.kind !== kind) return t;
		const i = map(t.i);
		return i == null ? null : { kind, i };
	};
	m.supports = m.supports.flatMap(s => {
		const t = fix(s.target);
		return t == null ? [] : [{ ...s, target: t }];
	});
	m.loads = m.loads.flatMap(l => {
		const t = fix(l.target);
		return t == null ? [] : [{ ...l, target: t }];
	});
	if (m.pressures != null) {
		m.pressures = m.pressures.flatMap(p => {
			const t = fix(p.target);
			return t == null ? [] : [{ ...p, target: t }];
		});
		if (m.pressures.length === 0) delete m.pressures;
	}
	if (m.heat != null) {
		m.heat.bcs = m.heat.bcs.flatMap(b => {
			const t = fix(b.target);
			return t == null ? [] : [{ ...b, target: t }];
		});
	}
}

/** 辺 k（頂点 k → k+1）の中点に頂点を足す。辺 k の支えと荷重（合計の力）は前の半分に残り、圧力（面積あたりの力）は両方の半分にかける */
export function insertVertex(model: CaeModel, k: number): CaeModel {
	const n = model.outline.length;
	if (n >= CAE_LIMITS.outlineVertices || k < 0 || k >= n) return model;
	const m = clone(model);
	const [ax, ay] = m.outline[k];
	const [bx, by] = m.outline[(k + 1) % n];
	m.outline.splice(k + 1, 0, [(ax + bx) / 2, (ay + by) / 2]);
	remap(m, 'edge', i => (i > k ? i + 1 : i));
	remap(m, 'vertex', i => (i > k ? i + 1 : i));
	// 後ろの半分にも同じ圧力をかける（枠が残っていないときは前の半分だけ）
	const p = pressureOf(m, { kind: 'edge', i: k });
	if (p !== 0) return setPressure(m, { kind: 'edge', i: k + 1 }, p);
	return m;
}

/** 頂点 k を消す（前後の辺が 1 本になる。後ろの辺 k の支え・荷重・圧力は消える） */
export function removeVertex(model: CaeModel, k: number): CaeModel {
	const n = model.outline.length;
	if (n <= 3 || k < 0 || k >= n) return model;
	const m = clone(model);
	m.outline.splice(k, 1);
	remap(m, 'edge', i => (i === k ? null : i > k ? i - 1 : i));
	remap(m, 'vertex', i => (i === k ? null : i > k ? i - 1 : i));
	return syncVersion(m);
}

export function addHole(model: CaeModel, x: number, y: number, r: number): CaeModel {
	if (model.holes.length >= CAE_LIMITS.holes) return model;
	const m = clone(model);
	m.holes.push({ x, y, r });
	return m;
}

export function removeHole(model: CaeModel, k: number): CaeModel {
	if (k < 0 || k >= model.holes.length) return model;
	const m = clone(model);
	m.holes.splice(k, 1);
	remap(m, 'hole', i => (i === k ? null : i > k ? i - 1 : i));
	return syncVersion(m);
}

/** 支えを付ける・替える（fix が null なら外す） */
export function setSupport(model: CaeModel, target: CaeTarget, fix: 'x' | 'y' | 'xy' | null): CaeModel {
	const m = clone(model);
	m.supports = m.supports.filter(s => !sameTarget(s.target, target));
	if (fix != null && m.supports.length < CAE_LIMITS.supports) m.supports.push({ target, fix });
	return m;
}

/** その所に支えを足せるか（付いている支えの付け替えは、上限でもできる） */
export function canSupport(model: CaeModel, target: CaeTarget): boolean {
	return supportOf(model, target) != null || model.supports.length < CAE_LIMITS.supports;
}

/** 荷重と圧力を合わせた数 */
export function loadCount(m: CaeModel): number {
	return m.loads.length + (m.pressures?.length ?? 0);
}

/** 圧力 [MPa] を付ける・替える（0 なら外す。頂点には付かない。2026.12.0-mech.8） */
export function setPressure(model: CaeModel, target: CaeTarget, p: number): CaeModel {
	const m = clone(model);
	m.pressures = (m.pressures ?? []).filter(q => !sameTarget(q.target, target) && q.p !== 0);
	if (target.kind !== 'vertex' && p !== 0 && Number.isFinite(p) && Math.abs(p) <= CAE_LIMITS.pressure && loadCount(m) < CAE_LIMITS.loads) m.pressures.push({ target, p });
	if (m.pressures.length === 0) delete m.pressures;
	return syncVersion(m);
}

export function pressureOf(model: CaeModel, target: CaeTarget): number {
	return model.pressures?.find(q => sameTarget(q.target, target))?.p ?? 0;
}

/** 体積力の 1 つの値を替える（全部 0 でも、回転の中心を残すため欄は消さない。保存のときに finalizeModel が落とす。2026.12.0-mech.8） */
export function setBody(model: CaeModel, part: Partial<CaeBody>): CaeModel {
	return syncVersion({ ...clone(model), body: { ...bodyOf(model), ...part } });
}

export function bodyOf(model: CaeModel): CaeBody {
	return model.body ?? { ax: 0, ay: 0, omega: 0, cx: 0, cy: 0 };
}

/** 荷重（合計 [N]）を付ける・替える（0, 0 なら外す） */
export function setLoad(model: CaeModel, target: CaeTarget, fx: number, fy: number): CaeModel {
	const m = clone(model);
	m.loads = m.loads.filter(l => !sameTarget(l.target, target));
	const ok = (v: number) => Number.isFinite(v) && Math.abs(v) <= CAE_LIMITS.force;
	if ((fx !== 0 || fy !== 0) && ok(fx) && ok(fy) && loadCount(m) < CAE_LIMITS.loads) m.loads.push({ target, fx, fy });
	return m;
}

export function supportOf(model: CaeModel, target: CaeTarget): 'x' | 'y' | 'xy' | null {
	return model.supports.find(s => sameTarget(s.target, target))?.fix ?? null;
}

export function loadOf(model: CaeModel, target: CaeTarget): { fx: number; fy: number } {
	const l = model.loads.find(l => sameTarget(l.target, target));
	return { fx: l?.fx ?? 0, fy: l?.fy ?? 0 };
}

/**
 * 図に入れる範囲（2026.12.0-mech.8）。軸対称では回転軸（x = 0）まで広げる。形が軸から離れすぎていて（薄い円筒など）、
 * 軸まで入れると形が小さくなりすぎるときは、形だけにする
 */
export function viewBox(model: CaeModel): { minX: number; minY: number; maxX: number; maxY: number; size: number } {
	let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
	for (const [px, py] of model.outline) {
		minX = Math.min(minX, px); minY = Math.min(minY, py);
		maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
	}
	const size = Math.max(maxX - minX, maxY - minY) || 1;
	if (isAxisym(model) && minX <= 2 * size) minX = Math.min(0, minX);
	return { minX, minY, maxX, maxY, size: Math.max(maxX - minX, maxY - minY) || 1 };
}

/** 押した点にいちばん近い頂点・穴・辺（図の範囲の大きさの 5 % より遠ければ null）。頂点を先に見る */
export function nearestTarget(model: CaeModel, x: number, y: number): CaeTarget | null {
	const tol = 0.05 * viewBox(model).size;
	let best: CaeTarget | null = null;
	let bestD = tol;
	model.outline.forEach(([px, py], i) => {
		const d = Math.hypot(px - x, py - y);
		if (d < bestD * 0.8) { bestD = d; best = { kind: 'vertex', i }; }
	});
	if (best != null) return best;
	bestD = tol;
	model.holes.forEach((h, i) => {
		const d = Math.abs(Math.hypot(h.x - x, h.y - y) - h.r);
		if (d < bestD) { bestD = d; best = { kind: 'hole', i }; }
	});
	const n = model.outline.length;
	for (let i = 0; i < n; i++) {
		const d = distToSegment([x, y], model.outline[i], model.outline[(i + 1) % n]);
		if (d < bestD) { bestD = d; best = { kind: 'edge', i }; }
	}
	return best;
}

/** 熱の条件（無ければ材料の値で作る。mech.6） */
export function heatOf(model: CaeModel): CaeHeat {
	if (model.heat != null) return model.heat;
	const d = heatDefaults(model.material);
	return { k: d.k, c: d.c, T0: 20, bcs: [], time: null };
}

/** 熱の条件を付ける・替える（null なら外す。頂点には温度だけ） */
export function setHeatBc(model: CaeModel, target: CaeTarget, bc: CaeHeatBcSpec | null): CaeModel {
	const m = clone(model);
	const heat = heatOf(m);
	heat.bcs = heat.bcs.filter(b => !sameTarget(b.target, target));
	if (bc != null && heat.bcs.length < CAE_LIMITS.heatBcs && (target.kind !== 'vertex' || bc.kind === 'temp')) heat.bcs.push({ ...bc, target } as CaeHeatBc);
	m.heat = heat;
	return m;
}

/** その所に熱の条件を足せるか（付いている条件の付け替えは、上限でもできる） */
export function canHeatBc(model: CaeModel, target: CaeTarget): boolean {
	return heatBcOf(model, target) != null || heatOf(model).bcs.length < CAE_LIMITS.heatBcs;
}

/**
 * 熱伝導の温度の分布を決めるもの（形・穴・メッシュの大きさ・熱の条件・密度・軸対称か）をまとめた印。
 * 替わったら、熱応力に使うために受け取った温度は合わなくなる。支えと荷重、平面応力と平面ひずみの違いは温度に効かない
 */
export function thermalKey(m: CaeModel): string {
	return JSON.stringify([m.outline, m.holes, m.meshSize, m.heat ?? null, densityOf(m), isAxisym(m)]);
}

export function heatBcOf(model: CaeModel, target: CaeTarget): CaeHeatBc | null {
	return model.heat?.bcs.find(b => sameTarget(b.target, target)) ?? null;
}

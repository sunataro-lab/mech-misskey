/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の編集ページの操作（頂点・穴の足し引きと、支え・荷重・熱の条件の付け外し）。番号のずれを直す（Mech-Misskey で追加。mech.5。熱は mech.6）

import { CAE_LIMITS, distToSegment, heatDefaults } from '@/utility/cae-model.js';
import type { CaeHeat, CaeHeatBc, CaeHeatBcSpec, CaeModel, CaeTarget } from '@/utility/cae-model.js';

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
	if (m.heat != null) {
		m.heat.bcs = m.heat.bcs.flatMap(b => {
			const t = fix(b.target);
			return t == null ? [] : [{ ...b, target: t }];
		});
	}
}

/** 辺 k（頂点 k → k+1）の中点に頂点を足す。辺 k の支え・荷重は前の半分に残る */
export function insertVertex(model: CaeModel, k: number): CaeModel {
	const n = model.outline.length;
	if (n >= CAE_LIMITS.outlineVertices || k < 0 || k >= n) return model;
	const m = clone(model);
	const [ax, ay] = m.outline[k];
	const [bx, by] = m.outline[(k + 1) % n];
	m.outline.splice(k + 1, 0, [(ax + bx) / 2, (ay + by) / 2]);
	remap(m, 'edge', i => (i > k ? i + 1 : i));
	remap(m, 'vertex', i => (i > k ? i + 1 : i));
	return m;
}

/** 頂点 k を消す（前後の辺が 1 本になる。後ろの辺 k の支え・荷重は消える） */
export function removeVertex(model: CaeModel, k: number): CaeModel {
	const n = model.outline.length;
	if (n <= 3 || k < 0 || k >= n) return model;
	const m = clone(model);
	m.outline.splice(k, 1);
	remap(m, 'edge', i => (i === k ? null : i > k ? i - 1 : i));
	remap(m, 'vertex', i => (i === k ? null : i > k ? i - 1 : i));
	return m;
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
	return m;
}

/** 支えを付ける・替える（fix が null なら外す） */
export function setSupport(model: CaeModel, target: CaeTarget, fix: 'x' | 'y' | 'xy' | null): CaeModel {
	const m = clone(model);
	m.supports = m.supports.filter(s => !sameTarget(s.target, target));
	if (fix != null && m.supports.length < CAE_LIMITS.supports) m.supports.push({ target, fix });
	return m;
}

/** 荷重（合計 [N]）を付ける・替える（0, 0 なら外す） */
export function setLoad(model: CaeModel, target: CaeTarget, fx: number, fy: number): CaeModel {
	const m = clone(model);
	m.loads = m.loads.filter(l => !sameTarget(l.target, target));
	const ok = (v: number) => Number.isFinite(v) && Math.abs(v) <= CAE_LIMITS.force;
	if ((fx !== 0 || fy !== 0) && ok(fx) && ok(fy) && m.loads.length < CAE_LIMITS.loads) m.loads.push({ target, fx, fy });
	return m;
}

export function supportOf(model: CaeModel, target: CaeTarget): 'x' | 'y' | 'xy' | null {
	return model.supports.find(s => sameTarget(s.target, target))?.fix ?? null;
}

export function loadOf(model: CaeModel, target: CaeTarget): { fx: number; fy: number } {
	const l = model.loads.find(l => sameTarget(l.target, target));
	return { fx: l?.fx ?? 0, fy: l?.fy ?? 0 };
}

/** 押した点にいちばん近い頂点・穴・辺（形の大きさの 5 % より遠ければ null）。頂点を先に見る */
export function nearestTarget(model: CaeModel, x: number, y: number): CaeTarget | null {
	let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
	for (const [px, py] of model.outline) {
		minX = Math.min(minX, px); minY = Math.min(minY, py);
		maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
	}
	const tol = 0.05 * (Math.max(maxX - minX, maxY - minY) || 1);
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

export function heatBcOf(model: CaeModel, target: CaeTarget): CaeHeatBc | null {
	return model.heat?.bcs.find(b => sameTarget(b.target, target)) ?? null;
}

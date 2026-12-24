/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の結果の読み取りと書き出し（Mech-Misskey で追加。mech.11）。
// 計算の本体（cae-fem.ts）は読み込まないので、画面の側で使っても重くならない

import type { CaeMesh } from '@/utility/cae-mesh.js';
import type { CaeField } from '@/utility/cae-fem.js';
import { isAxisym } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';

/** 安全率の色の範囲の上限。これより大きい所は同じ色 */
export const SAFETY_MAX = 3;

/** 書き出す行の上限（節点の上限と同じ） */
export const CAE_CSV_MAX_ROWS = 6000;

/**
 * メッシュの印。節点の座標と要素のつながりから作る。熱伝導の温度の分布を、同じメッシュの静解析にだけ使うために比べる
 * （節点の数が同じでも、形を直すと座標が変わるので印も変わる）。
 * 平面と軸対称はメッシュが同じでも温度が違うので、model を渡して印を分ける（2026.12.0-mech.8）
 */
export function meshFingerprint(mesh: Pick<CaeMesh, 'xy' | 'tri'>, model?: Pick<CaeModel, 'plane'>): string {
	let h = 0x811c9dc5;
	const mix = (v: number) => {
		h = Math.imul(h ^ (v | 0), 0x01000193);
	};
	for (let i = 0; i < mesh.xy.length; i++) mix(Math.round(mesh.xy[i] * 1e6));
	for (let i = 0; i < mesh.tri.length; i++) mix(mesh.tri[i]);
	return `${mesh.xy.length / 2}/${mesh.tri.length / 6}/${(h >>> 0).toString(16)}${model != null && isAxisym(model) ? '/axisym' : ''}`;
}

/** 平面での一番近い節点（無ければ −1） */
export function nearestNode(mesh: Pick<CaeMesh, 'xy'>, x: number, y: number): number {
	let best = -1;
	let bestD = Infinity;
	for (let n = 0; n < mesh.xy.length / 2; n++) {
		const d = (mesh.xy[n * 2] - x) ** 2 + (mesh.xy[n * 2 + 1] - y) ** 2;
		if (d < bestD) { bestD = d; best = n; }
	}
	return best;
}

/** CSV の 1 つの数（有効数字 7 桁。無限大・NaN は空にする） */
function num(v: number): string {
	return Number.isFinite(v) ? String(Number(v.toPrecision(7))) : '';
}

export type CaeCsvColumn = { name: string; values: ArrayLike<number> };

/**
 * 節点ごとの表を CSV にする（1 行目は列の名前）。行は node, x, y と columns の値。
 * 列の長さが節点の数と違う、または行が上限を超えるときは null
 */
export function caeCsv(mesh: Pick<CaeMesh, 'xy'>, columns: CaeCsvColumn[]): string | null {
	const nn = mesh.xy.length / 2;
	if (nn > CAE_CSV_MAX_ROWS) return null;
	if (columns.some(c => c.values.length !== nn)) return null;
	const lines = [['node', 'x_mm', 'y_mm', ...columns.map(c => c.name)].join(',')];
	for (let n = 0; n < nn; n++) {
		const row = [String(n + 1), num(mesh.xy[n * 2]), num(mesh.xy[n * 2 + 1])];
		for (const c of columns) row.push(num(c.values[n]));
		lines.push(row.join(','));
	}
	return lines.join('\r\n') + '\r\n';
}

/** 変位の x・y を分ける */
export function splitDisp(u: Float64Array): { ux: Float64Array; uy: Float64Array } {
	const n = u.length / 2;
	const ux = new Float64Array(n);
	const uy = new Float64Array(n);
	for (let i = 0; i < n; i++) { ux[i] = u[i * 2]; uy[i] = u[i * 2 + 1]; }
	return { ux, uy };
}

/**
 * 節点ごとの安全率（mech.11）。大きいほど安全。等方は σy / σ_Mises（降伏まで）、直交異方性は Tsai-Wu の強度比 R
 * （層ごとの最小。field.strength は 1/R の最大なので、その逆数）。応力が 0 の所は Infinity。
 * 熱のひずみがあるときも、熱による応力を含めた応力全体を何倍すると降伏（破壊）するかの値
 */
export function safetyFactor(model: CaeModel, field: Pick<CaeField, 'mises' | 'strength'>): Float64Array {
	const n = field.mises.length;
	const out = new Float64Array(n);
	if (model.ortho != null && field.strength != null) {
		for (let i = 0; i < n; i++) out[i] = field.strength[i] > 0 ? 1 / field.strength[i] : Infinity;
		return out;
	}
	const sy = model.material.sy;
	for (let i = 0; i < n; i++) out[i] = field.mises[i] > 0 ? sy / field.mises[i] : Infinity;
	return out;
}

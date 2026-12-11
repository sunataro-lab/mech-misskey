/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の決まった形（MFM の $[cae plate-hole w=200 h=100 r=10 load=10kN] と、編集ページのひな形。Mech-Misskey で追加。mech.5）

import { CAE_MATERIALS } from '@/utility/cae-model.js';
import type { CaeModel, Vec2 } from '@/utility/cae-model.js';
import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

export const CAE_PRESETS = ['plate-hole', 'cantilever', 'l-bracket', 'notch'] as const;
export type CaePreset = typeof CAE_PRESETS[number];

export type CaeAnalysis = 'static' | 'modal' | 'topology';
export type CaeQuantity = 'mises' | 'sx' | 'sy' | 'txy' | 'disp';

export type CaeMfm = {
	preset: CaePreset;
	model: CaeModel;
	analysis: CaeAnalysis;
	show: CaeQuantity;
	/** 読んだ寸法（表示用） */
	dims: [string, number][];
	/** 荷重の大きさ [N]（表示用） */
	load: number;
};

const PRESET_ALIASES: Record<string, CaePreset> = {
	'plate-hole': 'plate-hole',
	'hole': 'plate-hole',
	'穴あき板': 'plate-hole',
	'cantilever': 'cantilever',
	'片持ちはり': 'cantilever',
	'l-bracket': 'l-bracket',
	'bracket': 'l-bracket',
	'l字': 'l-bracket',
	'notch': 'notch',
	'切欠き': 'notch',
};

const MAX_DIM = 1e4;

/** 寸法・力の読み取り（単位つきでもよい。1kN・500N・2MN、mm・m・cm） */
export function readForce(s: string): number | null {
	const m = /^(-?[0-9.eE+-]+)\s*(N|kN|MN)?$/.exec(s);
	if (m == null) return null;
	const v = finiteNumber(m[1]);
	if (v == null) return null;
	const f = v * (m[2] === 'kN' ? 1e3 : m[2] === 'MN' ? 1e6 : 1);
	return Math.abs(f) <= 1e9 ? f : null;
}

export function readLength(s: string): number | null {
	const m = /^([0-9.eE+-]+)\s*(mm|cm|m)?$/.exec(s);
	if (m == null) return null;
	const v = finiteNumber(m[1]);
	if (v == null) return null;
	const l = v * (m[2] === 'm' ? 1000 : m[2] === 'cm' ? 10 : 1);
	return l > 0 && l <= MAX_DIM ? l : null;
}

function baseModel(outline: Vec2[], extra: Partial<CaeModel>): CaeModel {
	return {
		type: 'mech-cae',
		version: 1,
		outline,
		holes: [],
		supports: [],
		loads: [],
		material: CAE_MATERIALS.steel,
		thickness: 1,
		plane: 'stress',
		dT: 0,
		meshSize: null,
		...extra,
	};
}

/** ひな形の形を作る。寸法が成り立たなければ null */
export function presetModel(preset: CaePreset, dims: Record<string, number>, load: number): CaeModel | null {
	if (Object.values(dims).some(v => !(Number.isFinite(v) && v > 0 && v <= MAX_DIM))) return null;
	if (!(Number.isFinite(load) && Math.abs(load) <= 1e9)) return null;
	switch (preset) {
		case 'plate-hole': {
			// 長さ w・幅 h の板の中央に半径 r の穴。左の辺を x で止め、右の辺を引っ張る
			const { w, h, r } = dims;
			if (!(2 * r < h * 0.9 && 2 * r < w * 0.9)) return null;
			return baseModel([[0, 0], [w, 0], [w, h], [0, h]], {
				holes: [{ x: w / 2, y: h / 2, r }],
				supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
				loads: [{ target: { kind: 'edge', i: 1 }, fx: load, fy: 0 }],
			});
		}
		case 'cantilever': {
			// 長さ l・高さ h。左の辺を固定し、右の辺に下向きの荷重
			const { l, h } = dims;
			if (!(l > h * 0.5)) return null;
			return baseModel([[0, 0], [l, 0], [l, h], [0, h]], {
				supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }],
				loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -load }],
			});
		}
		case 'l-bracket': {
			// 腕の長さ a・腕の幅 b の L 字。上の端を固定し、横の腕の先に下向きの荷重。入り隅に応力が集まる
			const { a, b } = dims;
			if (!(b < a * 0.8)) return null;
			return baseModel([[0, 0], [a, 0], [a, b], [b, b], [b, a], [0, a]], {
				supports: [{ target: { kind: 'edge', i: 4 }, fix: 'xy' }],
				loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -load }],
			});
		}
		case 'notch': {
			// 長さ w・幅 h の板の両側に、深さ d・半径 r の U 字の切欠き（円弧は折れ線で近く）。左を止め、右を引っ張る
			const { w, h, d, r } = dims;
			if (!(r > 0 && d >= r && 2 * d < h * 0.8 && 2 * r < w * 0.8)) return null;
			const cx = w / 2;
			const seg = 12;
			const notch = (top: boolean): Vec2[] => {
				// 下の縁の切欠き: 左の縁 (cx − r, 0) から底 (cx, d) を通って (cx + r, 0) へ。底は半円、残りはまっすぐ
				const pts: Vec2[] = [];
				const depthStraight = d - r;
				pts.push([cx - r, 0]);
				if (depthStraight > 1e-9) pts.push([cx - r, depthStraight]);
				for (let k = 1; k < seg; k++) {
					const th = Math.PI + Math.PI * k / seg; // π → 2π（下に凸の半円を上下逆に）
					pts.push([cx + r * Math.cos(th), depthStraight - r * Math.sin(th)]);
				}
				if (depthStraight > 1e-9) pts.push([cx + r, depthStraight]);
				pts.push([cx + r, 0]);
				return top ? pts.map(([x, y]) => [x, h - y] as Vec2).reverse() : pts;
			};
			const bottom = notch(false);
			const top = notch(true);
			const outline: Vec2[] = [[0, 0], ...bottom, [w, 0], [w, h], ...top, [0, h]];
			const right = 1 + bottom.length; // 辺の番号: (w, 0) → (w, h)
			const left = outline.length - 1; // (0, h) → (0, 0)
			return baseModel(outline, {
				supports: [{ target: { kind: 'edge', i: left }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
				loads: [{ target: { kind: 'edge', i: right }, fx: load, fy: 0 }],
			});
		}
	}
}

const DEFAULT_DIMS: Record<CaePreset, Record<string, number>> = {
	'plate-hole': { w: 200, h: 100, r: 10 },
	'cantilever': { l: 100, h: 10 },
	'l-bracket': { a: 100, b: 30 },
	'notch': { w: 200, h: 60, d: 10, r: 4 },
};

const DEFAULT_LOAD: Record<CaePreset, number> = {
	'plate-hole': 10e3,
	'cantilever': 100,
	'l-bracket': 1e3,
	'notch': 5e3,
};

/** MFM の中身を読む（例: plate-hole w=200 h=100 r=10 load=10kN mat=al t=2）。読めなければ null */
export function parseCaeMfm(src: string): CaeMfm | null {
	if (src.length > 300) return null;
	const { kv, rest } = splitKeyValues(src);
	if (rest.length > 1) return null;
	const name = (rest[0] ?? 'plate-hole').toLowerCase();
	if (!Object.hasOwn(PRESET_ALIASES, name)) return null;
	const preset = PRESET_ALIASES[name];
	const dims = { ...DEFAULT_DIMS[preset] };
	let load = DEFAULT_LOAD[preset];
	let analysis: CaeAnalysis = 'static';
	let show: CaeQuantity = 'mises';
	const extra: Partial<CaeModel> = {};
	for (const [rawKey, value] of kv) {
		const key = rawKey.toLowerCase();
		if (Object.hasOwn(dims, key)) {
			const v = readLength(value);
			if (v == null) return null;
			dims[key] = v;
		} else if (key === 'load' || key === 'p' || key === 'f') {
			const v = readForce(value);
			if (v == null) return null;
			load = v;
		} else if (key === 'mat') {
			if (!Object.hasOwn(CAE_MATERIALS, value.toLowerCase())) return null;
			extra.material = CAE_MATERIALS[value.toLowerCase()];
		} else if (key === 't') {
			const v = readLength(value);
			if (v == null) return null;
			extra.thickness = v;
		} else if (key === 'plane') {
			if (value !== 'stress' && value !== 'strain') return null;
			extra.plane = value;
		} else if (key === 'dt') {
			const v = finiteNumber(value);
			if (v == null || Math.abs(v) > 2000) return null;
			extra.dT = v;
		} else if (key === 'mesh') {
			const v = readLength(value);
			if (v == null) return null;
			extra.meshSize = v;
		} else if (key === 'mode') {
			if (value !== 'static' && value !== 'modal' && value !== 'topology') return null;
			analysis = value;
		} else if (key === 'show') {
			if (!['mises', 'sx', 'sy', 'txy', 'disp'].includes(value)) return null;
			show = value as CaeQuantity;
		} else {
			return null;
		}
	}
	const model = presetModel(preset, dims, load);
	if (model == null) return null;
	return { preset, model: { ...model, ...extra }, analysis, show, dims: Object.entries(dims), load };
}

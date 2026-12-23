/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の決まった形（MFM の $[cae plate-hole w=200 h=100 r=10 load=10kN] と、編集ページのひな形。Mech-Misskey で追加。mech.5）

import { CAE_MATERIAL_EDITED, CAE_MATERIALS, heatDefaults, materialProblem } from '@/utility/cae-model.js';
import type { CaeHeat, CaeHeatBc, CaeMaterial, CaeMaterialKey, CaeModel, Vec2 } from '@/utility/cae-model.js';
import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

export const CAE_PRESETS = ['plate-hole', 'cantilever', 'l-bracket', 'notch'] as const;
export type CaePreset = typeof CAE_PRESETS[number];

export type CaeAnalysis = 'static' | 'modal' | 'topology' | 'heat';
/** safety は安全率（mech.11。画面のボタンだけで、$[cae] の show= には無い） */
export type CaeQuantity = 'mises' | 'sx' | 'sy' | 'txy' | 'disp' | 'temp' | 'flux' | 'strength' | 'safety';

/** 熱の解析で使う量（mech.6） */
export const HEAT_QUANTITIES = ['temp', 'flux'] as const;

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

/**
 * 編集ページの初めの形とひな形の荷重 [N]。初めの材料の鋼（SS400、降伏応力 245 MPa）で、最大のミーゼス応力が降伏応力より小さくなる大きさ。
 * $[cae] で荷重を書かないときの値（DEFAULT_LOAD）は、前からのノートの結果が変わるので変えない
 */
export const EDITOR_LOAD: Record<CaePreset, number> = {
	'plate-hole': 5e3,
	'cantilever': 30,
	'l-bracket': 100,
	'notch': 3e3,
};

/** ひな形の既定の寸法 [mm]（キーは MFM の引数の名前）と、$[cae] の既定の荷重 [N] */
export function presetDefaults(preset: CaePreset): { dims: Record<string, number>; load: number } {
	return { dims: { ...DEFAULT_DIMS[preset] }, load: DEFAULT_LOAD[preset] };
}

/**
 * 編集ページで入れた寸法と荷重から、MFM の $[cae] と同じ書き方の文を作る。
 * parseCaeMfm に通すので、範囲・形の成り立ち（穴が板に収まるかなど）の確かめ方は $[cae] と同じになる。数でない値は null
 */
export function presetSource(preset: CaePreset, dims: Record<string, number>, load: number, heat: boolean): string | null {
	const parts: string[] = [preset];
	for (const key of Object.keys(DEFAULT_DIMS[preset])) {
		const v = dims[key];
		if (typeof v !== 'number' || !Number.isFinite(v)) return null;
		parts.push(`${key}=${v}`);
	}
	if (heat) {
		parts.push('mode=heat');
	} else {
		if (typeof load !== 'number' || !Number.isFinite(load)) return null;
		parts.push(`load=${load}`);
	}
	return parts.join(' ');
}

/** 温度 [°C] の読み取り */
function readTemp(s: string): number | null {
	const v = finiteNumber(s);
	return v != null && v >= -273 && v <= 1e4 ? v : null;
}

/** 時間の読み取り（s・min・h。無印は s） */
export function readTime(s: string): number | null {
	const m = /^([0-9.eE+-]+)\s*(s|min|h)?$/.exec(s);
	if (m == null) return null;
	const v = finiteNumber(m[1]);
	if (v == null) return null;
	const t = v * (m[2] === 'min' ? 60 : m[2] === 'h' ? 3600 : 1);
	return t >= 1e-3 && t <= 1e7 ? t : null;
}

/**
 * 決まった形に熱の条件を付ける（mech.6）。支えの辺・穴は温度 Th、荷重の辺・穴は、熱伝達率 htc があれば熱伝達（まわり Tinf）、
 * 無ければ温度 Tc。ほかの辺は断熱。頂点の支え（向きを止めるだけのもの）は使わない
 */
export function presetHeat(model: CaeModel, o: { Th: number; Tc: number; htc: number | null; Tinf: number; T0: number; time: number | null; k?: number; c?: number }): CaeHeat {
	const def = heatDefaults(model.material);
	const bcs: CaeHeatBc[] = [];
	for (const s of model.supports) if (s.target.kind !== 'vertex') bcs.push({ target: s.target, kind: 'temp', T: o.Th });
	for (const l of model.loads) {
		if (l.target.kind === 'vertex') continue;
		bcs.push(o.htc != null ? { target: l.target, kind: 'conv', h: o.htc, Tinf: o.Tinf } : { target: l.target, kind: 'temp', T: o.Tc });
	}
	return { k: o.k ?? def.k, c: o.c ?? def.c, T0: o.T0, bcs, time: o.time };
}

/** 材料の定数の書き方（キーは小文字にして比べる） */
const MATERIAL_KEYS: Record<string, CaeMaterialKey | undefined> = { e: 'E', nu: 'nu', rho: 'rho', alpha: 'alpha', sy: 'sy' };

/** MFM の中身を読む（例: plate-hole w=200 h=100 r=10 load=10kN mat=al t=2 E=70000 nu=0.33）。読めなければ null */
export function parseCaeMfm(src: string): CaeMfm | null {
	if (src.length > 300) return null;
	const { kv, rest, dup } = splitKeyValues(src);
	if (rest.length > 1) return null;
	// 材料の定数は 2 度書きを読まない（同じ綴りは kv で後の値に上書きされるので、ここで見る）
	if (dup.some(k => Object.hasOwn(MATERIAL_KEYS, k.toLowerCase()))) return null;
	const name = (rest[0] ?? 'plate-hole').toLowerCase();
	if (!Object.hasOwn(PRESET_ALIASES, name)) return null;
	const preset = PRESET_ALIASES[name];
	const dims = { ...DEFAULT_DIMS[preset] };
	let load = DEFAULT_LOAD[preset];
	let analysis: CaeAnalysis = 'static';
	let show: CaeQuantity | null = null;
	const extra: Partial<CaeModel> = {};
	const heatOpts: Parameters<typeof presetHeat>[1] = { Th: 100, Tc: 20, htc: null, Tinf: 20, T0: 20, time: null };
	let heatKeys = false;
	// 材料の定数の上書き（mech.6）。mat= の前でも後でも、選んだ材料の値に重ねる
	const matOverride: Partial<Record<CaeMaterialKey, number>> = {};
	for (const [rawKey, value] of kv) {
		const key = rawKey.toLowerCase();
		const matKey = Object.hasOwn(MATERIAL_KEYS, key) ? MATERIAL_KEYS[key] : undefined;
		if (matKey != null) {
			const v = finiteNumber(value);
			if (v == null || Object.hasOwn(matOverride, matKey)) return null;
			matOverride[matKey] = v;
		} else if (key === 'th' || key === 'tc' || key === 'tinf' || key === 't0') {
			const v = readTemp(value);
			if (v == null) return null;
			heatOpts[key === 'th' ? 'Th' : key === 'tc' ? 'Tc' : key === 'tinf' ? 'Tinf' : 'T0'] = v;
			heatKeys = true;
		} else if (key === 'htc' || key === 'k' || key === 'c') {
			const v = finiteNumber(value);
			const [lo, hi] = key === 'htc' ? [1e-3, 1e6] : key === 'k' ? [1e-3, 1e4] : [1, 1e5];
			if (v == null || v < lo || v > hi) return null;
			heatOpts[key] = v;
			heatKeys = true;
		} else if (key === 'time') {
			const v = readTime(value);
			if (v == null) return null;
			heatOpts.time = v;
			heatKeys = true;
		} else if (Object.hasOwn(dims, key)) {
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
			if (value !== 'static' && value !== 'modal' && value !== 'topology' && value !== 'heat') return null;
			analysis = value;
		} else if (key === 'show') {
			if (!['mises', 'sx', 'sy', 'txy', 'disp', 'temp', 'flux'].includes(value)) return null;
			show = value as CaeQuantity;
		} else {
			return null;
		}
	}
	const isHeat = analysis === 'heat';
	// 熱の書き方は熱の解析でだけ。量も解析に合うものだけ
	if (!isHeat && heatKeys) return null;
	if (show != null && (HEAT_QUANTITIES as readonly string[]).includes(show) !== isHeat) return null;
	if (Object.keys(matOverride).length > 0) {
		const base: CaeMaterial = extra.material ?? CAE_MATERIALS.steel;
		const edited: CaeMaterial = { ...base, ...matOverride, name: base.name + CAE_MATERIAL_EDITED };
		if (materialProblem(edited) != null) return null;
		extra.material = edited;
	}
	const model = presetModel(preset, dims, load);
	if (model == null) return null;
	const full: CaeModel = { ...model, ...extra };
	if (isHeat) full.heat = presetHeat(full, heatOpts);
	return { preset, model: full, analysis, show: show ?? (isHeat ? 'temp' : 'mises'), dims: Object.entries(dims), load };
}

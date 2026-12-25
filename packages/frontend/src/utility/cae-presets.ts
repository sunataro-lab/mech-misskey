/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の決まった形（MFM の $[cae plate-hole w=200 h=100 r=10 load=10kN] と、編集ページのひな形。Mech-Misskey で追加。mech.5）

import { CAE_LIMITS, CAE_MATERIAL_EDITED, CAE_MATERIALS, assertNever, finalizeModel, hasBody, hasPressure, heatDefaults, isAxisSymmetricOrtho, isAxisym, materialProblem, axisymHeatProblem, axisymStaticProblem } from '@/utility/cae-model.js';
import type { AxisymConditionProblem, CaeHeat, CaeHeatBc, CaeMaterial, CaeMaterialKey, CaeModel, CaeOrtho, CaeTarget, Vec2 } from '@/utility/cae-model.js';
import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

export const CAE_PRESETS = ['plate-hole', 'cantilever', 'l-bracket', 'notch', 'column', 'disk', 'cylinder'] as const;
export type CaePreset = typeof CAE_PRESETS[number];

export type CaeAnalysis = 'static' | 'modal' | 'buckling' | 'topology' | 'heat';
/** 計算の種類（画面に並べる順） */
export const CAE_ANALYSES = ['static', 'modal', 'buckling', 'topology', 'heat'] as const satisfies readonly CaeAnalysis[];

/**
 * 形ごとに使える計算の種類（2026.12.0-mech.8）。回転円板は 4 分の 1 だけを解くので、対称でないモードが出ない固有振動や、
 * 体積力を使えないトポロジー最適化、熱の条件が無い熱伝導は使わない。軸対称の厚肉円筒は、静解析と熱伝導だけ
 */
export const PRESET_ANALYSES: Record<CaePreset, readonly CaeAnalysis[]> = {
	'plate-hole': ['static', 'modal', 'buckling', 'topology', 'heat'],
	'cantilever': ['static', 'modal', 'buckling', 'topology', 'heat'],
	'l-bracket': ['static', 'modal', 'buckling', 'topology', 'heat'],
	'notch': ['static', 'modal', 'buckling', 'topology', 'heat'],
	'column': ['static', 'modal', 'buckling', 'heat'],
	'disk': ['static'],
	'cylinder': ['static', 'heat'],
};

/** モデルの中身がその計算に合わない理由（2026.12.0-mech.8） */
export type CaeAnalysisProblem = 'bodyTopology' | 'bucklingFollower' | 'axisymOnly' | AxisymConditionProblem;

/** モデルの中身がその計算に合うか。合わなければ理由、合えば null（画面と計算の入口の両方で使う） */
export function analysisProblem(model: CaeModel, analysis: CaeAnalysis): CaeAnalysisProblem | null {
	if (isAxisym(model)) return analysis === 'static' ? axisymStaticProblem(model) : analysis === 'heat' ? axisymHeatProblem(model) : 'axisymOnly';
	if (analysis === 'topology' && hasBody(model)) return 'bodyTopology';
	// 圧力と遠心力は、形が変わると向きや大きさも変わる。それを入れないと、倍率が高め（危険な側）に出る
	if (analysis === 'buckling' && (hasPressure(model) || (model.body?.omega ?? 0) !== 0)) return 'bucklingFollower';
	return null;
}

/**
 * safety は安全率（mech.11）、error は要素ごとの誤差の目安（2026.12.0-mech.8）。どちらも画面のボタンだけで、$[cae] の show= には無い。
 * st は周方向の応力 σθ（軸対称だけ。2026.12.0-mech.8）
 */
export type CaeQuantity = 'mises' | 'sx' | 'sy' | 'st' | 'txy' | 'disp' | 'temp' | 'flux' | 'strength' | 'safety' | 'error';

/** 熱の解析で使う量（mech.6） */
export const HEAT_QUANTITIES = ['temp', 'flux'] as const;

export type CaeMfm = {
	preset: CaePreset;
	model: CaeModel;
	analysis: CaeAnalysis;
	show: CaeQuantity;
	/** 読んだ寸法（表示用） */
	dims: [string, number][];
	/** 荷重の大きさ（表示用）。単位は loadUnit */
	load: number;
	/** 荷重の種類（2026.12.0-mech.8）。N は荷重、min⁻¹ は回転数、MPa は内圧 */
	loadUnit: PresetLoadUnit;
};

/** x 軸・y 軸について対称とみなして 4 分の 1 だけを解く形（材料もそれに合わなければならない。2026.12.0-mech.8） */
export const SYMMETRIC_PRESETS: readonly CaePreset[] = ['disk'];

/**
 * 直交異方性の材料を付けたまま、その形を作れない理由（作れれば null。2026.12.0-mech.8）。
 * skewed = 4 分の 1 だけを解く形なのに、剛性が x 軸・y 軸について対称でない。axisym = 軸対称の形（等方の材料だけ）
 */
export function presetOrthoProblem(preset: CaePreset, ortho: CaeOrtho | undefined): 'skewed' | 'axisym' | null {
	if (ortho == null) return null;
	if (preset === 'cylinder') return 'axisym';
	return SYMMETRIC_PRESETS.includes(preset) && !isAxisSymmetricOrtho(ortho) ? 'skewed' : null;
}

/** 形ごとの荷重の種類と、$[cae] での引数の名前（2026.12.0-mech.8） */
export type PresetLoadUnit = 'N' | 'min⁻¹' | 'MPa';
export const PRESET_LOADS: Record<CaePreset, { key: 'load' | 'rpm' | 'pin'; unit: PresetLoadUnit }> = {
	'plate-hole': { key: 'load', unit: 'N' },
	'cantilever': { key: 'load', unit: 'N' },
	'l-bracket': { key: 'load', unit: 'N' },
	'notch': { key: 'load', unit: 'N' },
	'column': { key: 'load', unit: 'N' },
	'disk': { key: 'rpm', unit: 'min⁻¹' },
	'cylinder': { key: 'pin', unit: 'MPa' },
};

/** 0 と書いてよい寸法（回転円板の内径。0 なら穴の無い円板） */
const ZERO_DIMS: Partial<Record<CaePreset, readonly string[]>> = { 'disk': ['ri'] };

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
	'column': 'column',
	'柱': 'column',
	'disk': 'disk',
	'回転円板': 'disk',
	'cylinder': 'cylinder',
	'厚肉円筒': 'cylinder',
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

/** 圧力の読み取り [MPa]（単位つきでもよい。kPa・MPa・GPa。2026.12.0-mech.8） */
export function readPressure(s: string): number | null {
	const m = /^(-?[0-9.eE+-]+)\s*(kPa|MPa|GPa)?$/.exec(s);
	if (m == null) return null;
	const v = finiteNumber(m[1]);
	if (v == null) return null;
	const p = v * (m[2] === 'GPa' ? 1e3 : m[2] === 'kPa' ? 1e-3 : 1);
	return Math.abs(p) <= CAE_LIMITS.pressure ? p : null;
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

/**
 * 4 分の 1 の円の分割の数。多角形で近くので、折れ目の角で応力が少し大きく出る（28 分割で、
 * 内外の半径の比が 0.5 までは最大のミーゼス応力の差が約 3 % 以内、0.94 では約 7 %。どれも大きいほうにずれる）
 */
const QUARTER_SEGS = 28;

/** 回転円板の穴の半径の下限は、外の半径のこの数分の 1（0.05 を掛けると、丸めでちょうど 0.05 倍を断る寸法が出る） */
const DISK_RI_RATIO = 20;

/**
 * 厚肉円筒の内半径の下限は、外半径のこの数分の 1。小さいほど、既定のメッシュでは内面の応力が粗く出る
 * （比が 0.1 のとき、理論との差はミーゼス応力で約 2 %、周方向の応力で約 7 %。比が 0.2 なら 0.5 % と 2 %）
 */
const CYLINDER_RI_RATIO = 10;

/** 原点を中心とする 4 分の 1 の円弧の点（x 軸の上から y 軸の上まで） */
function quarterArc(r: number): Vec2[] {
	const pts: Vec2[] = [];
	for (let k = 0; k <= QUARTER_SEGS; k++) {
		const th = Math.PI / 2 * k / QUARTER_SEGS;
		// 端は軸の上にぴったり置く（cos(π/2) が 0 にならないため）
		pts.push(k === 0 ? [r, 0] : k === QUARTER_SEGS ? [0, r] : [r * Math.cos(th), r * Math.sin(th)]);
	}
	return pts;
}

/** ひな形の形を作る。寸法が成り立たなければ null。load の単位は PRESET_LOADS */
export function presetModel(preset: CaePreset, dims: Record<string, number>, load: number): CaeModel | null {
	if (Object.entries(dims).some(([k, v]) => !(Number.isFinite(v) && (v > 0 || (v === 0 && ZERO_DIMS[preset]?.includes(k))) && v <= MAX_DIM))) return null;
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
		case 'column': {
			// 高さ l・幅 h の柱。下の辺を固定し、上の辺を下向きに押す（座屈を調べるための形）
			const { l, h } = dims;
			if (!(l > h * 0.5)) return null;
			return baseModel([[0, 0], [h, 0], [h, l], [0, l]], {
				supports: [{ target: { kind: 'edge', i: 0 }, fix: 'xy' }],
				loads: [{ target: { kind: 'edge', i: 2 }, fx: 0, fy: -load }],
			});
		}
		case 'disk': {
			// 半径 ro・内径 ri（半径）の円板の 4 分の 1。対称の面で止め、中心のまわりに load [min⁻¹] で回す
			const { ro, ri } = dims;
			const omega = 2 * Math.PI * load / 60;
			// 穴が小さすぎると、縁の折れ線の辺に比べてまわりの要素が粗く、穴の縁の応力が小さく出る（ri = ro/1000 で約 4 割）ので断る
			if (!((ri === 0 || ri >= ro / DISK_RI_RATIO) && ri <= ro * 19 / 20 && load > 0 && omega <= CAE_LIMITS.omega)) return null;
			const outer = quarterArc(ro);
			const outline: Vec2[] = ri > 0 ? [...outer, ...quarterArc(ri).reverse()] : [[0, 0], ...outer];
			// x 軸の上の辺（最後の点 → 外の円弧の始め、または中心 → 外の円弧）と、y 軸の上の辺
			const bottom = ri > 0 ? outline.length - 1 : 0;
			const left = ri > 0 ? QUARTER_SEGS : outline.length - 1;
			return finalizeModel(baseModel(outline, {
				supports: [{ target: { kind: 'edge', i: bottom }, fix: 'y' }, { target: { kind: 'edge', i: left }, fix: 'x' }],
				body: { ax: 0, ay: 0, omega, cx: 0, cy: 0 },
			}));
		}
		case 'cylinder': {
			// 内半径 ri・外半径 ro の厚肉円筒の、長さ ro − ri の分（軸対称）。内面を load [MPa] で押し、下の端だけを軸の向きに止める
			// （端は自由に伸びるので σz = 0 で、応力はどの高さでもラメの式になる）
			const { ri, ro } = dims;
			if (!(ri >= ro / CYLINDER_RI_RATIO && ri <= ro * 999 / 1000 && load >= 0 && load <= CAE_LIMITS.pressure)) return null;
			const l = ro - ri;
			return finalizeModel(baseModel([[ri, 0], [ro, 0], [ro, l], [ri, l]], {
				plane: 'axisym',
				supports: [{ target: { kind: 'edge', i: 0 }, fix: 'y' }],
				pressures: load > 0 ? [{ target: { kind: 'edge', i: 3 }, p: load }] : [],
			}));
		}
		default: return assertNever(preset);
	}
}

const DEFAULT_DIMS: Record<CaePreset, Record<string, number>> = {
	'plate-hole': { w: 200, h: 100, r: 10 },
	'cantilever': { l: 100, h: 10 },
	'l-bracket': { a: 100, b: 30 },
	'notch': { w: 200, h: 60, d: 10, r: 4 },
	'column': { l: 200, h: 10 },
	'disk': { ro: 100, ri: 20 },
	'cylinder': { ri: 50, ro: 100 },
};

const DEFAULT_LOAD: Record<CaePreset, number> = {
	'plate-hole': 10e3,
	'cantilever': 100,
	'l-bracket': 1e3,
	'notch': 5e3,
	'column': 500,
	'disk': 1e4,
	'cylinder': 10,
};

/**
 * 編集ページの初めの形とひな形の荷重（単位は PRESET_LOADS）。初めの材料の鋼（SS400、降伏応力 245 MPa）で、最大のミーゼス応力が降伏応力より小さくなる大きさ。
 * $[cae] で荷重を書かないときの値（DEFAULT_LOAD）は、前からのノートの結果が変わるので変えない
 */
export const EDITOR_LOAD: Record<CaePreset, number> = {
	'plate-hole': 5e3,
	'cantilever': 30,
	'l-bracket': 100,
	'notch': 3e3,
	'column': 500,
	'disk': 1e4,
	'cylinder': 50,
};

/** ひな形の既定の寸法 [mm]（キーは MFM の引数の名前）と、$[cae] の既定の荷重（単位は PRESET_LOADS） */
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
		parts.push(`${PRESET_LOADS[preset].key}=${load}`);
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

/** 熱い側と冷たい側を、支えと荷重の場所では決められない形（厚肉円筒は内面と外面。2026.12.0-mech.8） */
const HEAT_ENDS: Partial<Record<CaePreset, { hot: CaeTarget[]; cold: CaeTarget[] }>> = {
	'cylinder': { hot: [{ kind: 'edge', i: 3 }], cold: [{ kind: 'edge', i: 1 }] },
};

/**
 * 決まった形に熱の条件を付ける（mech.6）。熱い側（支えの辺・穴）は温度 Th、冷たい側（荷重の辺・穴）は、熱伝達率 htc があれば
 * 熱伝達（まわり Tinf）、無ければ温度 Tc。ほかの辺は断熱。頂点の支え（向きを止めるだけのもの）は使わない
 */
export function presetHeat(preset: CaePreset, model: CaeModel, o: { Th: number; Tc: number; htc: number | null; Tinf: number; T0: number; time: number | null; k?: number; c?: number }): CaeHeat {
	const def = heatDefaults(model.material);
	const bcs: CaeHeatBc[] = [];
	const { hot, cold } = HEAT_ENDS[preset] ?? { hot: model.supports.map(s => s.target), cold: model.loads.map(l => l.target) };
	for (const target of hot) if (target.kind !== 'vertex') bcs.push({ target, kind: 'temp', T: o.Th });
	for (const target of cold) {
		if (target.kind === 'vertex') continue;
		bcs.push(o.htc != null ? { target, kind: 'conv', h: o.htc, Tinf: o.Tinf } : { target, kind: 'temp', T: o.Tc });
	}
	return { k: o.k ?? def.k, c: o.c ?? def.c, T0: o.T0, bcs, time: o.time };
}

/** 軸対称の応力の名前（show=） */
const SHOW_POLAR: Record<string, CaeQuantity> = { sr: 'sx', sz: 'sy', trz: 'txy' };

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
	const loadKey = PRESET_LOADS[preset].key;
	let analysis: CaeAnalysis = 'static';
	let show: CaeQuantity | null = null;
	let polarShow = false;
	const extra: Partial<CaeModel> = {};
	const heatOpts: Parameters<typeof presetHeat>[2] = { Th: 100, Tc: 20, htc: null, Tinf: 20, T0: 20, time: null };
	let heatKeys = false;
	let pinGiven = false;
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
			const v = ZERO_DIMS[preset]?.includes(key) && Number(value) === 0 ? 0 : readLength(value);
			if (v == null) return null;
			dims[key] = v;
		} else if (key === 'load' || key === 'p' || key === 'f') {
			if (loadKey !== 'load') return null;
			const v = readForce(value);
			if (v == null) return null;
			load = v;
		} else if (key === 'rpm') {
			if (loadKey !== 'rpm') return null;
			const v = finiteNumber(value);
			if (v == null) return null;
			load = v;
		} else if (key === 'pin') {
			if (loadKey !== 'pin') return null;
			const v = readPressure(value);
			if (v == null) return null;
			load = v;
			pinGiven = true;
		} else if (preset === 'cylinder' && (key === 't' || key === 'plane')) {
			// 軸対称では板の厚さを使わず、2 次元の考え方も替えられない
			return null;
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
			if (value !== 'static' && value !== 'modal' && value !== 'buckling' && value !== 'topology' && value !== 'heat') return null;
			analysis = value;
		} else if (key === 'show') {
			// 軸対称の応力は、画面のボタンと同じ σr・σz・τrz の名前でも読む
			polarShow = Object.hasOwn(SHOW_POLAR, value) || value === 'st';
			const q = Object.hasOwn(SHOW_POLAR, value) ? SHOW_POLAR[value] : value;
			if (!['mises', 'sx', 'sy', 'st', 'txy', 'disp', 'temp', 'flux'].includes(q)) return null;
			show = q as CaeQuantity;
		} else {
			return null;
		}
	}
	if (!PRESET_ANALYSES[preset].includes(analysis)) return null;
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
	// 熱伝導の円筒に、書いていない内圧を付けない（その温度で熱応力を解いたときに、黙って足されないように）
	if (isHeat && loadKey === 'pin' && !pinGiven) load = 0;
	const model = presetModel(preset, dims, load);
	if (model == null) return null;
	const full: CaeModel = finalizeModel({ ...model, ...extra });
	// σr・σz・τrz・σθ を出すのは軸対称だけ
	if (polarShow && !isAxisym(full)) return null;
	if (isHeat) full.heat = presetHeat(preset, full, heatOpts);
	return { preset, model: full, analysis, show: show ?? (isHeat ? 'temp' : 'mises'), dims: Object.entries(dims), load, loadUnit: PRESET_LOADS[preset].unit };
}

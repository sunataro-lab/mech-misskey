/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE（平面の応力解析）の形のデータ（Mech-Misskey で追加。mech.5）。
// 単位は mm・N・MPa・t（質量）・s。ノートに添付する JSON のファイル（*.mechcae.json）もこの形。
// 軸対称（2026.12.0-mech.8）では、外形を r–z の半断面とみなす（x が半径 r、y が回転軸 z）。
// 直交異方性の材料（mech.8）を使うモデルだけ version 2、体積力・圧力・軸対称（2026.12.0-mech.8）のどれかを使うモデルだけ version 3 で書く
// （前の版の読み手は、知らない version のファイルを開けない）。version は中身から決める（modelVersion）

import { LAMINA_PRESETS, LAYUP_MAX_LENGTH, abd, invert, laminaProblem, parseLayup } from '@/utility/composite.js';
import type { Abd, M3 } from '@/utility/composite.js';
import type { Lamina, LaminaKey } from '@/utility/composite.js';

export { CAE_FILE_SUFFIX, isCaeFile } from '@/utility/cae-file.js';

export type Vec2 = [number, number];

export type CaeTarget =
	| { kind: 'edge'; i: number }
	| { kind: 'hole'; i: number }
	| { kind: 'vertex'; i: number };

export type CaeMaterial = {
	name: string;
	/** ヤング率 [MPa] */
	E: number;
	nu: number;
	/** 密度 [kg/m³] */
	rho: number;
	/** 線膨張係数 [1/K] */
	alpha: number;
	/** 降伏応力 [MPa] */
	sy: number;
};

/**
 * 直交異方性の材料（mech.8。繊維の向きがそろった一方向材の板）。値は composite.ts の層と同じ並びと単位（MPa、1/K）。
 * angle は繊維の向き（x 軸から反時計回り、度）。平面応力だけ。密度 rho [kg/m³] は質量（固有振動・熱容量）に使う。
 * 熱伝導は等方のまま（熱伝導率と比熱は heat の値）
 */
export type CaeOrtho = Omit<Lamina, 't'> & {
	name: string;
	rho: number;
	angle: number;
	/**
	 * 積層の並び（mech.2、2026-12-16 のユーザーの要望）。書き方は composite.ts の parseLayup（例 `(0/±45/90)s`）。
	 * 各層の向きは、この角度に angle を足したもの。無ければ一方向材の 1 枚。
	 * 板は面内だけで解くので、剛性は A/h、熱のひずみは A⁻¹·N_T·ΔT（曲げとの連成 B は入れない。対称の積層なら B = 0）
	 */
	layup?: string;
};

/**
 * 体積力（2026.12.0-mech.8）。重力や加速度による一様な力 ρ·(ax, ay) と、点 (cx, cy) のまわりの回転による遠心力 ρ·ω²·r。
 * 加速する物に乗って見るときは、加速度と逆の向きを入れる（慣性力の向き）
 */
export type CaeBody = {
	/** 加速度 [m/s²]（この向きに力がかかる。重力なら ay = −9.81） */
	ax: number;
	ay: number;
	/** 角速度 [rad/s] */
	omega: number;
	/** 回転の中心 [mm] */
	cx: number;
	cy: number;
};

/** 圧力 [MPa]（2026.12.0-mech.8）。辺か穴の縁に、面に垂直にかかる。形を押す向きが正 */
export type CaePressure = { target: CaeTarget; p: number };

/** 2 次元の考え方。平面応力、平面ひずみ、軸対称（2026.12.0-mech.8） */
export type CaePlane = 'stress' | 'strain' | 'axisym';

/** switch で全部の場合を書いたことを、型で確かめる */
export function assertNever(v: never): never {
	throw new Error(`unexpected: ${String(v)}`);
}

export type CaeModel = {
	type: 'mech-cae';
	/** 体積力か圧力があるか、軸対称なら 3、そうでなくて直交異方性の材料があれば 2、どちらも無ければ 1（modelVersion で決める） */
	version: 1 | 2 | 3;
	/** 外形の多角形（反時計回りにそろえる） [mm] */
	outline: Vec2[];
	/** 円の穴 [mm] */
	holes: { x: number; y: number; r: number }[];
	supports: { target: CaeTarget; fix: 'x' | 'y' | 'xy' }[];
	/** 荷重（その辺・穴にかかる合計の力） [N]。軸対称では、fy は 1 周分の合力、fx は半径方向の力の大きさを 1 周で足したもの */
	loads: { target: CaeTarget; fx: number; fy: number }[];
	material: CaeMaterial;
	/** 板の厚さ [mm]（軸対称では使わない） */
	thickness: number;
	plane: CaePlane;
	/** 温度の変化（一様） [K] */
	dT: number;
	/** 要素の大きさのめやす [mm]（null なら自動） */
	meshSize: number | null;
	/** 熱伝導の条件（mech.6。無ければ熱の解析はできない） */
	heat?: CaeHeat;
	/** 直交異方性の材料（mech.8）。あれば弾性と熱膨張はこちらを使う */
	ortho?: CaeOrtho;
	/** 体積力（2026.12.0-mech.8） */
	body?: CaeBody;
	/** 圧力（2026.12.0-mech.8）。荷重と合わせて CAE_LIMITS.loads まで */
	pressures?: CaePressure[];
};

/** 体積力がかかるか（全部 0 なら、無いのと同じ） */
export function hasBody(m: Pick<CaeModel, 'body'>): boolean {
	return m.body != null && (m.body.ax !== 0 || m.body.ay !== 0 || m.body.omega !== 0);
}

/** 圧力がかかるか（0 の圧力は無いのと同じ） */
export function hasPressure(m: Pick<CaeModel, 'pressures'>): boolean {
	return m.pressures?.some(q => q.p !== 0) ?? false;
}

/** 軸対称のモデルか（2026.12.0-mech.8） */
export function isAxisym(m: { plane?: CaePlane }): boolean {
	return m.plane === 'axisym';
}

/** モデルの中身から決まる version */
export function modelVersion(m: Pick<CaeModel, 'body' | 'pressures' | 'ortho'> & { plane?: CaePlane }): 1 | 2 | 3 {
	if (hasBody(m) || hasPressure(m) || isAxisym(m)) return 3;
	return m.ortho != null ? 2 : 1;
}

/** version だけを中身に合わせる（編集の途中で使う。回転数を 0 にしても、入れてあった回転の中心は残す） */
export function syncVersion(m: CaeModel): CaeModel {
	return { ...m, version: modelVersion(m) };
}

/**
 * version を中身に合わせ、効かない欄（0 の体積力と圧力）を落とす。保存・共有・編集ページへの受け渡しでは必ずこれを通す
 * （版の数だけ古いままだと、前の版で自重が黙って抜けて解ける）
 */
export function finalizeModel(m: CaeModel): CaeModel {
	const out = syncVersion(m);
	if (!hasBody(m)) delete out.body;
	if (hasPressure(m)) out.pressures = m.pressures!.filter(q => q.p !== 0); else delete out.pressures;
	return out;
}

/**
 * 体積力の単位の換算。密度 [t/mm³] と、加速度 [mm/s²]・ω² [1/s²]。
 * ρ × 加速度が N/mm³、ρ × ω² × 距離 [mm] も N/mm³ になる（t·mm/s² = N）
 */
export function bodyInSolverUnits(m: CaeModel): { rho: number; ax: number; ay: number; omega2: number; cx: number; cy: number } | null {
	if (m.body == null || !hasBody(m)) return null;
	const b = m.body;
	return { rho: densityOf(m) * 1e-12, ax: b.ax * 1000, ay: b.ay * 1000, omega2: b.omega * b.omega, cx: b.cx, cy: b.cy };
}

/** 直交異方性の材料の例（composite.ts の 3 つ。向きは 0°） */
export function orthoPreset(key: LaminaKey, angle = 0): CaeOrtho {
	const p = LAMINA_PRESETS[key];
	return { name: p.name, rho: p.rho, E1: p.E1, E2: p.E2, G12: p.G12, nu12: p.nu12, a1: p.a1, a2: p.a2, Xt: p.Xt, Xc: p.Xc, Yt: p.Yt, Yc: p.Yc, S: p.S, angle };
}

/** 直交異方性の材料を層の形にする（厚さは使わないので 1） */
export function orthoLamina(o: CaeOrtho): Lamina {
	return { E1: o.E1, E2: o.E2, G12: o.G12, nu12: o.nu12, a1: o.a1, a2: o.a2, Xt: o.Xt, Xc: o.Xc, Yt: o.Yt, Yc: o.Yc, S: o.S, t: 1 };
}

/** 積層の層の向き [°]（angle を足したもの）。積層が無ければ [angle]。読めなければ null */
export function orthoPlies(o: CaeOrtho): number[] | null {
	if (o.layup == null) return [o.angle];
	const a = parseLayup(o.layup);
	return a == null ? null : a.map(x => x + o.angle);
}

/** 積層の ABD と、面内の剛性 A/h・その逆（3×3、行の順）。積層が読めない・解けなければ null */
export function orthoLaminate(o: CaeOrtho): { plies: number[]; r: Abd; Ah: M3; AhInv: M3 } | null {
	const plies = orthoPlies(o);
	if (plies == null) return null;
	const r = abd({ angles: plies, lamina: orthoLamina(o) });
	if (r == null) return null;
	const Ah = r.A.map(v => v / r.h);
	const inv = invert([[Ah[0], Ah[1], Ah[2]], [Ah[3], Ah[4], Ah[5]], [Ah[6], Ah[7], Ah[8]]]);
	if (inv == null) return null;
	return { plies, r, Ah, AhInv: inv.flat() };
}

/** 剛性が x 軸・y 軸について対称か（A16 = A26 = 0。向きが 0° か 90° の一方向材や、つり合った積層。2026.12.0-mech.8） */
export function isAxisSymmetricOrtho(o: CaeOrtho): boolean {
	const L = orthoLaminate(o);
	return L != null && Math.max(Math.abs(L.Ah[2]), Math.abs(L.Ah[5])) <= 1e-9 * Math.max(L.Ah[0], L.Ah[4]);
}

/** 質量に使う密度 [kg/m³]（直交異方性の材料があればその値） */
export function densityOf(m: CaeModel): number {
	return m.ortho?.rho ?? m.material.rho;
}

/** 直交異方性の材料を付ける・外す。版の数も合わせる（付けたら平面応力にする） */
export function withOrtho(m: CaeModel, ortho: CaeOrtho | null): CaeModel {
	const rest: CaeModel = { ...m };
	delete rest.ortho;
	if (ortho == null) return syncVersion(rest);
	return syncVersion({ ...rest, plane: 'stress', ortho });
}

/** 2 次元の考え方を替える。版の数も合わせる（2026.12.0-mech.8） */
export function withPlane(m: CaeModel, plane: CaePlane): CaeModel {
	return syncVersion({ ...m, plane });
}

/** 熱の境界の条件（mech.6）。書いていない辺・穴は断熱 */
export type CaeHeatBc =
	/** 温度を決める [°C]（頂点にも置ける） */
	| { target: CaeTarget; kind: 'temp'; T: number }
	/** 入ってくる熱流束 [W/m²]（正が入る向き） */
	| { target: CaeTarget; kind: 'flux'; q: number }
	/** 熱伝達（熱伝達率 h [W/(m²·K)] と、まわりの温度 Tinf [°C]） */
	| { target: CaeTarget; kind: 'conv'; h: number; Tinf: number };

/** 置き場所（target）を除いた熱の条件。種類ごとに外す（共用体にそのまま Omit をかけると、種類ごとの項目が消える） */
export type CaeHeatBcSpec = CaeHeatBc extends infer B ? B extends CaeHeatBc ? Omit<B, 'target'> : never : never;

/** 2 次元の熱伝導の条件（mech.6）。板の面の向きの出入りは無いものとする */
export type CaeHeat = {
	/** 熱伝導率 [W/(m·K)] */
	k: number;
	/** 比熱 [J/(kg·K)]（密度は材料の rho） */
	c: number;
	/** 初めの温度 [°C]（非定常のとき） */
	T0: number;
	bcs: CaeHeatBc[];
	/** 非定常で追う時間 [s]。null なら定常 */
	time: number | null;
};

/**
 * 用意した材料の代表値（目安）。値の出典:
 * 鋼 SS400 は降伏点を JIS G 3101（厚さ 16 mm 以下で 245 MPa 以上）、ヤング率は道路橋の設計で使う 2.0×10⁵ N/mm²（200 GPa）。
 * アルミニウム合金 A6061-T6 と チタン合金 Ti-6Al-4V（焼なまし）は ASM Aerospace Specification Metals の物性表（MatWeb）。
 * ABS は樹脂の一般的な値の目安（銘柄で大きく違う）。設計に使うときは、使う材料の規格・カタログの値を入れる
 */
export const CAE_MATERIALS: Record<string, CaeMaterial> = {
	steel: { name: 'SS400', E: 200000, nu: 0.3, rho: 7850, alpha: 11.7e-6, sy: 245 },
	al: { name: 'A6061-T6', E: 68900, nu: 0.33, rho: 2700, alpha: 23.6e-6, sy: 276 },
	ti: { name: 'Ti-6Al-4V', E: 113800, nu: 0.342, rho: 4430, alpha: 8.6e-6, sy: 880 },
	abs: { name: 'ABS', E: 2200, nu: 0.35, rho: 1050, alpha: 90e-6, sy: 40 },
};

/**
 * 熱の性質の代表値（目安。材料の名前ごと）。k は W/(m·K)、c は J/(kg·K)。
 * A6061-T6 と Ti-6Al-4V は ASM Aerospace Specification Metals の物性表（MatWeb）。鋼と ABS は一般的な値の目安。
 * 設計に使うときは、使う材料の規格・カタログの値を入れる
 */
export const CAE_HEAT_DEFAULTS: Record<string, { k: number; c: number }> = {
	'SS400': { k: 50, c: 470 },
	'A6061-T6': { k: 167, c: 896 },
	'Ti-6Al-4V': { k: 6.7, c: 526 },
	'ABS': { k: 0.17, c: 1400 },
};

/** 材料の熱の性質（表に無ければ鋼の値）。値を変えた材料（名前の末尾が *）は、もとの材料の値 */
export function heatDefaults(material: CaeMaterial): { k: number; c: number } {
	const base = material.name.endsWith(CAE_MATERIAL_EDITED) ? material.name.slice(0, -CAE_MATERIAL_EDITED.length) : material.name;
	return Object.hasOwn(CAE_HEAT_DEFAULTS, base) ? CAE_HEAT_DEFAULTS[base] : CAE_HEAT_DEFAULTS['SS400'];
}

/** 値を変えた材料の名前に付ける印（mech.6） */
export const CAE_MATERIAL_EDITED = '*';

/**
 * 材料の定数の範囲（mech.6）。E・ρ・σy は 0 より大きく、ν は 0〜0.49（0.5 で平面ひずみの式が割り切れなくなる。負の ν は扱わない）。
 * 単位は E・σy が MPa、ρ が kg/m³、α が 1/K。ファイルを読むときも、ノートの書き方と編集ページの入力も、この範囲で確かめる
 */
export const CAE_MATERIAL_RANGE = {
	E: [1e-3, 1e7],
	nu: [0, 0.49],
	rho: [1e-3, 1e5],
	alpha: [0, 1e-2],
	sy: [1e-3, 1e5],
} as const satisfies Record<string, readonly [number, number]>;

export type CaeMaterialKey = keyof typeof CAE_MATERIAL_RANGE;

/** 材料の定数が成り立たない理由。範囲の外ならその定数の名前、降伏応力がヤング率以上なら 'syE'、成り立てば null */
export function materialProblem(m: Pick<CaeMaterial, CaeMaterialKey>): CaeMaterialKey | 'syE' | null {
	for (const key of Object.keys(CAE_MATERIAL_RANGE) as CaeMaterialKey[]) {
		const [lo, hi] = CAE_MATERIAL_RANGE[key];
		const v = m[key];
		if (!(Number.isFinite(v) && v >= lo && v <= hi)) return key;
	}
	// 降伏ひずみ σy/E が 1 を超える材料は無い
	if (m.sy >= m.E) return 'syE';
	return null;
}

/** 編集ページの欄の単位。α は 10⁻⁶/K で入れる（入れやすさのため。中では 1/K） */
export const CAE_MATERIAL_INPUT_SCALE: Record<CaeMaterialKey, number> = { E: 1, nu: 1, rho: 1, alpha: 1e-6, sy: 1 };

/** 材料の値を編集ページの欄の値にする。α は 11.700000000000001 のような端が出ないよう 12 桁で丸める */
export function materialToDraft(m: CaeMaterial): Record<CaeMaterialKey, number> {
	const d = {} as Record<CaeMaterialKey, number>;
	for (const key of Object.keys(CAE_MATERIAL_INPUT_SCALE) as CaeMaterialKey[]) d[key] = Number((m[key] / CAE_MATERIAL_INPUT_SCALE[key]).toPrecision(12));
	return d;
}

/** 名前に「値を変えた」の印を付ける（40 字に収め、絵文字などを割らない） */
export function markMaterialEdited(name: string): string {
	if (name.endsWith(CAE_MATERIAL_EDITED)) return name;
	return Array.from(name).slice(0, 40 - CAE_MATERIAL_EDITED.length).join('') + CAE_MATERIAL_EDITED;
}

/**
 * 編集ページの欄（5 つ全部）から材料を作る。欄が今の値のまま（丸めて見せたものを含む）なら材料の値をそのまま使う。
 * 何も変わらなければ cur をそのまま返す。成り立つかは materialProblem で確かめる
 */
export function draftToMaterial(cur: CaeMaterial, draft: Record<CaeMaterialKey, number>): CaeMaterial {
	const shown = materialToDraft(cur);
	const next: CaeMaterial = { ...cur };
	let changed = false;
	for (const key of Object.keys(CAE_MATERIAL_INPUT_SCALE) as CaeMaterialKey[]) {
		if (draft[key] === shown[key]) continue;
		next[key] = draft[key] * CAE_MATERIAL_INPUT_SCALE[key];
		changed = true;
	}
	return changed ? { ...next, name: markMaterialEdited(cur.name) } : cur;
}

/** 長さ（穴の半径・板の厚さ・要素の大きさ）の下限 [mm]。編集ページの欄とファイルを読むときとで同じ値を使う */
export const CAE_LENGTH_MIN = 1e-3;

/** 長さの下限より小さい欄（$[cae] からはもっと小さい値も入る。ファイルにすると validateCaeModel で読めない） */
export function tooSmallLengths(m: Pick<CaeModel, 'thickness' | 'holes' | 'meshSize'>): ('thickness' | 'holeRadius' | 'meshSize')[] {
	return [
		...(m.thickness < CAE_LENGTH_MIN ? ['thickness' as const] : []),
		...(m.holes.some(h => h.r < CAE_LENGTH_MIN) ? ['holeRadius' as const] : []),
		...(m.meshSize != null && m.meshSize < CAE_LENGTH_MIN ? ['meshSize' as const] : []),
	];
}

/** 上限（端末が固まらないように） */
export const CAE_LIMITS = {
	outlineVertices: 64,
	holes: 12,
	supports: 32,
	/** 荷重と圧力を合わせた数 */
	loads: 32,
	heatBcs: 32,
	/** 座標の大きさ [mm] */
	coord: 1e5,
	force: 1e9,
	/** 圧力の大きさ [MPa] */
	pressure: 1e5,
	/** 体積力の加速度の大きさ [m/s²] */
	accel: 1e5,
	/** 角速度 [rad/s]（およそ 95 万 min⁻¹） */
	omega: 1e5,
	/** JSON のファイルの大きさ [byte] */
	fileBytes: 64 * 1024,
};

/** sessionStorage で編集ページにモデルを渡すときの鍵（添付の帯から開くとき） */
export const CAE_HANDOFF_KEY = 'mechCaeHandoff';

function num(v: unknown, lo: number, hi: number): number | null {
	return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
}

export function signedArea(poly: Vec2[]): number {
	let a = 0;
	for (let i = 0; i < poly.length; i++) {
		const [x0, y0] = poly[i];
		const [x1, y1] = poly[(i + 1) % poly.length];
		a += x0 * y1 - x1 * y0;
	}
	return a / 2;
}

export function polygonArea(poly: Vec2[]): number {
	return Math.abs(signedArea(poly));
}

/** 点が多角形の中か（偶奇の規則） */
export function pointInPolygon([x, y]: Vec2, poly: Vec2[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i];
		const [xj, yj] = poly[j];
		if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/** 点から線分までの距離 */
export function distToSegment([px, py]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): number {
	const dx = bx - ax;
	const dy = by - ay;
	const len2 = dx * dx + dy * dy;
	const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
	const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
	return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/**
 * 軸対称で r = 0（回転軸の上）とみなす半径の幅。いちばん大きい半径に対する割合。
 * 節点の数の上限があるので、軸の上でない節点がこの幅に入るほど要素は細かくならない
 */
const AXIS_RATIO = 1e-6;

/** 軸の上とみなす半径の上限 [mm]。軸の上かどうかは、どこでもこの値で決める（2026.12.0-mech.8） */
export function axisTolerance(m: Pick<CaeModel, 'outline'>): number {
	return AXIS_RATIO * m.outline.reduce((s, [x]) => Math.max(s, Math.abs(x)), 0);
}

/** 辺・頂点が回転軸の上にあるか（辺は両端とも。穴は軸に触れられないので false） */
export function onAxis(m: Pick<CaeModel, 'outline'>, t: CaeTarget): boolean {
	const n = m.outline.length;
	const tol = axisTolerance(m);
	switch (t.kind) {
		case 'edge': return m.outline[t.i][0] <= tol && m.outline[(t.i + 1) % n][0] <= tol;
		case 'vertex': return m.outline[t.i][0] <= tol;
		case 'hole': return false;
		default: return assertNever(t);
	}
}

/** 軸対称の形にならない理由（2026.12.0-mech.8）。axisRadius = 半径が負、axisOrtho = 直交異方性の材料 */
export type AxisymProblem = 'axisRadius' | 'axisOrtho';

/** 軸対称の形にならない理由（なるか、軸対称でなければ null） */
export function axisymProblem(m: CaeModel): AxisymProblem | null {
	if (!isAxisym(m)) return null;
	const tol = axisTolerance(m);
	if (m.outline.some(([x]) => x < -tol) || m.holes.some(h => h.x - h.r <= tol)) return 'axisRadius';
	return m.ortho != null ? 'axisOrtho' : null;
}

/**
 * 軸対称では使えない条件（2026.12.0-mech.8）。どれもその計算でだけ断る（別の計算の条件は、残っていても害が無い）。
 * axisHoleLoad = 穴への荷重（穴は輪の形の空洞なので、圧力だけ）、
 * axisLoad = 軸の上の辺への荷重・圧力（面積が 0）と、軸の上の頂点への半径方向の荷重、
 * axisSupport = 軸の上の辺で軸方向を止める支え（面積が 0）、axisBody = 半径方向の加速度か、z 軸のまわりでない回転、
 * axisHeat = 軸の上の辺・頂点への熱の条件（熱が通る面積が 0）
 */
export type AxisymConditionProblem = 'axisHoleLoad' | 'axisLoad' | 'axisSupport' | 'axisBody' | 'axisHeat';

/** 応力解析で使えない荷重・支え・体積力の理由（使えるか、軸対称でなければ null）。番号は合っているものとする */
export function axisymStaticProblem(m: CaeModel): AxisymConditionProblem | null {
	if (!isAxisym(m)) return null;
	for (const { target, fx, fy } of m.loads) {
		if (fx === 0 && fy === 0) continue;
		if (target.kind === 'hole') return 'axisHoleLoad';
		if (onAxis(m, target) && (target.kind === 'edge' || fx !== 0)) return 'axisLoad';
	}
	if ((m.pressures ?? []).some(q => q.p !== 0 && onAxis(m, q.target))) return 'axisLoad';
	// 面積 0 の線で受けることになり、変位も応力もメッシュの細かさだけで決まってしまう。頂点は、荷重を受けない位置決めに要るので断らない
	if (m.supports.some(({ target, fix }) => target.kind === 'edge' && fix !== 'x' && onAxis(m, target))) return 'axisSupport';
	if (m.body != null && (m.body.ax !== 0 || (m.body.omega !== 0 && m.body.cx !== 0))) return 'axisBody';
	return null;
}

/** 熱伝導で使えない条件の理由。温度も、入る熱と最高の温度がメッシュの細かさだけで決まってしまう */
export function axisymHeatProblem(m: CaeModel): AxisymConditionProblem | null {
	return isAxisym(m) && (m.heat?.bcs ?? []).some(b => onAxis(m, b.target)) ? 'axisHeat' : null;
}

export type CaeGeometry = 'ok' | 'outline' | 'selfIntersect' | 'hole' | 'target' | AxisymProblem;

/** 形として解けるか（自分と交わらない・穴が中にあり重ならない・支えと荷重の番号が合う・軸対称が成り立つ）。だめなら理由の名前 */
export function checkGeometry(m: CaeModel): CaeGeometry {
	const poly = m.outline;
	if (poly.length < 3 || polygonArea(poly) <= 0) return 'outline';
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i];
		const b = poly[(i + 1) % poly.length];
		if (Math.hypot(b[0] - a[0], b[1] - a[1]) === 0) return 'outline';
		for (let j = i + 2; j < poly.length; j++) {
			if (i === 0 && j === poly.length - 1) continue;
			if (segmentsCross(a, b, poly[j], poly[(j + 1) % poly.length])) return 'selfIntersect';
		}
	}
	for (let i = 0; i < m.holes.length; i++) {
		const h = m.holes[i];
		if (!pointInPolygon([h.x, h.y], poly)) return 'hole';
		for (let k = 0; k < poly.length; k++) {
			if (distToSegment([h.x, h.y], poly[k], poly[(k + 1) % poly.length]) < h.r * 1.05) return 'hole';
		}
		for (let j = 0; j < i; j++) {
			const g = m.holes[j];
			if (Math.hypot(h.x - g.x, h.y - g.y) < (h.r + g.r) * 1.05) return 'hole';
		}
	}
	if ((m.pressures ?? []).some(p => p.target.kind === 'vertex')) return 'target';
	const okTarget = (t: CaeTarget) => {
		if (t.kind === 'hole') return t.i >= 0 && t.i < m.holes.length;
		return t.i >= 0 && t.i < poly.length;
	};
	if (![...m.supports.map(s => s.target), ...m.loads.map(l => l.target), ...(m.pressures ?? []).map(p => p.target), ...(m.heat?.bcs ?? []).map(b => b.target)].every(okTarget)) return 'target';
	return axisymProblem(m) ?? 'ok';
}

/** 外形を反時計回りにする（辺の番号は、向きを変えたら付け直す） */
export function normalizeOrientation(m: CaeModel): CaeModel {
	if (signedArea(m.outline) >= 0) return m;
	const n = m.outline.length;
	// 頂点 i → n−1−i、辺 i（i → i+1）→ 辺 n−2−i（mod n）
	const mapEdge = (i: number) => ((n - 2 - i) % n + n) % n;
	const mapTarget = (t: CaeTarget): CaeTarget => t.kind === 'edge' ? { kind: 'edge', i: mapEdge(t.i) } : t.kind === 'vertex' ? { kind: 'vertex', i: n - 1 - t.i } : t;
	return {
		...m,
		outline: [...m.outline].reverse(),
		supports: m.supports.map(s => ({ ...s, target: mapTarget(s.target) })),
		loads: m.loads.map(l => ({ ...l, target: mapTarget(l.target) })),
		...(m.pressures != null ? { pressures: m.pressures.map(p => ({ ...p, target: mapTarget(p.target) })) } : {}),
		...(m.heat != null ? { heat: { ...m.heat, bcs: m.heat.bcs.map(b => ({ ...b, target: mapTarget(b.target) })) } } : {}),
	};
}

function readTarget(v: unknown): CaeTarget | null {
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	const i = num(o.i, 0, 1e4);
	if (i == null || !Number.isInteger(i)) return null;
	if (o.kind === 'edge' || o.kind === 'hole' || o.kind === 'vertex') return { kind: o.kind, i };
	return null;
}

/** 熱の条件を確かめる（mech.6）。だめなら null */
function readHeat(v: unknown): CaeHeat | null {
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	const k = num(o.k, 1e-3, 1e4);
	const c = num(o.c, 1, 1e5);
	const T0 = num(o.T0, -273, 1e4);
	const time = o.time == null ? null : num(o.time, 1e-3, 1e7);
	if (k == null || c == null || T0 == null || (o.time != null && time == null)) return null;
	if (!Array.isArray(o.bcs) || o.bcs.length > CAE_LIMITS.heatBcs) return null;
	const bcs: CaeHeatBc[] = [];
	for (const b of o.bcs) {
		if (typeof b !== 'object' || b == null) return null;
		const bb = b as Record<string, unknown>;
		const target = readTarget(bb.target);
		if (target == null) return null;
		if (bb.kind === 'temp') {
			const T = num(bb.T, -273, 1e4);
			if (T == null) return null;
			bcs.push({ target, kind: 'temp', T });
		} else if (bb.kind === 'flux' && target.kind !== 'vertex') {
			const q = num(bb.q, -1e9, 1e9);
			if (q == null) return null;
			bcs.push({ target, kind: 'flux', q });
		} else if (bb.kind === 'conv' && target.kind !== 'vertex') {
			const h = num(bb.h, 1e-3, 1e6);
			const Tinf = num(bb.Tinf, -273, 1e4);
			if (h == null || Tinf == null) return null;
			bcs.push({ target, kind: 'conv', h, Tinf });
		} else {
			return null;
		}
	}
	return { k, c, T0, bcs, time };
}

/** 直交異方性の材料を確かめる（mech.8）。範囲と、剛性が正定値か（composite.ts の laminaProblem）。だめなら null */
function readOrtho(v: unknown): CaeOrtho | null {
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	const keys = ['E1', 'E2', 'G12', 'nu12', 'a1', 'a2', 'Xt', 'Xc', 'Yt', 'Yc', 'S'] as const;
	const out = { name: typeof o.name === 'string' ? Array.from(o.name).slice(0, 40).join('') : '' } as CaeOrtho;
	for (const k of keys) {
		if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) return null;
		out[k] = o[k] as number;
	}
	const angle = num(o.angle, -90, 90);
	const rho = num(o.rho, ...CAE_MATERIAL_RANGE.rho);
	if (angle == null || rho == null) return null;
	out.angle = angle;
	out.rho = rho;
	if (laminaProblem(orthoLamina(out)) != null) return null;
	if (o.layup != null) {
		if (typeof o.layup !== 'string' || o.layup.length > LAYUP_MAX_LENGTH) return null;
		out.layup = o.layup;
		if (orthoLaminate(out) == null) return null;
	}
	return out;
}

/** 体積力を確かめる（2026.12.0-mech.8）。だめなら null */
function readBody(v: unknown): CaeBody | null {
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	const L = CAE_LIMITS;
	const ax = num(o.ax, -L.accel, L.accel);
	const ay = num(o.ay, -L.accel, L.accel);
	const omega = num(o.omega, -L.omega, L.omega);
	const cx = num(o.cx, -L.coord, L.coord);
	const cy = num(o.cy, -L.coord, L.coord);
	if (ax == null || ay == null || omega == null || cx == null || cy == null) return null;
	return { ax, ay, omega, cx, cy };
}

/** 圧力を確かめる（2026.12.0-mech.8）。だめなら null。room は荷重を除いた残りの数 */
function readPressures(v: unknown, room: number): CaePressure[] | null {
	if (!Array.isArray(v) || v.length > room) return null;
	const out: CaePressure[] = [];
	for (const e of v) {
		if (typeof e !== 'object' || e == null) return null;
		const o = e as Record<string, unknown>;
		const target = readTarget(o.target);
		const p = num(o.p, -CAE_LIMITS.pressure, CAE_LIMITS.pressure);
		if (target == null || target.kind === 'vertex' || p == null) return null;
		out.push({ target, p });
	}
	return out;
}

/** この版が読める version の最大。これより大きければ、新しい版で作られたファイル */
export const CAE_VERSION_MAX = 3;

/** 新しい版の Mech-Misskey で作られた CAE のファイルか（壊れたファイルと分けて知らせる。2026.12.0-mech.8） */
export function isNewerCaeModel(v: unknown): boolean {
	if (typeof v !== 'object' || v == null) return false;
	const o = v as Record<string, unknown>;
	return o.type === 'mech-cae' && typeof o.version === 'number' && Number.isInteger(o.version) && o.version > CAE_VERSION_MAX;
}

/** 読み込んだ JSON を確かめて形にする。だめなら null（知らない項目は捨てる） */
export function validateCaeModel(v: unknown): CaeModel | null {
	if (typeof v !== 'object' || v == null) return null;
	const o = v as Record<string, unknown>;
	if (o.type !== 'mech-cae' || (o.version !== 1 && o.version !== 2 && o.version !== 3)) return null;
	const L = CAE_LIMITS;
	if (!Array.isArray(o.outline) || o.outline.length < 3 || o.outline.length > L.outlineVertices) return null;
	const outline: Vec2[] = [];
	for (const p of o.outline) {
		if (!Array.isArray(p) || p.length !== 2) return null;
		const x = num(p[0], -L.coord, L.coord);
		const y = num(p[1], -L.coord, L.coord);
		if (x == null || y == null) return null;
		outline.push([x, y]);
	}
	const holes: CaeModel['holes'] = [];
	if (!Array.isArray(o.holes) || o.holes.length > L.holes) return null;
	for (const h of o.holes) {
		if (typeof h !== 'object' || h == null) return null;
		const hh = h as Record<string, unknown>;
		const x = num(hh.x, -L.coord, L.coord);
		const y = num(hh.y, -L.coord, L.coord);
		const r = num(hh.r, CAE_LENGTH_MIN, L.coord);
		if (x == null || y == null || r == null) return null;
		holes.push({ x, y, r });
	}
	const supports: CaeModel['supports'] = [];
	if (!Array.isArray(o.supports) || o.supports.length > L.supports) return null;
	for (const s of o.supports) {
		if (typeof s !== 'object' || s == null) return null;
		const ss = s as Record<string, unknown>;
		const target = readTarget(ss.target);
		if (target == null || (ss.fix !== 'x' && ss.fix !== 'y' && ss.fix !== 'xy')) return null;
		supports.push({ target, fix: ss.fix });
	}
	const loads: CaeModel['loads'] = [];
	if (!Array.isArray(o.loads) || o.loads.length > L.loads) return null;
	for (const l of o.loads) {
		if (typeof l !== 'object' || l == null) return null;
		const ll = l as Record<string, unknown>;
		const target = readTarget(ll.target);
		const fx = num(ll.fx, -L.force, L.force);
		const fy = num(ll.fy, -L.force, L.force);
		if (target == null || fx == null || fy == null) return null;
		loads.push({ target, fx, fy });
	}
	if (typeof o.material !== 'object' || o.material == null) return null;
	const mm = o.material as Record<string, unknown>;
	const material = {
		name: typeof mm.name === 'string' ? Array.from(mm.name).slice(0, 40).join('') : '',
		E: num(mm.E, ...CAE_MATERIAL_RANGE.E),
		nu: num(mm.nu, ...CAE_MATERIAL_RANGE.nu),
		rho: num(mm.rho, ...CAE_MATERIAL_RANGE.rho),
		alpha: num(mm.alpha, ...CAE_MATERIAL_RANGE.alpha),
		sy: num(mm.sy, ...CAE_MATERIAL_RANGE.sy),
	};
	if (material.E == null || material.nu == null || material.rho == null || material.alpha == null || material.sy == null) return null;
	if (material.sy >= material.E) return null;
	const thickness = num(o.thickness, CAE_LENGTH_MIN, 1e4);
	const dT = num(o.dT, -2000, 2000);
	const meshSize = o.meshSize == null ? null : num(o.meshSize, CAE_LENGTH_MIN, L.coord);
	if (thickness == null || dT == null || (o.plane !== 'stress' && o.plane !== 'strain' && o.plane !== 'axisym')) return null;
	if (o.meshSize != null && meshSize == null) return null;
	const heat = o.heat == null ? undefined : readHeat(o.heat);
	if (heat === null) return null;
	// version 1 は直交異方性の材料を持たない。version 2 は必ず持ち、平面応力。version 3 はどちらでもよい
	if (o.version === 1 && o.ortho != null) return null;
	const ortho = o.version === 2 || (o.version === 3 && o.ortho != null) ? readOrtho(o.ortho) : undefined;
	if (ortho === null || (ortho != null && o.plane !== 'stress')) return null;
	// 体積力・圧力・軸対称は version 3 だけが持ち、version 3 は少なくとも 1 つを使う（軸対称は、下の final.version で確かめる）
	if (o.version !== 3 && (o.body != null || o.pressures != null)) return null;
	const body = o.body == null ? undefined : readBody(o.body);
	const pressures = o.pressures == null ? undefined : readPressures(o.pressures, L.loads - loads.length);
	if (body === null || pressures === null) return null;
	const model: CaeModel = {
		type: 'mech-cae',
		version: 1,
		outline,
		holes,
		supports,
		loads,
		material: material as CaeMaterial,
		thickness,
		plane: o.plane,
		dT,
		meshSize,
		...(heat != null ? { heat } : {}),
		...(ortho != null ? { ortho } : {}),
		...(body != null ? { body } : {}),
		...(pressures != null ? { pressures } : {}),
	};
	const final = finalizeModel(model);
	if (final.version !== o.version) return null;
	return checkGeometry(final) === 'ok' ? normalizeOrientation(final) : null;
}

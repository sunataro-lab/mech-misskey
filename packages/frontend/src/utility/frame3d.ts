/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[frame3d nodes=0,0,0;0,0,3;4,0,3;4,0,0 members=1-2,2-3,3-4 fix=1,4 load=2:10,0,0]: 立体骨組み（Mech-Misskey で追加。mech.12）。
// 12 自由度の Euler–Bernoulli のはり要素（軸・ねじり・2 方向の曲げ）の剛性法で、節点の変位・回転、部材の端の力、反力を解く。
// Z が上。単位は座標 m・力 kN・モーメント kN·m・E GPa・断面 mm。
// 部材の局所軸: x' は i 端から j 端へ。y' は x' と Z を含む鉛直面の中で上向き（鉛直の部材では全体の X）、z' = x' × y'。
// beta= で x' のまわりに y'・z' を回す（全部の部材に同じ角）。
// 断面の Iz は z' まわり（x'–y' 面の曲げ）、Iy は y' まわり。rect:B×H は B が z' 向き、H が y' 向き（水平の部材では H が縦）。
// できないこと: 材端の解放（ピン接合の部材）、分布荷重・自重、ばね支点、強制変位、座屈・大変形、せん断変形（Timoshenko）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';
import { SingularError, SparseSolver, SparseSym } from '@/utility/mech-linear.js';

export const FRAME3D_MAX_LENGTH = 2000;
export const FRAME3D_MAX_NODES = 60;
export const FRAME3D_MAX_MEMBERS = 120;
const MAX_COORD = 1e4;
const MAX_LOAD = 1e9;
/**
 * 鉛直とみなす傾き（x' と Z のなす角の sin。1e-3 は約 0.057°、長さ 3 m で水平のずれ 3 mm）。
 * 前は |cos| > 1 − 1e-9（sin で約 4.5e-5）で、3 m の柱の頭が 1 mm ずれただけで y' が X から −Y に回り、
 * 長方形の断面では強軸と弱軸が入れ替わっていた
 */
const VERTICAL_SIN = 1e-3;
/** 既定のヤング率（鋼、GPa） */
export const DEFAULT_E = 200;
export const DEFAULT_NU = 0.3;
/** 既定の断面（一般構造用炭素鋼鋼管 114.3×4.5 の寸法） */
export const DEFAULT_SECTION = 'pipe:114.3x4.5';

export type Vec3 = [number, number, number];

export type Section = {
	kind: 'circle' | 'pipe' | 'rect' | 'box' | 'props';
	/** 断面積 [mm²] */
	A: number;
	/** y' まわりの断面 2 次モーメント [mm⁴] */
	Iy: number;
	/** z' まわり [mm⁴] */
	Iz: number;
	/** ねじり定数 [mm⁴] */
	J: number;
	/** 寸法（応力に使う。props では無い）[mm] */
	dims: number[];
};

export type Frame3dModel = {
	nodes: Vec3[];
	members: [number, number][];
	/** 支点: fix = 6 つとも止める、pin = 並進の 3 つだけ止める */
	supports: { node: number; kind: 'fix' | 'pin' }[];
	/** 荷重 [kN, kN·m]: Fx, Fy, Fz, Mx, My, Mz */
	loads: { node: number; f: [number, number, number, number, number, number] }[];
	/** ヤング率 [GPa] */
	E: number;
	nu: number;
	section: Section;
	/** 部材の回転角 [°] */
	beta: number;
	/** プリセットの名前（書いたときだけ） */
	preset: string | null;
};

export type Frame3dErrorCode =
	| 'syntax' // 読めない（detail にキー）
	| 'tooLong'
	| 'tooManyNodes'
	| 'tooManyMembers'
	| 'section' // 断面が読めない・おかしい
	| 'material' // E・nu がおかしい
	| 'member' // 部材の番号・重なり・長さ 0（detail に部材）
	| 'noSupport'
	| 'noLoad'
	| 'mechanism'; // 剛性行列が特異（支えが足りない・機構）

export class Frame3dError extends Error {
	constructor(public code: Frame3dErrorCode, public detail = '') {
		super(`frame3d: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 断面を読む（circle:D、pipe:D×t、rect:B×H、box:B×H×t。x か × で区切る） */
export function parseSection(src: string): Section | null {
	const m = /^(circle|pipe|rect|box):([0-9.eE+\-x×*]+)$/i.exec(src.trim());
	if (m == null) return null;
	const kind = m[1].toLowerCase() as Section['kind'];
	const dims = m[2].split(/[x×*]/i).map(finiteNumber);
	if (dims.some(d => d == null || !(d > 0) || d > 1e5)) return null;
	const d = dims as number[];
	const pi = Math.PI;
	switch (kind) {
		case 'circle': {
			if (d.length !== 1) return null;
			const [D] = d;
			const I = pi * D ** 4 / 64;
			return { kind, A: pi * D ** 2 / 4, Iy: I, Iz: I, J: 2 * I, dims: d };
		}
		case 'pipe': {
			if (d.length !== 2) return null;
			const [D, t] = d;
			if (!(2 * t < D)) return null;
			const di = D - 2 * t;
			const I = pi * (D ** 4 - di ** 4) / 64;
			return { kind, A: pi * (D ** 2 - di ** 2) / 4, Iy: I, Iz: I, J: 2 * I, dims: d };
		}
		case 'rect': {
			if (d.length !== 2) return null;
			const [B, H] = d;
			// 長方形のねじり定数（Roark の近似 J = a b³ (1/3 − 0.21 (b/a)(1 − b⁴/(12 a⁴)))、a ≥ b）
			const a = Math.max(B, H);
			const b = Math.min(B, H);
			const J = a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4)));
			return { kind, A: B * H, Iy: H * B ** 3 / 12, Iz: B * H ** 3 / 12, J, dims: d };
		}
		case 'box': {
			if (d.length !== 3) return null;
			const [B, H, t] = d;
			if (!(2 * t < B && 2 * t < H)) return null;
			const bi = B - 2 * t;
			const hi = H - 2 * t;
			// 薄肉の閉断面（Bredt）: J = 4 Am² t / s、Am は板厚の中心で囲む面積、s はその周の長さ
			const Am = (B - t) * (H - t);
			const s = 2 * ((B - t) + (H - t));
			return { kind, A: B * H - bi * hi, Iy: (H * B ** 3 - hi * bi ** 3) / 12, Iz: (B * H ** 3 - bi * hi ** 3) / 12, J: 4 * Am ** 2 * t / s, dims: d };
		}
	}
	return null;
}

type Preset = { nodes: Vec3[]; members: [number, number][]; supports: Frame3dModel['supports']; loads: Frame3dModel['loads'] };

function presetModel(kind: string, kv: Map<string, string>): Preset {
	const num = (key: string, def: number, lo: number, hi: number): number => {
		const s = kv.get(key);
		if (s == null) return def;
		const v = finiteNumber(s);
		if (v == null || v < lo || v > hi) throw new Frame3dError('syntax', key);
		return v;
	};
	const P = num('P', 10, -MAX_LOAD, MAX_LOAD);
	if (kind === 'cantilever') {
		const L = num('L', 3, 0.01, MAX_COORD);
		return {
			nodes: [[0, 0, 0], [L, 0, 0]],
			members: [[0, 1]],
			supports: [{ node: 0, kind: 'fix' }],
			loads: [{ node: 1, f: [0, 0, -P, 0, 0, 0] }],
		};
	}
	if (kind === 'portal') {
		// 4 本柱の門形（机の形）。上の角の 1 つに X 向きの水平力
		const span = num('span', 6, 0.01, MAX_COORD);
		const depth = num('depth', 4, 0.01, MAX_COORD);
		const h = num('h', 4, 0.01, MAX_COORD);
		const base: [number, number][] = [[0, 0], [span, 0], [span, depth], [0, depth]];
		const nodes: Vec3[] = [...base.map(([x, y]) => [x, y, 0] as Vec3), ...base.map(([x, y]) => [x, y, h] as Vec3)];
		const members: [number, number][] = [[0, 4], [1, 5], [2, 6], [3, 7], [4, 5], [5, 6], [6, 7], [7, 4]];
		return { nodes, members, supports: [0, 1, 2, 3].map(node => ({ node, kind: 'fix' as const })), loads: [{ node: 4, f: [P, 0, 0, 0, 0, 0] }] };
	}
	// tower: 正方形の格子の塔。各段に柱 4・水平材 4・各面の X ブレース 8。頂部に X 向きの水平力を 4 点に分ける
	const w = num('w', 2, 0.01, MAX_COORD);
	const h = num('h', 12, 0.01, MAX_COORD);
	const levels = num('levels', 4, 1, 6);
	if (!Number.isInteger(levels)) throw new Frame3dError('syntax', 'levels');
	const ring: [number, number][] = [[0, 0], [w, 0], [w, w], [0, w]];
	const nodes: Vec3[] = [];
	for (let k = 0; k <= levels; k++) for (const [x, y] of ring) nodes.push([x, y, h * k / levels]);
	const members: [number, number][] = [];
	for (let k = 0; k < levels; k++) {
		const lo = 4 * k;
		const hi = 4 * (k + 1);
		for (let c = 0; c < 4; c++) members.push([lo + c, hi + c]);
		for (let c = 0; c < 4; c++) members.push([hi + c, hi + (c + 1) % 4]);
		for (let c = 0; c < 4; c++) {
			members.push([lo + c, hi + (c + 1) % 4]);
			members.push([lo + (c + 1) % 4, hi + c]);
		}
	}
	const top = 4 * levels;
	return {
		nodes,
		members,
		supports: [0, 1, 2, 3].map(node => ({ node, kind: 'pin' as const })),
		loads: [0, 1, 2, 3].map(c => ({ node: top + c, f: [P / 4, 0, 0, 0, 0, 0] as [number, number, number, number, number, number] })),
	};
}

const PRESETS = ['portal', 'tower', 'cantilever'];
const PRESET_KEYS: Record<string, string[]> = {
	portal: ['span', 'depth', 'h', 'P'],
	tower: ['w', 'h', 'levels', 'P'],
	cantilever: ['L', 'P'],
};
const COMMON_KEYS = ['E', 'nu', 'sec', 'A', 'Iy', 'Iz', 'J', 'beta'];
const MODEL_KEYS = ['nodes', 'members', 'fix', 'pin', 'load'];

function nodeList(s: string | undefined, n: number, key: string): number[] {
	if (s == null || s === '') return [];
	const out: number[] = [];
	for (const part of s.split(',')) {
		const v = finiteNumber(part);
		if (v == null || !Number.isInteger(v) || v < 1 || v > n) throw new Frame3dError('syntax', key);
		out.push(v - 1);
	}
	return out;
}

/**
 * `$[frame3d …]` の中身を読む。節点は 1 から数える。
 * nodes=x,y,z;… members=i-j,… fix=… pin=… load=節点:Fx,Fy,Fz[,Mx,My,Mz];… と、
 * E=（GPa）nu= sec=pipe:D×t（または A= Iy= Iz= J= を mm で）beta=（°）。
 * 部材を書かずに portal・tower・cantilever と書くと決まった形
 */
export function parseFrame3d(src: string): Frame3dModel {
	const text = src.replace(/−/g, '-').trim();
	if (text === '') throw new Frame3dError('syntax');
	if (text.length > FRAME3D_MAX_LENGTH) throw new Frame3dError('tooLong');
	const { kv, rest, dup } = splitKeyValues(text);
	if (dup.length > 0) throw new Frame3dError('syntax', dup[0]);
	let preset: string | null = null;
	let base: Preset;
	if (rest.length === 1 && PRESETS.includes(rest[0].toLowerCase())) {
		preset = rest[0].toLowerCase();
		for (const k of kv.keys()) if (!COMMON_KEYS.includes(k) && !PRESET_KEYS[preset].includes(k)) throw new Frame3dError('syntax', k);
		base = presetModel(preset, kv);
	} else {
		if (rest.length > 0) throw new Frame3dError('syntax', rest[0]);
		for (const k of kv.keys()) if (!COMMON_KEYS.includes(k) && !MODEL_KEYS.includes(k)) throw new Frame3dError('syntax', k);
		const nodes: Vec3[] = [];
		for (const part of (kv.get('nodes') ?? '').split(';')) {
			if (part === '') continue;
			const c = part.split(',').map(finiteNumber);
			if (c.length !== 3 || c.some(v => v == null || Math.abs(v) > MAX_COORD)) throw new Frame3dError('syntax', 'nodes');
			nodes.push(c as Vec3);
			if (nodes.length > FRAME3D_MAX_NODES) throw new Frame3dError('tooManyNodes');
		}
		if (nodes.length < 2) throw new Frame3dError('syntax', 'nodes');
		const members: [number, number][] = [];
		for (const part of (kv.get('members') ?? '').split(',')) {
			if (part === '') continue;
			const mm = /^(\d+)-(\d+)$/.exec(part);
			if (mm == null) throw new Frame3dError('syntax', 'members');
			const a = Number(mm[1]) - 1;
			const b = Number(mm[2]) - 1;
			if (a < 0 || b < 0 || a >= nodes.length || b >= nodes.length || a === b) throw new Frame3dError('member', part);
			if (members.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) throw new Frame3dError('member', part);
			members.push([a, b]);
			if (members.length > FRAME3D_MAX_MEMBERS) throw new Frame3dError('tooManyMembers');
		}
		if (members.length === 0) throw new Frame3dError('syntax', 'members');
		const supports: Frame3dModel['supports'] = [];
		for (const kind of ['fix', 'pin'] as const) {
			for (const node of nodeList(kv.get(kind), nodes.length, kind)) {
				if (supports.some(s => s.node === node)) throw new Frame3dError('syntax', kind);
				supports.push({ node, kind });
			}
		}
		const loads: Frame3dModel['loads'] = [];
		for (const part of (kv.get('load') ?? '').split(';')) {
			if (part === '') continue;
			const m = /^(\d+):(.*)$/.exec(part);
			if (m == null) throw new Frame3dError('syntax', 'load');
			const node = Number(m[1]) - 1;
			const vals = m[2].split(',').map(finiteNumber);
			if (node < 0 || node >= nodes.length || (vals.length !== 3 && vals.length !== 6) || vals.some(v => v == null || Math.abs(v) > MAX_LOAD)) throw new Frame3dError('syntax', 'load');
			const f = [0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number];
			vals.forEach((v, i) => { f[i] = v as number; });
			loads.push({ node, f });
			if (loads.length > FRAME3D_MAX_NODES) throw new Frame3dError('syntax', 'load');
		}
		base = { nodes, members, supports, loads };
	}

	const E = kv.has('E') ? finiteNumber(kv.get('E')) : DEFAULT_E;
	const nu = kv.has('nu') ? finiteNumber(kv.get('nu')) : DEFAULT_NU;
	if (E == null || !(E > 0) || E > 1e4 || nu == null || !(nu > -1) || !(nu < 0.5)) throw new Frame3dError('material');
	const beta = kv.has('beta') ? finiteNumber(kv.get('beta')) : 0;
	if (beta == null || Math.abs(beta) > 360) throw new Frame3dError('syntax', 'beta');

	let section: Section | null;
	const direct = ['A', 'Iy', 'Iz', 'J'].filter(k => kv.has(k));
	if (direct.length > 0) {
		if (direct.length !== 4 || kv.has('sec')) throw new Frame3dError('section');
		const [A, Iy, Iz, J] = ['A', 'Iy', 'Iz', 'J'].map(k => finiteNumber(kv.get(k)));
		if ([A, Iy, Iz, J].some(v => v == null || !(v > 0) || v > 1e18)) throw new Frame3dError('section');
		section = { kind: 'props', A: A!, Iy: Iy!, Iz: Iz!, J: J!, dims: [] };
	} else {
		section = parseSection(kv.get('sec') ?? DEFAULT_SECTION);
		if (section == null) throw new Frame3dError('section');
	}

	const model: Frame3dModel = { ...base, E, nu, section, beta, preset };
	if (model.nodes.length > FRAME3D_MAX_NODES) throw new Frame3dError('tooManyNodes');
	if (model.members.length > FRAME3D_MAX_MEMBERS) throw new Frame3dError('tooManyMembers');
	for (const [a, b] of model.members) {
		const p = model.nodes[a];
		const q = model.nodes[b];
		if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-9) throw new Frame3dError('member', `${a + 1}-${b + 1}`);
	}
	if (model.supports.length === 0) throw new Frame3dError('noSupport');
	if (model.loads.length === 0 || model.loads.every(l => l.f.every(v => v === 0))) throw new Frame3dError('noLoad');
	return model;
}

/** 部材の局所軸（x'・y'・z' の単位ベクトル）と長さ */
export function memberAxes(p: Vec3, q: Vec3, betaDeg: number): { ex: Vec3; ey: Vec3; ez: Vec3; L: number } {
	const d: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
	const L = Math.hypot(...d);
	const ex: Vec3 = [d[0] / L, d[1] / L, d[2] / L];
	let ey: Vec3;
	if (Math.hypot(ex[0], ex[1]) < VERTICAL_SIN) {
		// X から x' の成分を除いて正規化（ちょうど鉛直なら X のまま。少し傾いても y' は x' に直交し、傾きに対して連続）
		const t: Vec3 = [1 - ex[0] * ex[0], -ex[0] * ex[1], -ex[0] * ex[2]];
		const n = Math.hypot(...t);
		ey = [t[0] / n, t[1] / n, t[2] / n];
	} else {
		// Z から x' の成分を除いて正規化（x' と Z を含む鉛直面の中で上向き）
		const t: Vec3 = [-ex[2] * ex[0], -ex[2] * ex[1], 1 - ex[2] * ex[2]];
		const n = Math.hypot(...t);
		ey = [t[0] / n, t[1] / n, t[2] / n];
	}
	let ez = cross(ex, ey);
	if (betaDeg !== 0) {
		const b = betaDeg * Math.PI / 180;
		const c = Math.cos(b);
		const s = Math.sin(b);
		const ny: Vec3 = [c * ey[0] + s * ez[0], c * ey[1] + s * ez[1], c * ey[2] + s * ez[2]];
		const nz: Vec3 = [-s * ey[0] + c * ez[0], -s * ey[1] + c * ez[1], -s * ey[2] + c * ez[2]];
		ey = ny;
		ez = nz;
	}
	return { ex, ey, ez, L };
}

function cross(a: Vec3, b: Vec3): Vec3 {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** 局所座標の要素剛性（12×12）。自由度は端ごとに u, v, w, θx, θy, θz */
function localStiffness(L: number, EA: number, GJ: number, EIy: number, EIz: number): number[][] {
	const k = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
	const set = (i: number, j: number, v: number) => { k[i][j] = v; k[j][i] = v; };
	// 軸
	set(0, 0, EA / L); set(6, 6, EA / L); set(0, 6, -EA / L);
	// ねじり
	set(3, 3, GJ / L); set(9, 9, GJ / L); set(3, 9, -GJ / L);
	// x'–y' 面の曲げ（v, θz）
	const a = EIz / L ** 3;
	set(1, 1, 12 * a); set(7, 7, 12 * a); set(1, 7, -12 * a);
	set(1, 5, 6 * L * a); set(1, 11, 6 * L * a); set(5, 7, -6 * L * a); set(7, 11, -6 * L * a);
	set(5, 5, 4 * L * L * a); set(11, 11, 4 * L * L * a); set(5, 11, 2 * L * L * a);
	// x'–z' 面の曲げ（w, θy）。θy = −dw/dx なので連成の符号が逆
	const c = EIy / L ** 3;
	set(2, 2, 12 * c); set(8, 8, 12 * c); set(2, 8, -12 * c);
	set(2, 4, -6 * L * c); set(2, 10, -6 * L * c); set(4, 8, 6 * L * c); set(8, 10, 6 * L * c);
	set(4, 4, 4 * L * L * c); set(10, 10, 4 * L * L * c); set(4, 10, 2 * L * L * c);
	return k;
}

/** 全体座標のベクトル（12）を局所へ */
function toLocal(ax: { ex: Vec3; ey: Vec3; ez: Vec3 }, g: ArrayLike<number>): number[] {
	const out = new Array<number>(12);
	for (let b = 0; b < 4; b++) {
		const o = 3 * b;
		const v: Vec3 = [g[o], g[o + 1], g[o + 2]];
		out[o] = dot(ax.ex, v);
		out[o + 1] = dot(ax.ey, v);
		out[o + 2] = dot(ax.ez, v);
	}
	return out;
}

/** 局所のベクトル（12）を全体へ */
function toGlobal(ax: { ex: Vec3; ey: Vec3; ez: Vec3 }, l: ArrayLike<number>): number[] {
	const out = new Array<number>(12);
	for (let b = 0; b < 4; b++) {
		const o = 3 * b;
		for (let c = 0; c < 3; c++) out[o + c] = ax.ex[c] * l[o] + ax.ey[c] * l[o + 1] + ax.ez[c] * l[o + 2];
	}
	return out;
}

function dot(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export type MemberResult = {
	/** 軸力 [kN]（引張が正） */
	N: number;
	/** ねじりモーメント [kN·m] */
	T: number;
	/** 端の曲げモーメント [kN·m]（y' まわり・z' まわり、i 端と j 端） */
	My: [number, number];
	Mz: [number, number];
	/** 曲げモーメントの合成の最大 [kN·m] */
	Mmax: number;
	/** 軸と曲げの組み合わせの最大応力 [MPa]（寸法の無い断面では null） */
	sigma: number | null;
	/** ねじりの最大せん断応力 [MPa]（寸法の無い断面では null） */
	tau: number | null;
};

export type Frame3dResult = {
	/** 節点の変位 [mm] と回転 [rad]（6 つずつ） */
	disp: number[][];
	members: MemberResult[];
	/** 反力 [kN, kN·m]（支点ごと） */
	reactions: { node: number; r: number[] }[];
	maxDisp: number;
	maxDispNode: number;
};

/** 端の力から、断面の外の縁の応力を出す */
function stresses(sec: Section, N: number, T: number, My: number, Mz: number): { sigma: number | null; tau: number | null } {
	// kN, kN·m → N, N·mm。応力は N/mm² = MPa
	const n = N * 1e3;
	const t = Math.abs(T) * 1e6;
	const my = Math.abs(My) * 1e6;
	const mz = Math.abs(Mz) * 1e6;
	const d = sec.dims;
	switch (sec.kind) {
		case 'circle':
		case 'pipe': {
			// 円は合成の曲げモーメント（ベクトルの和）で外の縁
			const r = d[0] / 2;
			return { sigma: Math.abs(n) / sec.A + Math.hypot(my, mz) * r / sec.Iy, tau: t * r / sec.J };
		}
		case 'rect':
		case 'box': {
			// 長方形は角で 3 つが重なる（B は z' 向き、H は y' 向き）
			const [B, H] = d;
			const sigma = Math.abs(n) / sec.A + my * (B / 2) / sec.Iy + mz * (H / 2) / sec.Iz;
			let tau: number;
			if (sec.kind === 'box') {
				// Bredt: τ = T / (2 Am t)
				tau = t / (2 * (B - d[2]) * (H - d[2]) * d[2]);
			} else {
				// Roark: τmax = T (3a + 1.8b) / (a² b²)
				const a = Math.max(B, H);
				const b = Math.min(B, H);
				tau = t * (3 * a + 1.8 * b) / (a * a * b * b);
			}
			return { sigma, tau };
		}
		default:
			return { sigma: null, tau: null };
	}
}

export function solveFrame3d(model: Frame3dModel): Frame3dResult {
	const { nodes, members, supports, loads, section } = model;
	const nn = nodes.length;
	const ndof = 6 * nn;
	const E = model.E * 1e6; // kN/m²
	const G = E / (2 * (1 + model.nu));
	const EA = E * section.A * 1e-6;
	const GJ = G * section.J * 1e-12;
	const EIy = E * section.Iy * 1e-12;
	const EIz = E * section.Iz * 1e-12;

	// 止めた自由度
	const fixed = new Uint8Array(ndof);
	for (const s of supports) {
		const n = s.kind === 'fix' ? 6 : 3;
		for (let i = 0; i < n; i++) fixed[6 * s.node + i] = 1;
	}
	const map = new Int32Array(ndof).fill(-1);
	let nfree = 0;
	for (let i = 0; i < ndof; i++) if (!fixed[i]) map[i] = nfree++;

	const elems = members.map(([a, b]) => {
		const ax = memberAxes(nodes[a], nodes[b], model.beta);
		const kl = localStiffness(ax.L, EA, GJ, EIy, EIz);
		const dofs = [...Array(6).keys()].map(i => 6 * a + i).concat([...Array(6).keys()].map(i => 6 * b + i));
		return { ax, kl, dofs };
	});

	const K = new SparseSym(nfree);
	for (const { ax, kl, dofs } of elems) {
		// 全体の剛性 = Tᵀ k T。列ごとに局所へ写してから戻す
		const kg: number[][] = [];
		for (let j = 0; j < 12; j++) {
			const unit = new Array<number>(12).fill(0);
			unit[j] = 1;
			const ul = toLocal(ax, unit);
			const fl = kl.map(row => row.reduce((s, v, c) => s + v * ul[c], 0));
			kg.push(toGlobal(ax, fl));
		}
		for (let i = 0; i < 12; i++) {
			const gi = map[dofs[i]];
			if (gi < 0) continue;
			for (let j = 0; j < 12; j++) {
				const gj = map[dofs[j]];
				if (gj < 0) continue;
				// kg[j] は j 列目
				K.add(gi, gj, kg[j][i]);
			}
		}
	}
	const F = new Float64Array(nfree);
	const applied = new Float64Array(ndof);
	for (const l of loads) {
		for (let i = 0; i < 6; i++) {
			applied[6 * l.node + i] += l.f[i];
			const g = map[6 * l.node + i];
			if (g >= 0) F[g] += l.f[i];
		}
	}
	// 荷重の掛からない部分の自由度が残ると特異になるので、どの部材にもつながらない節点は始めに弾く
	const used = new Uint8Array(nn);
	for (const [a, b] of members) { used[a] = 1; used[b] = 1; }
	if (used.some(u => u === 0)) throw new Frame3dError('mechanism');

	let x: Float64Array;
	try {
		x = nfree > 0 ? new SparseSolver(K).solve(F) : new Float64Array(0);
	} catch (err) {
		if (err instanceof SingularError) throw new Frame3dError('mechanism');
		throw err;
	}
	const u = new Float64Array(ndof);
	for (let i = 0; i < ndof; i++) if (map[i] >= 0) u[i] = x[map[i]];
	if (u.some(v => !Number.isFinite(v))) throw new Frame3dError('mechanism');

	// 部材の端の力と、節点に集まる力（反力に使う）
	const nodal = new Float64Array(ndof);
	const memberResults: MemberResult[] = elems.map(({ ax, kl, dofs }) => {
		const ug = dofs.map(d => u[d]);
		const ul = toLocal(ax, ug);
		const fl = kl.map(row => row.reduce((s, v, c) => s + v * ul[c], 0));
		const fg = toGlobal(ax, fl);
		dofs.forEach((d, i) => { nodal[d] += fg[i]; });
		const N = fl[6];
		const T = fl[9];
		const My: [number, number] = [fl[4], fl[10]];
		const Mz: [number, number] = [fl[5], fl[11]];
		const s1 = stresses(section, N, T, My[0], Mz[0]);
		const s2 = stresses(section, N, T, My[1], Mz[1]);
		return {
			N,
			T,
			My,
			Mz,
			Mmax: Math.max(Math.hypot(My[0], Mz[0]), Math.hypot(My[1], Mz[1])),
			sigma: s1.sigma == null || s2.sigma == null ? null : Math.max(s1.sigma, s2.sigma),
			tau: s1.tau,
		};
	});
	const reactions = supports.map(s => ({ node: s.node, r: [...Array(6).keys()].map(i => fixed[6 * s.node + i] ? nodal[6 * s.node + i] - applied[6 * s.node + i] : 0) }));

	const disp: number[][] = [];
	let maxDisp = 0;
	let maxDispNode = 0;
	for (let n = 0; n < nn; n++) {
		const d = [u[6 * n] * 1e3, u[6 * n + 1] * 1e3, u[6 * n + 2] * 1e3, u[6 * n + 3], u[6 * n + 4], u[6 * n + 5]];
		disp.push(d);
		const m = Math.hypot(d[0], d[1], d[2]);
		if (m > maxDisp) { maxDisp = m; maxDispNode = n; }
	}
	return { disp, members: memberResults, reactions, maxDisp, maxDispNode };
}

/**
 * 変形した部材の形（はりの 3 次の形状関数で端の回転も使う）。scale は変位の倍率、segs は 1 部材の区切りの数。
 * 戻り値は部材ごとの点の並び（m）
 */
export function deformedShape(model: Frame3dModel, res: Frame3dResult, scale: number, segs = 8): Vec3[][] {
	return model.members.map(([a, b]) => {
		const p = model.nodes[a];
		const q = model.nodes[b];
		const ax = memberAxes(p, q, model.beta);
		const L = ax.L;
		const da = res.disp[a];
		const db = res.disp[b];
		// 変位は mm、回転は rad。m にそろえて局所へ
		const g = [da[0] / 1e3, da[1] / 1e3, da[2] / 1e3, da[3], da[4], da[5], db[0] / 1e3, db[1] / 1e3, db[2] / 1e3, db[3], db[4], db[5]];
		const l = toLocal(ax, g);
		const pts: Vec3[] = [];
		for (let s = 0; s <= segs; s++) {
			const xi = s / segs;
			const n1 = 1 - 3 * xi ** 2 + 2 * xi ** 3;
			const n2 = L * (xi - 2 * xi ** 2 + xi ** 3);
			const n3 = 3 * xi ** 2 - 2 * xi ** 3;
			const n4 = L * (-(xi ** 2) + xi ** 3);
			const ux = l[0] * (1 - xi) + l[6] * xi;
			const vy = n1 * l[1] + n2 * l[5] + n3 * l[7] + n4 * l[11];
			const wz = n1 * l[2] - n2 * l[4] + n3 * l[8] - n4 * l[10];
			const base: Vec3 = [p[0] + (q[0] - p[0]) * xi, p[1] + (q[1] - p[1]) * xi, p[2] + (q[2] - p[2]) * xi];
			pts.push([0, 1, 2].map(c => base[c] + scale * (ax.ex[c] * ux + ax.ey[c] * vy + ax.ez[c] * wz)) as Vec3);
		}
		return pts;
	});
}

/** 形の大きさ（外接する箱の対角）[m] */
export function modelSize(model: Frame3dModel): number {
	const lo: Vec3 = [Infinity, Infinity, Infinity];
	const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (const p of model.nodes) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c]); hi[c] = Math.max(hi[c], p[c]); }
	return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

/** 変形図の倍率の自動値（最大の変位が形の大きさの 1/10 に見える倍率）。変位が 0 なら 1 */
export function autoScale(model: Frame3dModel, res: Frame3dResult): number {
	const size = modelSize(model);
	const d = res.maxDisp / 1e3;
	if (!(d > 0) || !(size > 0)) return 1;
	return 0.1 * size / d;
}

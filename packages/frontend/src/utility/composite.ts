/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 複合材料の芯（Mech-Misskey で追加。mech.8）: 積層の書き方の読み取り、層の剛性と座標変換、古典積層理論、
// 破壊基準（最大応力・Tsai-Hill・Tsai-Wu）、複合則と Halpin-Tsai の式、向きごとの弾性率、サンドイッチパネル。
// 単位は mm・N・MPa（弾性率・強度・応力）・1/K（熱膨張係数）・K（温度差）。積層の合力 N は N/mm、モーメント M は N·mm/mm。
// 層の向き θ は x 軸から反時計回りの角度 [°]。1 が繊維の向き、2 が繊維に直角な向き。
//
// 式の出典:
// - 層の剛性・座標変換・古典積層理論: D. Roylance, "Laminated Composite Plates", MIT 3.11 の教材, 2000
//   （https://web.mit.edu/course/3/3.11/www/modules/laminates.pdf）。試験の値の一部もここの例から取った
// - Halpin-Tsai の式と ξ（横の弾性率は 2、せん断は 1）: J. C. Halpin, J. L. Kardos, "The Halpin-Tsai Equations: A Review",
//   Polymer Engineering and Science, 16(5), 344–352, 1976
// - Tsai-Wu: S. W. Tsai, E. M. Wu, "A General Theory of Strength for Anisotropic Materials",
//   Journal of Composite Materials, 5, 58–80, 1971。相互作用の係数 F12 の既定 F12* = −1/2 はよく使われる値で、出典の式は確かめていない
// - サンドイッチパネル（面材の厚さを考えた曲げ剛性・せん断剛性・たわみ）: 教科書の標準の式。原典（Zenkert、Allen）とは突き合わせていない

import { finiteNumber } from '@/utility/mech-expr.js';
import { readNumbers, splitArgs } from '@/utility/mech-args.js';
import type { NumSpec } from '@/utility/mech-args.js';

// ---- 材料 ----

/** 一方向材の層（強度は正の値。圧縮の強度も正で持つ） */
export type Lamina = {
	E1: number;
	E2: number;
	G12: number;
	nu12: number;
	/** 熱膨張係数 [1/K] */
	a1: number;
	a2: number;
	Xt: number;
	Xc: number;
	Yt: number;
	Yc: number;
	S: number;
	/** 1 層の厚さ [mm] */
	t: number;
};

export type LaminaPreset = Lamina & { name: string; Vf: number; rho: number };

/**
 * 例の材料（3 つ）。値は Roylance の教材の表 "Mechanical Properties of Composite Materials"（出典は F. P. Gerstle,
 * "Composites", Encyclopedia of Polymer Science and Engineering, Wiley, 1991）から写した。列は S-glass/epoxy・
 * Kevlar/epoxy・HM Graphite/epoxy。Vf と密度 rho [kg/m³] は表示だけに使う
 */
export const LAMINA_PRESETS: Record<'cfrp' | 'gfrp' | 'afrp', LaminaPreset> = {
	cfrp: { name: 'HM Graphite/epoxy', E1: 230000, E2: 6600, G12: 4800, nu12: 0.25, a1: -0.7e-6, a2: 28e-6, Xt: 1100, Xc: 620, Yt: 21, Yc: 170, S: 65, t: 0.13, Vf: 0.7, rho: 1630 },
	gfrp: { name: 'S-glass/epoxy', E1: 55000, E2: 16000, G12: 7600, nu12: 0.26, a1: 2.1e-6, a2: 6.3e-6, Xt: 1800, Xc: 690, Yt: 40, Yc: 140, S: 80, t: 0.15, Vf: 0.7, rho: 2000 },
	afrp: { name: 'Kevlar/epoxy', E1: 80000, E2: 5500, G12: 2100, nu12: 0.31, a1: -4.0e-6, a2: 60e-6, Xt: 2000, Xc: 280, Yt: 20, Yc: 140, S: 40, t: 0.13, Vf: 0.54, rho: 1380 },
};

export type LaminaKey = keyof typeof LAMINA_PRESETS;

/** 層の値の範囲（MFM の引数。これとは別に laminaProblem で組み合わせを確かめる） */
const LAMINA_RANGE: Record<keyof Lamina, [number, number]> = {
	E1: [1, 1e6],
	E2: [1, 1e6],
	G12: [1, 1e6],
	nu12: [0, 0.9],
	a1: [-1e-4, 1e-4],
	a2: [-1e-4, 1e-4],
	Xt: [0.1, 1e5],
	Xc: [0.1, 1e5],
	Yt: [0.1, 1e5],
	Yc: [0.1, 1e5],
	S: [0.1, 1e5],
	t: [0.001, 20],
};

/**
 * 層の定数が成り立たない理由。剛性の行列が正定値であるには ν12² < E1/E2（1 − ν12·ν21 > 0）と G12 > 0 が要る。
 * 成り立てば null
 */
export function laminaProblem(l: Lamina): string | null {
	for (const k of Object.keys(LAMINA_RANGE) as (keyof Lamina)[]) {
		const [lo, hi] = LAMINA_RANGE[k];
		if (!Number.isFinite(l[k]) || l[k] < lo || l[k] > hi) return k;
	}
	if (l.nu12 * l.nu12 >= l.E1 / l.E2) return 'nu12';
	return null;
}

/** `mat=cfrp` と、上書きの `E1= E2= G12= nu12= a1= a2= Xt= Xc= Yt= Yc= S= t=` を読む。読めなければ null */
export function readLamina(kv: Map<string, string>): Lamina | null {
	const mat = kv.get('mat') ?? 'cfrp';
	if (!Object.hasOwn(LAMINA_PRESETS, mat)) return null;
	const base = LAMINA_PRESETS[mat as LaminaKey];
	const out = { ...base } as Lamina & Partial<LaminaPreset>;
	for (const k of Object.keys(LAMINA_RANGE) as (keyof Lamina)[]) {
		const raw = kv.get(k);
		if (raw == null) continue;
		const v = finiteNumber(raw);
		if (v == null) return null;
		out[k] = v;
	}
	const l: Lamina = { E1: out.E1, E2: out.E2, G12: out.G12, nu12: out.nu12, a1: out.a1, a2: out.a2, Xt: out.Xt, Xc: out.Xc, Yt: out.Yt, Yc: out.Yc, S: out.S, t: out.t };
	return laminaProblem(l) == null ? l : null;
}

/** 材料の引数の名前（ほかの引数の表と一緒に、知らない名前を弾くのに使う） */
export const LAMINA_ARG_NAMES: readonly string[] = ['mat', ...Object.keys(LAMINA_RANGE)];

// ---- 積層の書き方 ----

export const LAYUP_MAX_PLIES = 64;
export const LAYUP_MAX_LENGTH = 80;
const LAYUP_MAX_SUB = 16;
const LAYUP_MAX_REPEAT = 8;

/**
 * 積層の書き方を読み、下（z が負の側）から上への層の角度の並びにする。読めなければ null。
 * 書き方: `0/±45/90`（かっこなし）、`(0/±45/90)s`、`(0/90)2`、`(0/90)2s`。`±θ` と `+-θ` は +θ と −θ の 2 層、
 * `θ_n` は同じ層を n 枚（n ≤ 16）。かっこは入れ子にしない。繰り返しの数 n ≤ 8。末尾の s は鏡に映して対称にする。
 * 層の数は展開する前に掛け算で数え、64 枚を超えたら展開しない
 */
export function parseLayup(src: string): number[] | null {
	const s = src.replace(/−/g, '-').trim();
	if (s === '' || s.length > LAYUP_MAX_LENGTH) return null;
	let body: string;
	let repeat = 1;
	let sym = false;
	if (s.startsWith('(')) {
		const m = /^\(([^()]*)\)(\d*)(s?)$/.exec(s);
		if (m == null) return null;
		body = m[1];
		if (m[2] !== '') {
			repeat = Number(m[2]);
			if (!Number.isInteger(repeat) || repeat < 1 || repeat > LAYUP_MAX_REPEAT) return null;
		}
		sym = m[3] === 's';
	} else {
		if (/[()]/.test(s)) return null;
		body = s;
	}
	const items: { angles: number[]; n: number }[] = [];
	let count = 0;
	for (const tok of body.split('/')) {
		const m = /^(±|\+-)?([+-]?(?:\d+\.?\d*|\.\d+))(?:_(\d+))?$/.exec(tok);
		if (m == null) return null;
		const a = Number(m[2]);
		if (!Number.isFinite(a) || a < -90 || a > 90) return null;
		const n = m[3] == null ? 1 : Number(m[3]);
		if (!Number.isInteger(n) || n < 1 || n > LAYUP_MAX_SUB) return null;
		const angles = m[1] != null ? [Math.abs(a), -Math.abs(a)] : [a];
		items.push({ angles, n });
		count += angles.length * n;
		if (count > LAYUP_MAX_PLIES) return null;
	}
	const total = count * repeat * (sym ? 2 : 1);
	if (total < 1 || total > LAYUP_MAX_PLIES) return null;
	const one: number[] = [];
	for (const it of items) for (let i = 0; i < it.n; i++) one.push(...it.angles);
	const rep: number[] = [];
	for (let i = 0; i < repeat; i++) rep.push(...one);
	// 0 の代わりに −0 が入らないように（表示で「-0」と出さない）
	const out = sym ? [...rep, ...[...rep].reverse()] : rep;
	return out.map(a => (a === 0 ? 0 : a));
}

/** 積層の角度の並びを、短い書き方の文字にする（表示用。対称なら半分と s） */
export function layupLabel(angles: number[]): string {
	const n = angles.length;
	const isSym = n % 2 === 0 && angles.every((a, i) => a === angles[n - 1 - i]);
	const half = isSym ? angles.slice(0, n / 2) : angles;
	return `(${half.join('/')})${isSym ? 's' : ''}`;
}

// ---- 層の剛性と座標変換 ----

/** 3×3 の行列（行の順に 9 つ） */
export type M3 = number[];
export type V3 = [number, number, number];

/** 材料の向きの剛性 Q（平面応力）。[σ1, σ2, τ12] = Q [ε1, ε2, γ12] */
export function qMatrix(l: Lamina): M3 {
	const nu21 = l.nu12 * l.E2 / l.E1;
	const d = 1 - l.nu12 * nu21;
	return [l.E1 / d, l.nu12 * l.E2 / d, 0, l.nu12 * l.E2 / d, l.E2 / d, 0, 0, 0, l.G12];
}

/** 向き θ [°] の層の、x-y の向きの剛性 Q̄ */
export function qBar(q: M3, thetaDeg: number): M3 {
	const t = thetaDeg * Math.PI / 180;
	const c = Math.cos(t);
	const s = Math.sin(t);
	const [Q11, Q12, , , Q22, , , , Q66] = q;
	const c2 = c * c; const s2 = s * s; const c4 = c2 * c2; const s4 = s2 * s2; const cs = c * s;
	const q11 = Q11 * c4 + 2 * (Q12 + 2 * Q66) * s2 * c2 + Q22 * s4;
	const q12 = (Q11 + Q22 - 4 * Q66) * s2 * c2 + Q12 * (s4 + c4);
	const q22 = Q11 * s4 + 2 * (Q12 + 2 * Q66) * s2 * c2 + Q22 * c4;
	const q16 = (Q11 - Q12 - 2 * Q66) * c2 * cs + (Q12 - Q22 + 2 * Q66) * s2 * cs;
	const q26 = (Q11 - Q12 - 2 * Q66) * s2 * cs + (Q12 - Q22 + 2 * Q66) * c2 * cs;
	const q66 = (Q11 + Q22 - 2 * Q12 - 2 * Q66) * s2 * c2 + Q66 * (s4 + c4);
	return [q11, q12, q16, q12, q22, q26, q16, q26, q66];
}

/** x-y の向きの熱膨張 [αx, αy, αxy]（αxy は工学せん断ひずみ） */
export function alphaBar(l: Lamina, thetaDeg: number): V3 {
	const t = thetaDeg * Math.PI / 180;
	const c = Math.cos(t);
	const s = Math.sin(t);
	return [l.a1 * c * c + l.a2 * s * s, l.a1 * s * s + l.a2 * c * c, 2 * c * s * (l.a1 - l.a2)];
}

/** x-y の向きの応力を、向き θ の層の材料の向き [σ1, σ2, τ12] にする */
export function toMaterial(sig: V3, thetaDeg: number): V3 {
	const t = thetaDeg * Math.PI / 180;
	const c = Math.cos(t);
	const s = Math.sin(t);
	const [sx, sy, txy] = sig;
	return [
		c * c * sx + s * s * sy + 2 * c * s * txy,
		s * s * sx + c * c * sy - 2 * c * s * txy,
		-c * s * sx + c * s * sy + (c * c - s * s) * txy,
	];
}

function mul3(m: M3, v: V3): V3 {
	return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/** n×n の行列（行の並び）の逆行列（ガウス・ジョルダン、部分ピボット）。特異なら null */
export function invert(a: number[][]): number[][] | null {
	const n = a.length;
	const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
	const scale = Math.max(...a.flat().map(Math.abs));
	if (!(scale > 0) || !Number.isFinite(scale)) return null;
	for (let c = 0; c < n; c++) {
		let piv = c;
		for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
		if (Math.abs(m[piv][c]) < scale * 1e-13) return null;
		[m[c], m[piv]] = [m[piv], m[c]];
		const p = m[c][c];
		for (let k = 0; k < 2 * n; k++) m[c][k] /= p;
		for (let r = 0; r < n; r++) {
			if (r === c) continue;
			const f = m[r][c];
			if (f === 0) continue;
			for (let k = 0; k < 2 * n; k++) m[r][k] -= f * m[c][k];
		}
	}
	return m.map(row => row.slice(n));
}

// ---- 古典積層理論 ----

export type Laminate = {
	/** 下から上への層の角度 [°] */
	angles: number[];
	lamina: Lamina;
};

export type Abd = {
	A: M3;
	B: M3;
	D: M3;
	/** 層の境の z [mm]（層の数 + 1。中央面が 0） */
	z: number[];
	h: number;
	/** 6×6 の [A B; B D] の逆（[ε0; κ] = abdInv [N; M]） */
	inv: number[][];
	/** 熱の合力とモーメント（温度差 1 K あたり） */
	NT1: V3;
	MT1: V3;
	qbars: M3[];
	alphas: V3[];
};

/** ABD 行列。解けない（特異）なら null */
export function abd(lam: Laminate): Abd | null {
	const { angles, lamina } = lam;
	const n = angles.length;
	if (n < 1 || n > LAYUP_MAX_PLIES) return null;
	const h = n * lamina.t;
	const z = Array.from({ length: n + 1 }, (_, i) => -h / 2 + i * lamina.t);
	const q = qMatrix(lamina);
	const A = Array(9).fill(0); const B = Array(9).fill(0); const D = Array(9).fill(0);
	const NT1: V3 = [0, 0, 0]; const MT1: V3 = [0, 0, 0];
	const qbars: M3[] = []; const alphas: V3[] = [];
	for (let k = 0; k < n; k++) {
		const qb = qBar(q, angles[k]);
		const al = alphaBar(lamina, angles[k]);
		qbars.push(qb); alphas.push(al);
		const z0 = z[k]; const z1 = z[k + 1];
		const d1 = z1 - z0; const d2 = (z1 * z1 - z0 * z0) / 2; const d3 = (z1 ** 3 - z0 ** 3) / 3;
		for (let i = 0; i < 9; i++) { A[i] += qb[i] * d1; B[i] += qb[i] * d2; D[i] += qb[i] * d3; }
		const qa = mul3(qb, al);
		for (let i = 0; i < 3; i++) { NT1[i] += qa[i] * d1; MT1[i] += qa[i] * d2; }
	}
	// 数値の誤差で出た小さな値を 0 にする（対称の積層の B、つり合った積層の A16 など）
	const clean = (m: number[], ref: number) => m.map(v => (Math.abs(v) < ref * 1e-12 ? 0 : v));
	const refA = Math.max(...A.map(Math.abs));
	const Ac = clean(A, refA); const Bc = clean(B, refA * h); const Dc = clean(D, refA * h * h);
	const big = [
		[Ac[0], Ac[1], Ac[2], Bc[0], Bc[1], Bc[2]],
		[Ac[3], Ac[4], Ac[5], Bc[3], Bc[4], Bc[5]],
		[Ac[6], Ac[7], Ac[8], Bc[6], Bc[7], Bc[8]],
		[Bc[0], Bc[1], Bc[2], Dc[0], Dc[1], Dc[2]],
		[Bc[3], Bc[4], Bc[5], Dc[3], Dc[4], Dc[5]],
		[Bc[6], Bc[7], Bc[8], Dc[6], Dc[7], Dc[8]],
	];
	const inv = invert(big);
	if (inv == null) return null;
	return { A: Ac, B: Bc, D: Dc, z, h, inv, NT1: clean(NT1, Math.max(...NT1.map(Math.abs))) as V3, MT1: clean(MT1, Math.max(...NT1.map(Math.abs)) * h) as V3, qbars, alphas };
}

/** 対称の積層か（B がすべて 0） */
export function isSymmetric(r: Abd): boolean {
	return r.B.every(v => v === 0);
}

/** 曲げとねじれの連成（D16・D26 が 0 でない）があるか。三角関数の丸めの誤差は D11 + D22 に比べて小さければ 0 とみなす */
export function bendTwist(r: Abd): boolean {
	return Math.abs(r.D[2]) + Math.abs(r.D[5]) > 1e-9 * (Math.abs(r.D[0]) + Math.abs(r.D[4]));
}

/**
 * 等価弾性率（曲がりを拘束しないときの面内のコンプライアンスから。対称の積層では A⁻¹ と同じ）。
 * Ex = 1/(a11·h) など（Roylance の教材の [0/90] の例と同じ求め方）
 */
export function effectiveModuli(r: Abd): { Ex: number; Ey: number; Gxy: number; nuxy: number } {
	const a = r.inv;
	return { Ex: 1 / (a[0][0] * r.h), Ey: 1 / (a[1][1] * r.h), Gxy: 1 / (a[2][2] * r.h), nuxy: -a[0][1] / a[0][0] };
}

export type PlyFace = {
	/** 層の番号（下から 0 始まり） */
	ply: number;
	angle: number;
	/** 下面か上面か */
	face: 'bottom' | 'top';
	z: number;
	/** x-y の向きの応力と、材料の向きの応力 [MPa] */
	sigXY: V3;
	sig12: V3;
};

export type LaminateLoad = { N: V3; M: V3; dT: number };

export type LaminateResponse = {
	eps0: V3;
	kappa: V3;
	faces: PlyFace[];
};

/** 荷重と温度差に対する中央面のひずみ・曲率と、層ごとの上面と下面の応力 */
export function respond(lam: Laminate, r: Abd, load: LaminateLoad): LaminateResponse {
	const rhs = [
		load.N[0] + r.NT1[0] * load.dT, load.N[1] + r.NT1[1] * load.dT, load.N[2] + r.NT1[2] * load.dT,
		load.M[0] + r.MT1[0] * load.dT, load.M[1] + r.MT1[1] * load.dT, load.M[2] + r.MT1[2] * load.dT,
	];
	const sol = r.inv.map(row => row.reduce((s, v, j) => s + v * rhs[j], 0));
	const eps0: V3 = [sol[0], sol[1], sol[2]];
	const kappa: V3 = [sol[3], sol[4], sol[5]];
	const faces: PlyFace[] = [];
	for (let k = 0; k < lam.angles.length; k++) {
		for (const face of ['bottom', 'top'] as const) {
			const z = face === 'bottom' ? r.z[k] : r.z[k + 1];
			const al = r.alphas[k];
			const e: V3 = [
				eps0[0] + z * kappa[0] - al[0] * load.dT,
				eps0[1] + z * kappa[1] - al[1] * load.dT,
				eps0[2] + z * kappa[2] - al[2] * load.dT,
			];
			const sigXY = mul3(r.qbars[k], e);
			faces.push({ ply: k, angle: lam.angles[k], face, z, sigXY, sig12: toMaterial(sigXY, lam.angles[k]) });
		}
	}
	return { eps0, kappa, faces };
}

// ---- 破壊基準 ----

export type Criterion = 'maxstress' | 'tsaihill' | 'tsaiwu';
export const CRITERIA: readonly Criterion[] = ['maxstress', 'tsaihill', 'tsaiwu'];

/** 破壊の指数（1 以上で壊れる。最大応力は各成分の比の最大、Tsai-Hill は左辺、Tsai-Wu は左辺） */
export function failureIndex(sig: V3, l: Lamina, crit: Criterion, f12 = -0.5): number {
	const [s1, s2, t12] = sig;
	if (crit === 'maxstress') {
		return Math.max(s1 >= 0 ? s1 / l.Xt : -s1 / l.Xc, s2 >= 0 ? s2 / l.Yt : -s2 / l.Yc, Math.abs(t12) / l.S);
	}
	if (crit === 'tsaihill') {
		const X = s1 >= 0 ? l.Xt : l.Xc;
		const Y = s2 >= 0 ? l.Yt : l.Yc;
		return (s1 / X) ** 2 - s1 * s2 / (X * X) + (s2 / Y) ** 2 + (t12 / l.S) ** 2;
	}
	const F1 = 1 / l.Xt - 1 / l.Xc; const F2 = 1 / l.Yt - 1 / l.Yc;
	const F11 = 1 / (l.Xt * l.Xc); const F22 = 1 / (l.Yt * l.Yc); const F66 = 1 / (l.S * l.S);
	const F12 = f12 * Math.sqrt(F11 * F22);
	return F1 * s1 + F2 * s2 + F11 * s1 * s1 + F22 * s2 * s2 + F66 * t12 * t12 + 2 * F12 * s1 * s2;
}

/**
 * 応力が σ = σ0 + R·σm（σ0 は変えない分、σm は倍にする分。どちらも材料の向き）のとき、壊れる倍率 R（> 0）。
 * 壊れない向き（σm が 0 など）は Infinity。σ0 だけですでに壊れていれば 0
 */
export function loadFactor(s0: V3, sm: V3, l: Lamina, crit: Criterion, f12 = -0.5): number {
	if (failureIndex(s0, l, crit, f12) >= 1) return 0;
	if (crit === 'maxstress') {
		let r = Infinity;
		const lim = (a0: number, am: number, tens: number, comp: number) => {
			if (am > 0) r = Math.min(r, (tens - a0) / am);
			else if (am < 0) r = Math.min(r, (-comp - a0) / am);
		};
		lim(s0[0], sm[0], l.Xt, l.Xc);
		lim(s0[1], sm[1], l.Yt, l.Yc);
		lim(s0[2], sm[2], l.S, l.S);
		return Math.max(0, r);
	}
	if (crit === 'tsaihill') {
		// 強度の引張りと圧縮は σ1・σ2 の符号で変わるので、符号が変わる R で区切り、区間ごとに 2 次式を解く。
		// σ1・σ2 が 0 になる所では式の値がつながるので、最初に 1 になる R が求める倍率
		const cuts = [0];
		for (const i of [0, 1]) {
			if (sm[i] !== 0) {
				const r = -s0[i] / sm[i];
				if (r > 0 && Number.isFinite(r)) cuts.push(r);
			}
		}
		cuts.sort((a, b) => a - b);
		cuts.push(Infinity);
		for (let k = 0; k + 1 < cuts.length; k++) {
			const lo = cuts[k];
			const hi = cuts[k + 1];
			const mid = hi === Infinity ? lo + 1 + lo : (lo + hi) / 2;
			const at = (i: number) => s0[i] + mid * sm[i];
			const X = at(0) >= 0 ? l.Xt : l.Xc;
			const Y = at(1) >= 0 ? l.Yt : l.Yc;
			const quad = (a: V3, b: V3) => a[0] * b[0] / (X * X) - (a[0] * b[1] + a[1] * b[0]) / (2 * X * X) + a[1] * b[1] / (Y * Y) + a[2] * b[2] / (l.S * l.S);
			const r = rootIn(quad(sm, sm), 2 * quad(s0, sm), quad(s0, s0) - 1, lo, hi);
			if (r != null) return r;
		}
		return Infinity;
	}
	const F1 = 1 / l.Xt - 1 / l.Xc; const F2 = 1 / l.Yt - 1 / l.Yc;
	const F11 = 1 / (l.Xt * l.Xc); const F22 = 1 / (l.Yt * l.Yc); const F66 = 1 / (l.S * l.S);
	const F12 = f12 * Math.sqrt(F11 * F22);
	const quad = (a: V3, b: V3) => F11 * a[0] * b[0] + F22 * a[1] * b[1] + F66 * a[2] * b[2] + F12 * (a[0] * b[1] + a[1] * b[0]);
	const lin = (a: V3) => F1 * a[0] + F2 * a[1];
	return positiveRoot(quad(sm, sm), 2 * quad(s0, sm) + lin(sm), quad(s0, s0) + lin(s0) - 1);
}

/** a·R² + b·R + c = 0 の根のうち [lo, hi] にある最小のもの。無ければ null（境目の丸めの誤差は少し許す） */
function rootIn(a: number, b: number, c: number, lo: number, hi: number): number | null {
	const roots: number[] = [];
	if (Math.abs(a) < 1e-300) {
		if (b !== 0) roots.push(-c / b);
	} else {
		const disc = b * b - 4 * a * c;
		if (disc >= 0) {
			const sq = Math.sqrt(disc);
			roots.push((-b - sq) / (2 * a), (-b + sq) / (2 * a));
		}
	}
	const eps = 1e-9 * Math.max(1, lo);
	const inside = roots.filter(r => r >= lo - eps && r > 0 && r <= hi + eps);
	return inside.length > 0 ? Math.max(lo, Math.min(...inside)) : null;
}

/** a·R² + b·R + c = 0 の最小の正の根（c < 0 の前提）。無ければ Infinity */
function positiveRoot(a: number, b: number, c: number): number {
	if (Math.abs(a) < 1e-300) return b > 0 ? -c / b : Infinity;
	const disc = b * b - 4 * a * c;
	if (disc < 0) return Infinity;
	const sq = Math.sqrt(disc);
	const r1 = (-b - sq) / (2 * a);
	const r2 = (-b + sq) / (2 * a);
	const pos = [r1, r2].filter(r => r > 0);
	return pos.length > 0 ? Math.min(...pos) : Infinity;
}

export type FirstPly = {
	/** 機械的な荷重の倍率（温度差は倍にしない） */
	factor: number;
	ply: number;
	angle: number;
	face: 'bottom' | 'top';
};

/** 機械的な荷重 load（N・M）を倍にしていったとき、最初に壊れる層と倍率。温度差 dT と、fixed の荷重は倍にしない */
export function firstPlyFailure(lam: Laminate, r: Abd, load: LaminateLoad, crit: Criterion, f12 = -0.5, fixed: { N: V3; M: V3 } = { N: [0, 0, 0], M: [0, 0, 0] }): FirstPly | null {
	const base = respond(lam, r, { N: fixed.N, M: fixed.M, dT: load.dT });
	const mech = respond(lam, r, { N: load.N, M: load.M, dT: 0 });
	let best: FirstPly | null = null;
	for (let i = 0; i < base.faces.length; i++) {
		const f = loadFactor(base.faces[i].sig12, mech.faces[i].sig12, lam.lamina, crit, f12);
		if (best == null || f < best.factor) best = { factor: f, ply: base.faces[i].ply, angle: base.faces[i].angle, face: base.faces[i].face };
	}
	return best;
}

/**
 * Nx-Ny の面の、最初の層の破壊の包絡線（向きを step° 刻み）。Nxy・モーメント M・温度差は与えた値で止める
 * （書いた荷重の点と同じ M の面で切る。M を 0 にすると、M のある点が包絡線の内か外かが合わなくなる）。
 * 向きごとに壊れる荷重 [N/mm] の点。壊れない向きは入れない
 */
export function failureEnvelope(lam: Laminate, r: Abd, crit: Criterion, f12: number, Nxy: number, dT: number, step = 2, M: V3 = [0, 0, 0]): [number, number][] {
	const pts: [number, number][] = [];
	for (let deg = 0; deg < 360; deg += step) {
		const t = deg * Math.PI / 180;
		const fp = firstPlyFailure(lam, r, { N: [Math.cos(t), Math.sin(t), 0], M: [0, 0, 0], dT }, crit, f12, { N: [0, 0, Nxy], M });
		if (fp == null || !Number.isFinite(fp.factor)) continue;
		pts.push([fp.factor * Math.cos(t), fp.factor * Math.sin(t)]);
	}
	if (pts.length > 0) pts.push(pts[0]);
	return pts;
}

// ---- 向きごとの弾性率 ----

/** 積層を φ だけ回したときの等価弾性率（x の向きが φ になる）。1° 刻みなどで呼ぶ */
export function rotatedModuli(lam: Laminate, phiDeg: number): { Ex: number; Gxy: number } | null {
	const r = abd({ angles: lam.angles.map(a => a - phiDeg), lamina: lam.lamina });
	if (r == null) return null;
	const m = effectiveModuli(r);
	return { Ex: m.Ex, Gxy: m.Gxy };
}

/** 一方向材の向き θ の弾性率（閉じた式。試験と比べるため）: 1/Ex = c⁴/E1 + (1/G12 − 2ν12/E1)c²s² + s⁴/E2 */
export function offAxisEx(l: Lamina, thetaDeg: number): number {
	const t = thetaDeg * Math.PI / 180;
	const c = Math.cos(t); const s = Math.sin(t);
	return 1 / (c ** 4 / l.E1 + (1 / l.G12 - 2 * l.nu12 / l.E1) * c * c * s * s + s ** 4 / l.E2);
}

// ---- 複合則と Halpin-Tsai ----

export type Fiber = { name: string; E1: number; E2: number; G12: number; nu12: number };
export type Matrix = { name: string; E: number; nu: number };

/**
 * 繊維と樹脂の例。値は Autodesk Helius PFA の「Appendix A: Default Constituent Properties」の表から写した
 * （cf は Carbon Low、gf は Glass、af は Kevlar、ep は Epoxy (w/ Carbon & w/ Kevlar)。GPa を MPa にした）
 */
export const FIBERS: Record<'cf' | 'gf' | 'af', Fiber> = {
	cf: { name: 'Carbon (low modulus)', E1: 229000, E2: 18400, G12: 16600, nu12: 0.239 },
	gf: { name: 'Glass', E1: 80000, E2: 80000, G12: 33000, nu12: 0.2 },
	af: { name: 'Kevlar', E1: 124000, E2: 6900, G12: 2800, nu12: 0.36 },
};
export const MATRICES: Record<'ep', Matrix> = {
	ep: { name: 'Epoxy', E: 3500, nu: 0.35 },
};

export type MixInput = { fiber: Fiber; matrix: Matrix; Vf: number; xi2: number; xi12: number };

/** Halpin-Tsai の式: p/pm = (1 + ξηVf)/(1 − ηVf)、η = (pf/pm − 1)/(pf/pm + ξ) */
export function halpinTsai(pf: number, pm: number, xi: number, Vf: number): number {
	const r = pf / pm;
	const eta = (r - 1) / (r + xi);
	return pm * (1 + xi * eta * Vf) / (1 - eta * Vf);
}

/** 一方向材の E1・ν12（複合則）と E2・G12（Halpin-Tsai。繊維の横の値 Ef2・Gf12 を使う） */
export function mixture(m: MixInput): { E1: number; nu12: number; E2: number; G12: number } {
	const { fiber: f, matrix: mt, Vf } = m;
	const Gm = mt.E / (2 * (1 + mt.nu));
	return {
		E1: f.E1 * Vf + mt.E * (1 - Vf),
		nu12: f.nu12 * Vf + mt.nu * (1 - Vf),
		E2: halpinTsai(f.E2, mt.E, m.xi2, Vf),
		G12: halpinTsai(f.G12, Gm, m.xi12, Vf),
	};
}

/**
 * `$[mixrule Vf=0.6 fiber=cf matrix=ep]`。繊維は `Ef1= Ef2= Gf12= nuf12=`、樹脂は `Em= num=` で上書きできる。
 * `xi2=`（既定 2）`xi12=`（既定 1）は Halpin-Tsai の ξ。読めなければ null
 */
export function parseMixrule(src: string): MixInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	const fk = a.kv.get('fiber') ?? 'cf';
	const mk = a.kv.get('matrix') ?? 'ep';
	if (!Object.hasOwn(FIBERS, fk) || !Object.hasOwn(MATRICES, mk)) return null;
	const f = FIBERS[fk as keyof typeof FIBERS];
	const mt = MATRICES[mk as keyof typeof MATRICES];
	const v = readNumbers(a.kv, {
		Vf: { def: 0.6, min: 0, max: 0.8 },
		Ef1: { def: f.E1, min: 1, max: 1e6 },
		Ef2: { def: f.E2, min: 1, max: 1e6 },
		Gf12: { def: f.G12, min: 1, max: 1e6 },
		nuf12: { def: f.nu12, min: 0, max: 0.49 },
		Em: { def: mt.E, min: 1, max: 1e6 },
		num: { def: mt.nu, min: 0, max: 0.49 },
		xi2: { def: 2, min: 0, max: 100 },
		xi12: { def: 1, min: 0, max: 100 },
	}, ['fiber', 'matrix']);
	if (v == null) return null;
	const edited = ['Ef1', 'Ef2', 'Gf12', 'nuf12'].some(k => a.kv.has(k));
	const medited = ['Em', 'num'].some(k => a.kv.has(k));
	return {
		fiber: { name: edited ? `${f.name}*` : f.name, E1: v.Ef1, E2: v.Ef2, G12: v.Gf12, nu12: v.nuf12 },
		matrix: { name: medited ? `${mt.name}*` : mt.name, E: v.Em, nu: v.num },
		Vf: v.Vf,
		xi2: v.xi2,
		xi12: v.xi12,
	};
}

// ---- $[laminate] $[plyfail] $[epolar] の引数 ----

const LOAD_SPEC = {
	Nx: { def: 0, min: -1e6, max: 1e6 },
	Ny: { def: 0, min: -1e6, max: 1e6 },
	Nxy: { def: 0, min: -1e6, max: 1e6 },
	Mx: { def: 0, min: -1e6, max: 1e6 },
	My: { def: 0, min: -1e6, max: 1e6 },
	Mxy: { def: 0, min: -1e6, max: 1e6 },
	dT: { def: 0, min: -500, max: 500 },
} satisfies Record<string, NumSpec>;

export type LaminateInput = { lam: Laminate; load: LaminateLoad; layup: string; matName: string };

/** 積層の書き方（1 語）と材料の引数を読む（共通） */
function readLaminateBase(src: string, extra: readonly string[]): { lam: Laminate; kv: Map<string, string>; layup: string; matName: string } | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length !== 1) return null;
	for (const key of a.kv.keys()) if (!LAMINA_ARG_NAMES.includes(key) && !extra.includes(key)) return null;
	const angles = parseLayup(a.rest[0]);
	if (angles == null) return null;
	const lamina = readLamina(a.kv);
	if (lamina == null) return null;
	// 例の材料の名前。値を 1 つでも上書きしたら * を付ける
	const preset = LAMINA_PRESETS[(a.kv.get('mat') ?? 'cfrp') as LaminaKey];
	const edited = [...a.kv.keys()].some(k => k !== 'mat' && LAMINA_ARG_NAMES.includes(k));
	return { lam: { angles, lamina }, kv: a.kv, layup: a.rest[0], matName: edited ? `${preset.name}*` : preset.name };
}

/** `$[laminate (0/±45/90)s mat=cfrp t=0.125 Nx=100 Ny=0 Nxy=0 Mx=0 My=0 Mxy=0 dT=0]` */
export function parseLaminate(src: string): LaminateInput | null {
	const b = readLaminateBase(src, Object.keys(LOAD_SPEC));
	if (b == null) return null;
	const sub = new Map([...b.kv].filter(([k]) => Object.hasOwn(LOAD_SPEC, k)));
	const v = readNumbers(sub, LOAD_SPEC);
	if (v == null) return null;
	return { lam: b.lam, layup: b.layup, matName: b.matName, load: { N: [v.Nx, v.Ny, v.Nxy], M: [v.Mx, v.My, v.Mxy], dT: v.dT } };
}

export type PlyfailInput = LaminateInput & { crit: Criterion; f12: number };

/** `$[plyfail (0/90)s mat=cfrp crit=tsaiwu Nx=100 Ny=50]`（crit は maxstress・tsaihill・tsaiwu、f12 は −1 より大きく 1 より小さい） */
export function parsePlyfail(src: string): PlyfailInput | null {
	const b = readLaminateBase(src, [...Object.keys(LOAD_SPEC), 'crit', 'f12']);
	if (b == null) return null;
	const crit = (b.kv.get('crit') ?? 'tsaiwu') as Criterion;
	if (!CRITERIA.includes(crit)) return null;
	const sub = new Map([...b.kv].filter(([k]) => Object.hasOwn(LOAD_SPEC, k) || k === 'f12'));
	const v = readNumbers(sub, { ...LOAD_SPEC, f12: { def: -0.5, min: -1, max: 1 } });
	if (v == null || v.f12 <= -1 || v.f12 >= 1) return null;
	return { lam: b.lam, layup: b.layup, matName: b.matName, load: { N: [v.Nx, v.Ny, v.Nxy], M: [v.Mx, v.My, v.Mxy], dT: v.dT }, crit, f12: v.f12 };
}

/** `$[epolar (0/±45/90)s mat=cfrp]`、一方向材は `$[epolar 0 mat=gfrp]` */
export function parseEpolar(src: string): { lam: Laminate; layup: string; matName: string } | null {
	const b = readLaminateBase(src, []);
	return b == null ? null : { lam: b.lam, layup: b.layup, matName: b.matName };
}

// ---- $[sandwich] サンドイッチパネル（はりとして） ----

export type SandwichInput = {
	L: number; b: number; tf: number; tc: number;
	Ef: number; Gc: number; rhof: number; rhoc: number;
	P: number; support: 'simple' | 'cantilever';
};

export type SandwichResult = {
	/** 面材の中心どうしの距離 d = tc + tf [mm] */
	d: number;
	/** 曲げ剛性 [N·mm²]（面材だけ。心材の曲げの寄与は無視） */
	D: number;
	/** せん断剛性 S = Gc·b·d²/tc [N] */
	Sshear: number;
	/** 最大曲げモーメント [N·mm]、最大せん断力 [N] */
	M: number;
	V: number;
	/** 面材の応力（中央の平均）[MPa]、心材のせん断応力 [MPa] */
	sigmaF: number;
	tauC: number;
	/** たわみ（曲げ・せん断・合計）[mm] */
	wBend: number;
	wShear: number;
	w: number;
	/** 同じ曲げ剛性の一枚板（面材と同じ材料）の厚さ [mm] と、重さの比（サンドイッチ / 一枚板） */
	hSolid: number;
	massRatio: number;
};

/** `$[sandwich L=1000 b=100 tf=1 tc=20 Ef=70000 Gc=50 rhof=2700 rhoc=80 P=1000 support=simple]`（support は simple・cantilever） */
export function parseSandwich(src: string): SandwichInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	const support = a.kv.get('support') ?? 'simple';
	if (support !== 'simple' && support !== 'cantilever') return null;
	const v = readNumbers(a.kv, {
		L: { def: 1000, min: 1, max: 1e5 },
		b: { def: 100, min: 1, max: 1e5 },
		tf: { def: 1, min: 0.01, max: 100 },
		tc: { def: 20, min: 0.1, max: 1000 },
		Ef: { def: 70000, min: 1, max: 1e6 },
		Gc: { def: 50, min: 0.01, max: 1e5 },
		rhof: { def: 2700, min: 1, max: 1e5 },
		rhoc: { def: 80, min: 1, max: 1e5 },
		P: { def: 1000, min: -1e7, max: 1e7 },
	}, ['support']);
	if (v == null) return null;
	return { ...v, support };
}

/**
 * 単位の取り違え（GPa で入れた）を疑う値。面材の弾性率が 500 MPa 未満、心材のせん断弾性係数が 1 MPa 未満なら、
 * 'ef'・'gc' を返す（計算はそのまま続ける。面材にもっと軟らかい材料を使う場合もあるので止めない）
 */
export function sandwichUnitWarnings(s: Pick<SandwichInput, 'Ef' | 'Gc'>): ('ef' | 'gc')[] {
	const out: ('ef' | 'gc')[] = [];
	if (s.Ef < 500) out.push('ef');
	if (s.Gc < 1) out.push('gc');
	return out;
}

/** 面材の厚さを考えた曲げ剛性 D = Ef·b·tf³/6 + Ef·b·tf·d²/2、せん断剛性 S = Gc·b·d²/tc。荷重は単純支持の中央か片持ちの先端の集中荷重 */
export function solveSandwich(s: SandwichInput): SandwichResult {
	const d = s.tc + s.tf;
	const D = s.Ef * s.b * s.tf ** 3 / 6 + s.Ef * s.b * s.tf * d * d / 2;
	const Sshear = s.Gc * s.b * d * d / s.tc;
	const simple = s.support === 'simple';
	const M = simple ? s.P * s.L / 4 : s.P * s.L;
	const V = simple ? s.P / 2 : s.P;
	const wBend = simple ? s.P * s.L ** 3 / (48 * D) : s.P * s.L ** 3 / (3 * D);
	const wShear = simple ? s.P * s.L / (4 * Sshear) : s.P * s.L / Sshear;
	const sigmaF = M / (s.tf * d * s.b);
	const tauC = V / (d * s.b);
	const hSolid = Math.cbrt(12 * D / (s.Ef * s.b));
	const massRatio = (2 * s.tf * s.rhof + s.tc * s.rhoc) / (hSolid * s.rhof);
	return { d, D, Sshear, M, V, sigmaF, tauC, wBend, wShear, w: wBend + wShear, hSolid, massRatio };
}

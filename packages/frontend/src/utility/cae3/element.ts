/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 27 節点の直方体の要素（Mech-Misskey で追加）。各向きに 2 次の形状関数の積。節点は i + 3j + 9k（i・j・k は 0・1・2 で、局所座標 −1・0・1）。
// 体積の積分は、いつも 5×5×5 の決まった点の重みにまとめる。剛性の被積分関数は各向きに 4 次までなので、
// もとの積分点がいくつあっても、4 次までの多項式の積分が同じになる重みにすれば、剛性は変わらない

/** 要素の節点の数・自由度の数・対称の半分（下三角。行の順）の数 */
export const NODES = 27;
export const DOFS = 81;
export const PACKED = DOFS * (DOFS + 1) / 2;

/** まとめる先の点の数（1 つの向き・合計） */
export const Q1 = 5;
export const Q3 = Q1 * Q1 * Q1;

/** ガウス・ルジャンドルの 5 点（区間 −1〜1） */
const A5 = Math.sqrt(5 - 2 * Math.sqrt(10 / 7)) / 3;
const B5 = Math.sqrt(5 + 2 * Math.sqrt(10 / 7)) / 3;
export const GAUSS5_X = [-B5, -A5, 0, A5, B5] as const;
export const GAUSS5_W = [(322 - 13 * Math.sqrt(70)) / 900, (322 + 13 * Math.sqrt(70)) / 900, 128 / 225, (322 + 13 * Math.sqrt(70)) / 900, (322 - 13 * Math.sqrt(70)) / 900] as const;

export const GAUSS3_X = [-Math.sqrt(0.6), 0, Math.sqrt(0.6)] as const;
export const GAUSS3_W = [5 / 9, 8 / 9, 5 / 9] as const;

/** 1 つの向きの形状関数 3 つの値を out[at…] に書く */
export function shape1(t: number, out: Float64Array, at = 0): void {
	out[at] = t * (t - 1) / 2;
	out[at + 1] = 1 - t * t;
	out[at + 2] = t * (t + 1) / 2;
}

/** 1 つの向きの形状関数 3 つの微分 */
export function deriv1(t: number, out: Float64Array, at = 0): void {
	out[at] = t - 0.5;
	out[at + 1] = -2 * t;
	out[at + 2] = t + 0.5;
}

const DENOMINATOR = GAUSS5_X.map((x, i) => GAUSS5_X.reduce((p, y, j) => (i === j ? p : p * (x - y)), 1));

/** ガウスの 5 点を通る 4 次の多項式（点 i で 1、ほかの点で 0）5 つの、t での値 */
export function lagrange5(t: number, out: Float64Array, at = 0): void {
	for (let i = 0; i < Q1; i++) {
		let p = 1;
		for (let j = 0; j < Q1; j++) if (j !== i) p *= t - GAUSS5_X[j];
		out[at + i] = p / DENOMINATOR[i];
	}
}

/** 5 点での、形状関数の値の積・値と微分の積・微分の積。[9 * (3i + j) の順] × 5 点 */
const PRODUCT: Float64Array[] = [0, 1, 2, 3].map(() => new Float64Array(9 * Q1));
const VALUE5 = new Float64Array(3 * Q1);
{
	const v = new Float64Array(3);
	const d = new Float64Array(3);
	for (let q = 0; q < Q1; q++) {
		shape1(GAUSS5_X[q], v);
		deriv1(GAUSS5_X[q], d);
		for (let i = 0; i < 3; i++) {
			VALUE5[3 * q + i] = v[i];
			for (let j = 0; j < 3; j++) {
				const at = (3 * i + j) * Q1 + q;
				PRODUCT[0][at] = v[i] * v[j];
				PRODUCT[1][at] = d[i] * v[j];
				PRODUCT[2][at] = v[i] * d[j];
				PRODUCT[3][at] = d[i] * d[j];
			}
		}
	}
}

const X1 = new Float64Array(9 * Q1 * Q1);
const X2 = new Float64Array(81 * Q1);
/** ∫ ∂p N_i ∂s N_j dV。(p, s) = (0,0) (0,1) (0,2) (1,1) (1,2) (2,2) の順に 27×27 */
const GRAD = [0, 1, 2, 3, 4, 5].map(() => new Float64Array(NODES * NODES));
const PAIRS = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const;
const PAIR_AT = [[0, 1, 2], [1, 3, 4], [2, 4, 5]] as const;

/**
 * 要素の剛性（下三角。行の順に詰めたもの）を out[at…] に書く。w は 5×5×5 の点の重み [mm³]（x が先に回る）、h は要素の辺 [mm]。
 * lam・mu はラメの定数 [MPa]
 */
export function stiffness(w: ArrayLike<number>, h: readonly number[], lam: number, mu: number, out: Float64Array | Float32Array, at = 0): void {
	for (let c = 0; c < 6; c++) {
		const [p, s] = PAIRS[c];
		const scale = 4 / (h[p] * h[s]);
		const B = [0, 1, 2].map(d => PRODUCT[(d === p ? 1 : 0) + (d === s ? 2 : 0)]);
		X1.fill(0);
		for (let ij = 0; ij < 9; ij++) for (let yz = 0; yz < Q1 * Q1; yz++) {
			let v = 0;
			for (let q = 0; q < Q1; q++) v += B[0][ij * Q1 + q] * w[yz * Q1 + q];
			X1[ij * Q1 * Q1 + yz] = v;
		}
		for (let ij = 0; ij < 9; ij++) for (let kl = 0; kl < 9; kl++) for (let z = 0; z < Q1; z++) {
			let v = 0;
			for (let q = 0; q < Q1; q++) v += B[1][kl * Q1 + q] * X1[(ij * Q1 + z) * Q1 + q];
			X2[(ij * 9 + kl) * Q1 + z] = v;
		}
		const g = GRAD[c];
		for (let ij = 0; ij < 9; ij++) for (let kl = 0; kl < 9; kl++) for (let mn = 0; mn < 9; mn++) {
			let v = 0;
			for (let q = 0; q < Q1; q++) v += B[2][mn * Q1 + q] * X2[(ij * 9 + kl) * Q1 + q];
			const a = ((ij / 3) | 0) + 3 * ((kl / 3) | 0) + 9 * ((mn / 3) | 0);
			const b = ij % 3 + 3 * (kl % 3) + 9 * (mn % 3);
			g[a * NODES + b] = v * scale;
		}
	}
	let o = at;
	for (let a = 0; a < NODES; a++) for (let p = 0; p < 3; p++) {
		for (let b = 0; b <= a; b++) {
			const ab = a * NODES + b; const ba = b * NODES + a;
			for (let s = 0; s < (b === a ? p + 1 : 3); s++) {
				// (p, s) と (s, p) の微分の積分。表に無い側は、a と b を入れ替えたもの
				const c = PAIR_AT[p][s];
				const ps = p <= s ? GRAD[c][ab] : GRAD[c][ba];
				const sp = p <= s ? GRAD[c][ba] : GRAD[c][ab];
				out[o++] = lam * ps + mu * sp + (p === s ? mu * (GRAD[0][ab] + GRAD[3][ab] + GRAD[5][ab]) : 0);
			}
		}
	}
}

/** ∫ N_i dV（重み w のまとめた点で）を out[at…] に書く */
export function volumeLoads(w: ArrayLike<number>, out: Float64Array, at = 0): void {
	for (let i = 0; i < NODES; i++) out[at + i] = 0;
	for (let z = 0; z < Q1; z++) for (let y = 0; y < Q1; y++) for (let x = 0; x < Q1; x++) {
		const v = w[x + Q1 * (y + Q1 * z)];
		for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) {
			const s = v * VALUE5[3 * z + k] * VALUE5[3 * y + j];
			for (let i = 0; i < 3; i++) out[at + i + 3 * j + 9 * k] += s * VALUE5[3 * x + i];
		}
	}
}

const SX = new Float64Array(3);
const SY = new Float64Array(3);
const SZ = new Float64Array(3);
const DX = new Float64Array(3);
const DY = new Float64Array(3);
const DZ = new Float64Array(3);

/** 局所座標 (x, y, z) での形状関数 27 個 */
export function shape27(x: number, y: number, z: number, out: Float64Array): void {
	shape1(x, SX); shape1(y, SY); shape1(z, SZ);
	let n = 0;
	for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) {
		const s = SY[j] * SZ[k];
		for (let i = 0; i < 3; i++) out[n++] = SX[i] * s;
	}
}

/** 局所座標 (x, y, z) での、形状関数の勾配 [1/mm]（27 × 3） */
export function gradient27(x: number, y: number, z: number, h: readonly number[], out: Float64Array): void {
	shape1(x, SX); shape1(y, SY); shape1(z, SZ);
	deriv1(x, DX); deriv1(y, DY); deriv1(z, DZ);
	const sx = 2 / h[0]; const sy = 2 / h[1]; const sz = 2 / h[2];
	let n = 0;
	for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
		out[n++] = DX[i] * SY[j] * SZ[k] * sx;
		out[n++] = SX[i] * DY[j] * SZ[k] * sy;
		out[n++] = SX[i] * SY[j] * DZ[k] * sz;
	}
}

/** ラメの定数 [MPa] */
export function lame(E: number, nu: number): { lam: number; mu: number } {
	return { lam: E * nu / ((1 + nu) * (1 - 2 * nu)), mu: E / (2 * (1 + nu)) };
}

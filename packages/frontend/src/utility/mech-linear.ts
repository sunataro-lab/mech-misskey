/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 連立方程式と固有値の解き方（Mech-Misskey で追加。mech.5）。
// はり・トラス（小さい密な行列）と 2 次元の CAE（帯の形にした対称な行列）で使う

export class SingularError extends Error {
	constructor() {
		super('singular matrix');
	}
}

/**
 * 密な行列の連立方程式 A x = b を、部分ピボットの付いたガウスの消去法で解く（A と b は書き換えない）。
 * ピボットが tol × 行列の最大の大きさより小さければ SingularError（支えが足りない構造など）
 */
export function solveDense(a: number[][], b: number[], tol = 1e-10): number[] {
	const n = b.length;
	const m = a.map((row, i) => [...row, b[i]]);
	let scale = 0;
	for (const row of a) for (const v of row) scale = Math.max(scale, Math.abs(v));
	if (scale === 0) throw new SingularError();
	for (let col = 0; col < n; col++) {
		let piv = col;
		for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
		if (Math.abs(m[piv][col]) < tol * scale) throw new SingularError();
		if (piv !== col) [m[piv], m[col]] = [m[col], m[piv]];
		const p = m[col][col];
		for (let r = col + 1; r < n; r++) {
			const f = m[r][col] / p;
			if (f === 0) continue;
			for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let r = n - 1; r >= 0; r--) {
		let s = m[r][n];
		for (let c = r + 1; c < n; c++) s -= m[r][c] * x[c];
		x[r] = s / m[r][r];
	}
	return x;
}

/**
 * 帯の行列（|i − j| > bw の成分が 0）の連立方程式を、帯の中だけのガウスの消去法で解く（A と b は書き換えない）。
 * ピボットは取らないので、対称で正定値の行列（支えのあるはりの剛性行列など）に使う。手間は n·bw² ほど。
 * ピボットが tol × 行列の最大の大きさより小さければ SingularError
 */
export function solveBanded(a: number[][], b: number[], bw: number, tol = 1e-10): number[] {
	const n = b.length;
	const m = a.map(row => [...row]);
	const y = [...b];
	let scale = 0;
	for (const row of a) for (const v of row) scale = Math.max(scale, Math.abs(v));
	if (scale === 0) throw new SingularError();
	for (let col = 0; col < n; col++) {
		const p = m[col][col];
		if (!(Math.abs(p) >= tol * scale)) throw new SingularError();
		const last = Math.min(n - 1, col + bw);
		for (let r = col + 1; r <= last; r++) {
			const f = m[r][col] / p;
			if (f === 0) continue;
			for (let c = col; c <= last; c++) m[r][c] -= f * m[col][c];
			y[r] -= f * y[col];
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let r = n - 1; r >= 0; r--) {
		let s = y[r];
		const last = Math.min(n - 1, r + bw);
		for (let c = r + 1; c <= last; c++) s -= m[r][c] * x[c];
		x[r] = s / m[r][r];
	}
	return x;
}

/** 疎な対称行列を組み立てるための入れ物（行ごとの Map） */
export class SparseSym {
	rows: Map<number, number>[];
	constructor(public n: number) {
		this.rows = Array.from({ length: n }, () => new Map());
	}

	add(i: number, j: number, v: number) {
		if (v === 0) return;
		const row = this.rows[i];
		row.set(j, (row.get(j) ?? 0) + v);
	}

	get(i: number, j: number): number {
		return this.rows[i].get(j) ?? 0;
	}

	mul(x: ArrayLike<number>): Float64Array {
		const y = new Float64Array(this.n);
		for (let i = 0; i < this.n; i++) {
			let s = 0;
			for (const [j, v] of this.rows[i]) s += v * x[j];
			y[i] = s;
		}
		return y;
	}
}

/**
 * 帯の幅を小さくする並べ替え（逆 Cuthill–McKee）。perm[新しい番号] = もとの番号。
 * adjacency はもとの番号でのつながり
 */
export function reverseCuthillMcKee(adjacency: number[][]): number[] {
	const n = adjacency.length;
	const visited = new Uint8Array(n);
	const order: number[] = [];
	const degree = adjacency.map(a => a.length);
	while (order.length < n) {
		// 残りのうち、つながりの最も少ないものから始める
		let start = -1;
		for (let i = 0; i < n; i++) if (!visited[i] && (start < 0 || degree[i] < degree[start])) start = i;
		const queue = [start];
		visited[start] = 1;
		for (let qi = 0; qi < queue.length; qi++) {
			const v = queue[qi];
			order.push(v);
			const next = adjacency[v].filter(w => !visited[w]).sort((p, q) => degree[p] - degree[q]);
			for (const w of next) {
				visited[w] = 1;
				queue.push(w);
			}
		}
	}
	return order.reverse();
}

/** BandCholesky の特異の目安（ピボット ÷ もとの対角）。既定 */
export const PIVOT_TOL = 1e-10;
/** 弱い所（トポロジー最適化の抜けた要素など）が混じる行列に使う、緩い目安 */
export const PIVOT_TOL_LOOSE = 1e-13;

/**
 * 対称な正定値の帯行列のコレスキー分解。行列は「下の帯」だけを持つ（band[i][k] = A[i][i - bw + k]、k = bw が対角）。
 * 並べ替えたあとの番号で持つ
 */
export class BandCholesky {
	private l: Float64Array;
	constructor(public n: number, public bw: number, values: (i: number, j: number) => number, pivotTol = PIVOT_TOL) {
		const w = bw + 1;
		const l = new Float64Array(n * w);
		const first = new Int32Array(n);
		for (let i = 0; i < n; i++) {
			const j0 = Math.max(0, i - bw);
			for (let j = j0; j <= i; j++) l[i * w + (j - i + bw)] = values(i, j);
			let f = j0;
			while (f < i && l[i * w + (f - i + bw)] === 0) f++;
			first[i] = f;
		}
		// 分解（帯の中だけ）。ピボットがもとの対角の pivotTol 倍以下なら特異とする。
		// 0 と比べるだけだと、剛体の動きが残る行列（支えが足りない構造）の丸めの誤差が正に出たときに解けてしまう
		for (let i = 0; i < n; i++) {
			const j0 = first[i];
			const d = l[i * w + bw];
			for (let j = j0; j <= i; j++) {
				let s = l[i * w + (j - i + bw)];
				const k0 = Math.max(j0, first[j]);
				for (let k = k0; k < j; k++) s -= l[i * w + (k - i + bw)] * l[j * w + (k - j + bw)];
				if (i === j) {
					if (!(d > 0) || !(s > pivotTol * d)) throw new SingularError();
					l[i * w + bw] = Math.sqrt(s);
				} else {
					l[i * w + (j - i + bw)] = s / l[j * w + bw];
				}
			}
		}
		this.l = l;
	}

	solve(b: ArrayLike<number>): Float64Array {
		const { n, bw, l } = this;
		const w = bw + 1;
		const y = Float64Array.from(b);
		for (let i = 0; i < n; i++) {
			let s = y[i];
			for (let k = Math.max(0, i - bw); k < i; k++) s -= l[i * w + (k - i + bw)] * y[k];
			y[i] = s / l[i * w + bw];
		}
		for (let i = n - 1; i >= 0; i--) {
			let s = y[i];
			for (let k = i + 1; k <= Math.min(n - 1, i + bw); k++) s -= l[k * w + (i - k + bw)] * y[k];
			y[i] = s / l[i * w + bw];
		}
		return y;
	}
}

/**
 * 疎な対称行列（自由度だけを残したもの）を並べ替えて帯にし、分解したもの。
 * solve はもとの番号の右辺を受け取り、もとの番号の解を返す
 */
export class SparseSolver {
	private chol: BandCholesky;
	private perm: number[];
	private inv: Int32Array;
	constructor(a: SparseSym, shift?: { m: SparseSym; s: number }, opts: { pivotTol?: number } = {}) {
		const n = a.n;
		const adjacency = a.rows.map((row, i) => [...row.keys()].filter(j => j !== i));
		this.perm = reverseCuthillMcKee(adjacency);
		this.inv = new Int32Array(n);
		this.perm.forEach((old, nu) => { this.inv[old] = nu; });
		let bw = 0;
		for (let i = 0; i < n; i++) for (const j of a.rows[i].keys()) bw = Math.max(bw, Math.abs(this.inv[i] - this.inv[j]));
		if (shift != null) for (let i = 0; i < n; i++) for (const j of shift.m.rows[i].keys()) bw = Math.max(bw, Math.abs(this.inv[i] - this.inv[j]));
		const perm = this.perm;
		this.chol = new BandCholesky(n, bw, (i, j) => {
			const v = a.get(perm[i], perm[j]);
			return shift == null ? v : v + shift.s * shift.m.get(perm[i], perm[j]);
		}, opts.pivotTol);
	}

	get bandwidth(): number {
		return this.chol.bw;
	}

	solve(b: ArrayLike<number>): Float64Array {
		const n = this.perm.length;
		const pb = new Float64Array(n);
		for (let i = 0; i < n; i++) pb[i] = b[this.perm[i]];
		const px = this.chol.solve(pb);
		const x = new Float64Array(n);
		for (let i = 0; i < n; i++) x[this.perm[i]] = px[i];
		return x;
	}
}

/** 対称な密行列の固有値と固有ベクトル（ヤコビ法）。値は小さい順、vectors[k] が k 番目 */
export function symmetricEigen(a: number[][]): { values: number[]; vectors: number[][] } {
	const n = a.length;
	const m = a.map(r => [...r]);
	const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
	// 収束の判定は対角の二乗和との比で（絶対値 1e-24 だと、成分が小さい行列は回す前に止まる）
	let diag0 = 0;
	for (let p = 0; p < n; p++) diag0 += m[p][p] ** 2;
	for (let sweep = 0; sweep < 100; sweep++) {
		let off = 0;
		let diag = 0;
		for (let p = 0; p < n; p++) {
			diag += m[p][p] ** 2;
			for (let q = p + 1; q < n; q++) off += m[p][q] ** 2;
		}
		if (off === 0 || off <= 1e-30 * Math.max(diag, diag0)) break;
		for (let p = 0; p < n; p++) {
			for (let q = p + 1; q < n; q++) {
				if (Math.abs(m[p][q]) < 1e-300) continue;
				const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
				const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
				const c = 1 / Math.sqrt(t * t + 1);
				const s = t * c;
				for (let k = 0; k < n; k++) {
					const mkp = m[k][p];
					const mkq = m[k][q];
					m[k][p] = c * mkp - s * mkq;
					m[k][q] = s * mkp + c * mkq;
				}
				for (let k = 0; k < n; k++) {
					const mpk = m[p][k];
					const mqk = m[q][k];
					m[p][k] = c * mpk - s * mqk;
					m[q][k] = s * mpk + c * mqk;
				}
				for (let k = 0; k < n; k++) {
					const vkp = v[k][p];
					const vkq = v[k][q];
					v[k][p] = c * vkp - s * vkq;
					v[k][q] = s * vkp + c * vkq;
				}
			}
		}
	}
	const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => m[i][i] - m[j][j]);
	return { values: idx.map(i => m[i][i]), vectors: idx.map(i => v.map(row => row[i])) };
}

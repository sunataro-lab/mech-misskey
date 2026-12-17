/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の弱圧縮性 SPH（粒子法）の計算の芯（Mech-Misskey で追加。mech.9）。
// 核関数は Wendland C2（台は 2h）、密度は連続の式、圧力は Tait の状態方程式（γ = 7）。
// 粘性は Morris ほか（1997）の層流の項。自由表面の流れには Monaghan の人工粘性を足せる。
// 壁は 3 層の粒子で、壁の粒子の圧力と速さを近くの流体から外挿する（Adami ほか 2012 の形）。
// Hele-Shaw のセル（厚さ方向に平均した式）では、粒子ごとの抵抗 −λv を半陰的に足す。
// 時間は半陰的 Euler（密度を今の速さで進めてから圧力と加速度を求め、新しい速さで位置を進める）。ステップは決まった値（数える前に決める）。
// 単位は SI（m・s・kg）。描く側・読み取りの側で mm などに直す

/** 2 次元の Wendland C2 の係数 7/(4π)（h² で割って使う） */
const WENDLAND_2D = 7 / (4 * Math.PI);

/** 核関数 W(r, h)。台は r < 2h */
export function kernelW(r: number, h: number): number {
	const q = r / h;
	if (q >= 2) return 0;
	const t = 1 - q / 2;
	return WENDLAND_2D / (h * h) * t * t * t * t * (2 * q + 1);
}

/** 核関数の r による微分 dW/dr（0 以下） */
export function kernelDW(r: number, h: number): number {
	const q = r / h;
	if (q >= 2) return 0;
	const t = 1 - q / 2;
	return WENDLAND_2D / (h * h * h) * (-5 * q) * t * t * t;
}

/** Tait の状態方程式の指数 */
export const TAIT_GAMMA = 7;

export type SphParams = {
	/** 粒子の間隔 [m] と、核関数の幅 h [m]（台は 2h） */
	dx: number;
	h: number;
	/** 基準の密度 [kg/m³] と、人工の音速 [m/s] */
	rho0: number;
	c0: number;
	/** 動粘度 [m²/s]（Morris の項） */
	nu: number;
	/** Monaghan の人工粘性の係数（0 で使わない） */
	alpha: number;
	/** 体積力の加速度 [m/s²]（重力、ポアズイユの駆動） */
	gx: number;
	gy: number;
	/** x の向きに周期（[x0, x1)）。null なら周期なし */
	periodicX: [number, number] | null;
	/** 粒子が出てはいけない箱（出たら発散とみなす。下の吸い込みより下は除く） */
	bounds: { x0: number; x1: number; y0: number; y1: number };
	/** この高さより下に落ちた流体の粒子は消す（null なら消さない） */
	sinkY: number | null;
	/** 時間のステップ [s] */
	dt: number;
	/** 運動の式だけに足す背景の圧力 [Pa]（負の圧力で粒子が寄り集まるのを防ぐ。省略は 0） */
	pBack?: number;
};

export type SphSystem = {
	params: SphParams;
	/** 粒子の数（流体 + 壁）。前の nFluid 個が流体 */
	n: number;
	nFluid: number;
	/** 粒子 1 つの質量 [kg/m]（2 次元なので奥行き 1 m あたり） */
	mass: number;
	/** 状態方程式の係数 B = ρ0 c0² / γ */
	B: number;
	x: Float64Array;
	y: Float64Array;
	vx: Float64Array;
	vy: Float64Array;
	rho: Float64Array;
	p: Float64Array;
	/** 壁の粒子の、粘性に使う外挿した速さ（流体の粒子では使わない） */
	wvx: Float64Array;
	wvy: Float64Array;
	/** 流体の粒子が残っているか（1）消えたか（0）。壁はいつも 1 */
	active: Uint8Array;
	ax: Float64Array;
	ay: Float64Array;
	drho: Float64Array;
	/**
	 * 流体の粒子ごとの抵抗の係数 λ [1/s]（Hele-Shaw のセルの 12ν/b²）。加速度に −λv を足す。
	 * ステップを縛らないよう半陰的に（v ← (v + dt·a)/(1 + dt·λ)）。null なら抵抗なし
	 */
	drag: Float64Array | null;
	t: number;
	steps: number;
	/** 近傍の一覧（CSR の形）。作り直すたびに使い回す */
	nbStart: Int32Array;
	nbJ: Int32Array;
	nbDx: Float64Array;
	nbDy: Float64Array;
	nbR: Float64Array;
	/** セルの一覧（数え上げの並べ替え） */
	cellStart: Int32Array;
	cellIdx: Int32Array;
	cellOf: Int32Array;
	grid: { nx: number; ny: number; size: number; x0: number; y0: number };
};

/** 圧力から密度（Tait の逆）。極端に負の圧力では基準の 1/2 で止める */
export function densityOf(p: number, rho0: number, B: number): number {
	const r = p / B + 1;
	if (!(r > 1 / 128)) return rho0 / 2;
	return rho0 * Math.pow(r, 1 / TAIT_GAMMA);
}

/** 密度から圧力（Tait） */
export function pressureOf(rho: number, rho0: number, B: number): number {
	return B * (Math.pow(rho / rho0, TAIT_GAMMA) - 1);
}

/** セルの格子の大きさ（数え上げ）。台 2h 以上の大きさで箱を割る */
export function gridShape(params: SphParams): { nx: number; ny: number; size: number; x0: number; y0: number } {
	const support = 2 * params.h;
	const { x0, x1, y0, y1 } = params.bounds;
	if (params.periodicX != null) {
		const [p0, p1] = params.periodicX;
		const nx = Math.max(3, Math.floor((p1 - p0) / support));
		// 周期の向きは箱の幅をぴったり nx 個に割る（台より大きいセル）
		const ny = Math.max(1, Math.ceil((y1 - y0) / support));
		return { nx, ny, size: support, x0: p0, y0 };
	}
	const nx = Math.max(1, Math.ceil((x1 - x0) / support));
	const ny = Math.max(1, Math.ceil((y1 - y0) / support));
	return { nx, ny, size: support, x0, y0 };
}

/**
 * 粒子を並べた結果から計算の入れ物を作る。流体の粒子を先に、壁の粒子を後に渡す。
 * 流体の初めの密度は fluidRho（静水圧など）で、なければ基準の密度
 */
export function createSystem(params: SphParams, fluid: { x: number[]; y: number[]; rho?: number[]; vx?: number[] }, walls: { x: number[]; y: number[] }): SphSystem {
	const nFluid = fluid.x.length;
	const n = nFluid + walls.x.length;
	const B = params.rho0 * params.c0 * params.c0 / TAIT_GAMMA;
	const sys: SphSystem = {
		params,
		n,
		nFluid,
		mass: params.rho0 * params.dx * params.dx,
		B,
		x: new Float64Array(n),
		y: new Float64Array(n),
		vx: new Float64Array(n),
		vy: new Float64Array(n),
		rho: new Float64Array(n),
		p: new Float64Array(n),
		wvx: new Float64Array(n),
		wvy: new Float64Array(n),
		active: new Uint8Array(n),
		ax: new Float64Array(n),
		ay: new Float64Array(n),
		drho: new Float64Array(n),
		drag: null,
		t: 0,
		steps: 0,
		nbStart: new Int32Array(n + 1),
		nbJ: new Int32Array(n * 32),
		nbDx: new Float64Array(n * 32),
		nbDy: new Float64Array(n * 32),
		nbR: new Float64Array(n * 32),
		cellStart: new Int32Array(0),
		cellIdx: new Int32Array(n),
		cellOf: new Int32Array(n),
		grid: gridShape(params),
	};
	sys.cellStart = new Int32Array(sys.grid.nx * sys.grid.ny + 1);
	for (let i = 0; i < nFluid; i++) {
		sys.x[i] = fluid.x[i];
		sys.y[i] = fluid.y[i];
		sys.rho[i] = fluid.rho?.[i] ?? params.rho0;
		sys.p[i] = pressureOf(sys.rho[i], params.rho0, B);
		sys.vx[i] = fluid.vx?.[i] ?? 0;
		sys.active[i] = 1;
	}
	for (let k = 0; k < walls.x.length; k++) {
		const i = nFluid + k;
		sys.x[i] = walls.x[k];
		sys.y[i] = walls.y[k];
		sys.rho[i] = params.rho0;
		sys.active[i] = 1;
	}
	return sys;
}

/** セルの番号（箱の外は端のセルに寄せる。箱の外の粒子は発散の確かめで先に止まる） */
function cellIndex(sys: SphSystem, x: number, y: number): number {
	const g = sys.grid;
	let cx = Math.floor((x - g.x0) / (sys.params.periodicX != null ? (sys.params.periodicX[1] - sys.params.periodicX[0]) / g.nx : g.size));
	let cy = Math.floor((y - g.y0) / g.size);
	if (cx < 0) cx = 0; else if (cx >= g.nx) cx = g.nx - 1;
	if (cy < 0) cy = 0; else if (cy >= g.ny) cy = g.ny - 1;
	return cy * g.nx + cx;
}

/** 近傍の一覧を作り直す（台 2h の中にいる組だけ。自分は入れない） */
export function buildNeighbors(sys: SphSystem): void {
	const { n, grid: g } = sys;
	const nCells = g.nx * g.ny;
	const start = sys.cellStart;
	start.fill(0);
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) { sys.cellOf[i] = -1; continue; }
		const c = cellIndex(sys, sys.x[i], sys.y[i]);
		sys.cellOf[i] = c;
		start[c + 1]++;
	}
	for (let c = 0; c < nCells; c++) start[c + 1] += start[c];
	const fill = start.slice(0, nCells);
	for (let i = 0; i < n; i++) {
		const c = sys.cellOf[i];
		if (c < 0) continue;
		sys.cellIdx[fill[c]++] = i;
	}

	const support = 2 * sys.params.h;
	const support2 = support * support;
	const per = sys.params.periodicX;
	const lx = per != null ? per[1] - per[0] : 0;
	let count = 0;
	for (let i = 0; i < n; i++) {
		sys.nbStart[i] = count;
		const c = sys.cellOf[i];
		if (c < 0) continue;
		// 壁どうしは使わないので、壁の粒子は流体の近傍だけを集める
		const iWall = i >= sys.nFluid;
		const cx = c % g.nx;
		const cy = (c - cx) / g.nx;
		for (let dcy = -1; dcy <= 1; dcy++) {
			const ny = cy + dcy;
			if (ny < 0 || ny >= g.ny) continue;
			for (let dcx = -1; dcx <= 1; dcx++) {
				let nx = cx + dcx;
				if (per != null) nx = (nx + g.nx) % g.nx;
				else if (nx < 0 || nx >= g.nx) continue;
				const cc = ny * g.nx + nx;
				for (let k = start[cc]; k < start[cc + 1]; k++) {
					const j = sys.cellIdx[k];
					if (j === i) continue;
					if (iWall && j >= sys.nFluid) continue;
					let ddx = sys.x[i] - sys.x[j];
					if (per != null) {
						if (ddx > lx / 2) ddx -= lx; else if (ddx < -lx / 2) ddx += lx;
					}
					const ddy = sys.y[i] - sys.y[j];
					const r2 = ddx * ddx + ddy * ddy;
					if (r2 >= support2) continue;
					if (count >= sys.nbJ.length) growNeighbors(sys);
					sys.nbJ[count] = j;
					sys.nbDx[count] = ddx;
					sys.nbDy[count] = ddy;
					sys.nbR[count] = Math.sqrt(r2);
					count++;
				}
			}
		}
	}
	sys.nbStart[n] = count;
}

function growNeighbors(sys: SphSystem): void {
	const size = sys.nbJ.length * 2;
	const j = new Int32Array(size); j.set(sys.nbJ); sys.nbJ = j;
	const dx = new Float64Array(size); dx.set(sys.nbDx); sys.nbDx = dx;
	const dy = new Float64Array(size); dy.set(sys.nbDy); sys.nbDy = dy;
	const r = new Float64Array(size); r.set(sys.nbR); sys.nbR = r;
}

/** 壁の粒子の圧力・密度・粘性に使う速さを、近くの流体から外挿する（壁は止まっている） */
export function extrapolateWalls(sys: SphSystem): void {
	const { params, nFluid, n } = sys;
	const h = params.h;
	for (let w = nFluid; w < n; w++) {
		let sw = 0; let sp = 0; let sr = 0; let su = 0; let sv = 0;
		for (let k = sys.nbStart[w]; k < sys.nbStart[w + 1]; k++) {
			const f = sys.nbJ[k];
			const wk = kernelW(sys.nbR[k], h);
			sw += wk;
			sp += sys.p[f] * wk;
			// (g − a_w)·Σ ρ_f r_wf W（r_wf = 壁 − 流体。nbDx は i − j の向き）
			sr += sys.rho[f] * (params.gx * sys.nbDx[k] + params.gy * sys.nbDy[k]) * wk;
			su += sys.vx[f] * wk;
			sv += sys.vy[f] * wk;
		}
		if (sw > 0) {
			const pw = (sp + sr) / sw;
			sys.p[w] = pw;
			sys.rho[w] = densityOf(pw, params.rho0, sys.B);
			// 滑らない壁: 壁の速さ 0 を挟んで流体の速さを折り返す
			sys.wvx[w] = -su / sw;
			sys.wvy[w] = -sv / sw;
		} else {
			sys.p[w] = 0;
			sys.rho[w] = params.rho0;
			sys.wvx[w] = 0;
			sys.wvy[w] = 0;
		}
	}
}

/** 流体の粒子の密度の変化（連続の式）。壁は本当の速さ（0）で数える（壁を通り抜けない） */
export function computeDensityRate(sys: SphSystem): void {
	const { params, nFluid, mass } = sys;
	const h = params.h;
	for (let i = 0; i < nFluid; i++) {
		if (sys.active[i] === 0) continue;
		const vxi = sys.vx[i];
		const vyi = sys.vy[i];
		let dr = 0;
		for (let k = sys.nbStart[i]; k < sys.nbStart[i + 1]; k++) {
			const j = sys.nbJ[k];
			const r = sys.nbR[k];
			if (r <= 0) continue;
			const dwdr = kernelDW(r, h);
			const wall = j >= nFluid;
			const vxj = wall ? 0 : sys.vx[j];
			const vyj = wall ? 0 : sys.vy[j];
			dr += mass * dwdr * ((vxi - vxj) * sys.nbDx[k] + (vyi - vyj) * sys.nbDy[k]) / r;
		}
		sys.drho[i] = dr;
	}
}

/** 流体の粒子の加速度（圧力・Morris の粘性・人工粘性・体積力） */
export function computeAccel(sys: SphSystem): void {
	const { params, nFluid, mass } = sys;
	const h = params.h;
	const eta2 = 0.01 * h * h;
	const nu = params.nu;
	const alpha = params.alpha;
	const pBack = params.pBack ?? 0;
	for (let i = 0; i < nFluid; i++) {
		if (sys.active[i] === 0) continue;
		const rhoi = sys.rho[i];
		const pr = (sys.p[i] + pBack) / (rhoi * rhoi);
		const vxi = sys.vx[i];
		const vyi = sys.vy[i];
		let ax = params.gx;
		let ay = params.gy;
		for (let k = sys.nbStart[i]; k < sys.nbStart[i + 1]; k++) {
			const j = sys.nbJ[k];
			const r = sys.nbR[k];
			if (r <= 0) continue;
			const dwdr = kernelDW(r, h);
			const rx = sys.nbDx[k];
			const ry = sys.nbDy[k];
			const gx = dwdr * rx / r;
			const gy = dwdr * ry / r;
			const wall = j >= nFluid;
			const rhoj = sys.rho[j];
			// 粘性は壁の外挿の速さで（滑らない）
			const uvx = vxi - (wall ? sys.wvx[j] : sys.vx[j]);
			const uvy = vyi - (wall ? sys.wvy[j] : sys.vy[j]);
			let f = -mass * (pr + (sys.p[j] + pBack) / (rhoj * rhoj));
			// Morris の層流の粘性（μ = ρν）。r·∇W = r dW/dr は負なので、速さの差を減らす向き
			const visc = mass * (rhoi + rhoj) * nu * (r * dwdr) / (rhoi * rhoj * (r * r + eta2));
			ax += visc * uvx;
			ay += visc * uvy;
			if (alpha > 0) {
				const vr = uvx * rx + uvy * ry;
				if (vr < 0) {
					const mu = h * vr / (r * r + eta2);
					f += mass * alpha * params.c0 * mu / ((rhoi + rhoj) / 2);
				}
			}
			ax += f * gx;
			ay += f * gy;
		}
		sys.ax[i] = ax;
		sys.ay[i] = ay;
	}
}

export type StepResult = 'ok' | 'diverged';

/**
 * 1 ステップ進める。値が有限でなくなるか、粒子が箱の外に出たら 'diverged'。
 * 順番は「密度（今の速さで）→ 圧力 → 壁の外挿 → 加速度（新しい圧力で）→ 速さ → 位置（新しい速さで）」。
 * 密度と速さを同じ古い値から進めると（前進 Euler）、音の揺れがステップごとに育つ
 */
export function stepSystem(sys: SphSystem): StepResult {
	const { params, nFluid } = sys;
	const dt = params.dt;
	buildNeighbors(sys);
	computeDensityRate(sys);
	for (let i = 0; i < nFluid; i++) {
		if (sys.active[i] === 0) continue;
		const rho = sys.rho[i] + dt * sys.drho[i];
		if (!(rho > 0) || !Number.isFinite(rho)) return 'diverged';
		sys.rho[i] = rho;
		sys.p[i] = pressureOf(rho, params.rho0, sys.B);
	}
	extrapolateWalls(sys);
	computeAccel(sys);
	const per = params.periodicX;
	const { x0, x1, y0, y1 } = params.bounds;
	// 音速を超える速さは、計算が壊れたしるし
	const vmax2 = params.c0 * params.c0;
	const drag = sys.drag;
	for (let i = 0; i < nFluid; i++) {
		if (sys.active[i] === 0) continue;
		const damp = drag != null ? 1 / (1 + dt * drag[i]) : 1;
		const vx = (sys.vx[i] + dt * sys.ax[i]) * damp;
		const vy = (sys.vy[i] + dt * sys.ay[i]) * damp;
		let x = sys.x[i] + dt * vx;
		const y = sys.y[i] + dt * vy;
		if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(x) || !Number.isFinite(y)) return 'diverged';
		if (vx * vx + vy * vy > vmax2) return 'diverged';
		if (per != null) {
			const lx = per[1] - per[0];
			if (x < per[0]) x += lx; else if (x >= per[1]) x -= lx;
		}
		sys.vx[i] = vx;
		sys.vy[i] = vy;
		sys.x[i] = x;
		sys.y[i] = y;
		if (params.sinkY != null && y < params.sinkY) {
			sys.active[i] = 0;
			continue;
		}
		if (x < x0 || x > x1 || y < y0 || y > y1) return 'diverged';
	}
	sys.t += dt;
	sys.steps++;
	return 'ok';
}

/** 残っている流体の粒子の数 */
export function activeFluid(sys: SphSystem): number {
	let c = 0;
	for (let i = 0; i < sys.nFluid; i++) c += sys.active[i];
	return c;
}

/** 時間のステップの上限（音速・粘性・体積力の 3 つ）。cfl は 0.25 より小さめに */
export function stableDt(h: number, c0: number, nu: number, g: number, cfl = 0.2): number {
	let dt = cfl * h / c0;
	if (nu > 0) dt = Math.min(dt, 0.125 * h * h / nu);
	if (g > 0) dt = Math.min(dt, 0.25 * Math.sqrt(h / g));
	return dt;
}

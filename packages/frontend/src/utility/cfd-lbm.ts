/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子ボルツマン法 D2Q9 の芯（衝突は MRT。Mech-Misskey で追加。2026.12.0-mech.6）。
// 衝突の行列と平衡のモーメントは Lallemand & Luo（2000）の形で、密度の基準 ρ0 = 1 の非圧縮の近似（速さ u = j）。
// 緩和の速さ: 粘性 sν = 1/τ、エネルギー se・その 2 乗 sε = 1.0（体積粘性を大きめにして、流し始めの音の波を早く消す）。
// 熱流束 sq は τ ≥ 0.6 で「bounce-back の壁が格子の中間に来る値」8(2 − sν)/(8 − sν)、τ < 0.6 では 1.2 に固定する
// （τ が 0.5 に近いと前者は 0 に近づき、翼が流し始めに壊れた。固定のぶん壁の位置が τ によって少しずれる）。値は自分で試して決めたもので、最適かは確かめていない。
// 壁: 固体の格子への halfway bounce-back（円柱と翼は Bouzidi ら 2001 の線形の補間）、キャビティのふたは動く壁の bounce-back、
// 流路は入口が Zou–He の速さの境界、出口が Zou–He の圧力の境界（ρ = 1、縦の速さ 0）、上下は滑り壁（鏡の反射）。
// 物体にかかる力は運動量交換法（曲がった壁の補正はしていない）

/** 9 方向の速さ（0 は止まっている分布） */
export const DIR_X = [0, 1, 0, -1, 0, 1, -1, -1, 1] as const;
export const DIR_Y = [0, 0, 1, 0, -1, 1, 1, -1, -1] as const;
/** 逆向きの方向 */
export const OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6] as const;
/** 上下の壁で y を反転した方向 */
const MIRROR_Y = [0, 1, 4, 3, 2, 8, 7, 6, 5] as const;
/** 重み */
export const WEIGHT = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36] as const;

/** MRT の緩和の速さ（粘性に関わらないもの） */
const S_E = 1.0;
const S_EPS = 1.0;
/** τ がこれより小さいときは sq を固定の値にする */
const TAU_MAGIC = 0.6;
const S_Q_LOW = 1.2;

export type LbmConfig = {
	nx: number;
	ny: number;
	/** 動粘度 [格子²/段] */
	nu: number;
	/** 代表の速さ [格子/段]（キャビティはふたの速さ、流路は入口の速さ） */
	U: number;
	/** cavity: 四方が壁で上のふたが +x に動く、channel: 左が入口・右が出口・上下が滑り壁 */
	mode: 'cavity' | 'channel';
	/** 固体の格子（1 が固体。添字 y * nx + x） */
	solid: Uint8Array;
	/** 補間する壁の距離の比（添字 dir * n + 格子。0 なら単純な bounce-back）。無ければ null */
	q: Float32Array | null;
	/** 流路の上下の壁（既定 slip: 滑り壁。noslip は止まった壁の bounce-back。試験で Schäfer–Turek の形に使う） */
	walls?: 'slip' | 'noslip';
	/** 流路の入口の速さの分布（既定 uniform。parabolic は放物線で、U が最大の速さ） */
	inlet?: 'uniform' | 'parabolic';
};

export type LbmStep = {
	/** 流体の速さの最大 [格子/段] */
	uMax: number;
	/** 密度の 1 からのずれの最大（キャビティのふたの両端の隅を除く） */
	rhoDev: number;
	/** 固体にかかる力（格子の単位、奥行き 1 あたり） */
	fx: number;
	fy: number;
};

export type LbmSolver = {
	readonly step: number;
	advance: () => LbmStep;
	/** 速さに scale を掛けて返す（固体は 0） */
	velocity: (scale: number) => { ux: Float32Array; uy: Float32Array };
};

/** 平衡分布（ρ0 = 1 の非圧縮の近似） */
export function equilibrium(i: number, rho: number, ux: number, uy: number): number {
	const cu = DIR_X[i] * ux + DIR_Y[i] * uy;
	return WEIGHT[i] * (rho + 3 * cu + 4.5 * cu * cu - 1.5 * (ux * ux + uy * uy));
}

export function createLbm(cfg: LbmConfig): LbmSolver {
	const { nx, ny, U, mode, solid, q } = cfg;
	const noSlip = cfg.walls === 'noslip';
	// 入口の各行の速さ（放物線は、壁が格子の中間 y = −1/2 と ny − 1/2 にある形）
	const inletU = new Float64Array(ny);
	for (let y = 0; y < ny; y++) {
		const s = (y + 0.5) / ny;
		inletU[y] = cfg.inlet === 'parabolic' ? 4 * U * s * (1 - s) : U;
	}
	const n = nx * ny;
	const tau = 3 * cfg.nu + 0.5;
	const sNu = 1 / tau;
	const S_Q = tau >= TAU_MAGIC ? 8 * (2 - sNu) / (8 - sNu) : S_Q_LOW;
	let f = new Float64Array(9 * n);
	let g = new Float64Array(9 * n);
	const off = DIR_X.map((cx, i) => cx + DIR_Y[i] * nx);

	// 流れの向きの隣がすべて流体で領域の中にある格子は、衝突のすぐあとに隣へ写す（速い道）。そうでない格子（壁・入口・出口の隣）は一覧にして後で扱う
	const edge = new Uint8Array(n);
	const edgeList: number[] = [];
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			const idx = y * nx + x;
			if (solid[idx] === 1) continue;
			for (let i = 1; i < 9; i++) {
				const tx = x + DIR_X[i];
				const ty = y + DIR_Y[i];
				if (tx < 0 || tx >= nx || ty < 0 || ty >= ny || solid[ty * nx + tx] === 1) {
					edge[idx] = 1;
					edgeList.push(idx);
					break;
				}
			}
		}
	}
	const edges = Int32Array.from(edgeList);
	// 補間（q < 1/2）で後ろの格子の衝突のあとの分布を使うので、その格子は f にも残す
	const keep = new Uint8Array(n);
	if (q != null) {
		for (const idx of edges) {
			const x = idx % nx;
			const y = (idx - x) / nx;
			for (let i = 1; i < 9; i++) {
				const qq = q[i * n + idx];
				if (!(qq > 0 && qq < 0.5)) continue;
				const bx = x - DIR_X[i];
				const by = y - DIR_Y[i];
				if (bx >= 0 && bx < nx && by >= 0 && by < ny) keep[by * nx + bx] = 1;
			}
		}
	}

	// キャビティのふたの両端の隅は速さが不連続で、密度が細かい格子ほど大きくずれる（128 格子で 12 % ほど）。
	// 発散の判定の密度は、この隅（3 × 3 格子）を除いて見る（NaN は速さと残りの格子で分かる）
	const rhoSkip = new Uint8Array(n);
	if (mode === 'cavity') {
		for (let y = Math.max(0, ny - 3); y < ny; y++) {
			for (let x = 0; x < Math.min(3, nx); x++) {
				rhoSkip[y * nx + x] = 1;
				rhoSkip[y * nx + nx - 1 - x] = 1;
			}
		}
	}

	// 初めの状態: キャビティは止まった流体、流路は入口と同じ流れ（入口の速さを 0 から上げると、流路全体を押す圧力で密度が 10 % を超えた）
	for (let idx = 0; idx < n; idx++) {
		const u = solid[idx] === 1 || mode !== 'channel' ? 0 : inletU[Math.floor(idx / nx)];
		for (let i = 0; i < 9; i++) f[i * n + idx] = equilibrium(i, 1, u, 0);
	}

	let step = 0;

	/** 衝突して、速い道の格子はそのまま g へ流す。ほかの格子は衝突のあとの分布を f に残す */
	function collide(): { uMax: number; rhoDev: number } {
		let u2Max = 0;
		let rhoDev = 0;
		const o1 = off[1]; const o2 = off[2]; const o3 = off[3]; const o4 = off[4];
		const o5 = off[5]; const o6 = off[6]; const o7 = off[7]; const o8 = off[8];
		for (let idx = 0; idx < n; idx++) {
			if (solid[idx] === 1) continue;
			const f0 = f[idx];
			const f1 = f[n + idx];
			const f2 = f[2 * n + idx];
			const f3 = f[3 * n + idx];
			const f4 = f[4 * n + idx];
			const f5 = f[5 * n + idx];
			const f6 = f[6 * n + idx];
			const f7 = f[7 * n + idx];
			const f8 = f[8 * n + idx];
			const sa = f1 + f2 + f3 + f4;
			const sd = f5 + f6 + f7 + f8;
			const rho = f0 + sa + sd;
			const jx = f1 - f3 + f5 - f6 - f7 + f8;
			const jy = f2 - f4 + f5 + f6 - f7 - f8;
			const u2 = jx * jx + jy * jy;
			if (u2 > u2Max || u2 !== u2) u2Max = u2 !== u2 ? Infinity : u2;
			const dr = Math.abs(rho - 1);
			if (dr !== dr) rhoDev = Infinity;
			else if (dr > rhoDev && rhoSkip[idx] === 0) rhoDev = dr;
			// モーメント
			const e = -4 * f0 - sa + 2 * sd;
			const eps = 4 * f0 - 2 * sa + sd;
			const qx = -2 * f1 + 2 * f3 + f5 - f6 - f7 + f8;
			const qy = -2 * f2 + 2 * f4 + f5 + f6 - f7 - f8;
			const pxx = f1 - f2 + f3 - f4;
			const pxy = f5 - f6 + f7 - f8;
			// 緩和（平衡: e = −2ρ + 3j²、ε = ρ − 3j²、q = −j、pxx = jx² − jy²、pxy = jx jy）
			const e2 = e - S_E * (e + 2 * rho - 3 * u2);
			const eps2 = eps - S_EPS * (eps - rho + 3 * u2);
			const qx2 = qx - S_Q * (qx + jx);
			const qy2 = qy - S_Q * (qy + jy);
			const pxx2 = pxx - sNu * (pxx - (jx * jx - jy * jy));
			const pxy2 = pxy - sNu * (pxy - jx * jy);
			// 分布に戻す（M の行は直交するので、逆は転置を行の大きさの 2 乗で割ったもの）
			const a = rho / 9;
			const b = e2 / 36;
			const c = eps2 / 36;
			const dx = jx / 6;
			const ex = qx2 / 12;
			const dy = jy / 6;
			const ey = qy2 / 12;
			const p = pxx2 / 4;
			const s = pxy2 / 4;
			const base1 = a - b - 2 * c;
			const base5 = a + 2 * b + c;
			const p0 = a - 4 * b + 4 * c;
			const p1 = base1 + dx - 2 * ex + p;
			const p2 = base1 + dy - 2 * ey - p;
			const p3 = base1 - dx + 2 * ex + p;
			const p4 = base1 - dy + 2 * ey - p;
			const p5 = base5 + dx + ex + dy + ey + s;
			const p6 = base5 - dx - ex + dy + ey - s;
			const p7 = base5 - dx - ex - dy - ey + s;
			const p8 = base5 + dx + ex - dy - ey - s;
			if (edge[idx] === 0) {
				g[idx] = p0;
				g[n + idx + o1] = p1;
				g[2 * n + idx + o2] = p2;
				g[3 * n + idx + o3] = p3;
				g[4 * n + idx + o4] = p4;
				g[5 * n + idx + o5] = p5;
				g[6 * n + idx + o6] = p6;
				g[7 * n + idx + o7] = p7;
				g[8 * n + idx + o8] = p8;
				if (keep[idx] === 0) continue;
			}
			f[idx] = p0;
			f[n + idx] = p1;
			f[2 * n + idx] = p2;
			f[3 * n + idx] = p3;
			f[4 * n + idx] = p4;
			f[5 * n + idx] = p5;
			f[6 * n + idx] = p6;
			f[7 * n + idx] = p7;
			f[8 * n + idx] = p8;
		}
		return { uMax: Math.sqrt(u2Max), rhoDev };
	}

	/** 壁・入口・出口の隣の格子を、衝突のあとの f から g へ流す。固体にかかる力を返す */
	function stream(): { fx: number; fy: number } {
		let fx = 0;
		let fy = 0;
		for (let k = 0; k < edges.length; k++) {
			const idx = edges[k];
			const x = idx % nx;
			const y = (idx - x) / nx;
			g[idx] = f[idx];
			for (let i = 1; i < 9; i++) {
				const fi = f[i * n + idx];
				const tx = x + DIR_X[i];
				let ty = y + DIR_Y[i];
				let dir = i;
				if (ty < 0 || ty >= ny) {
					if (mode === 'cavity' || noSlip) {
						// 上はふた（+x に U で動く。キャビティだけ）、下と流路の止まった壁
						const moving = mode === 'cavity' && ty >= ny ? 6 * WEIGHT[i] * DIR_X[i] * U : 0;
						g[OPP[i] * n + idx] = fi - moving;
						continue;
					}
					// 滑り壁: y の向きだけ反転して同じ行へ
					ty = y;
					dir = MIRROR_Y[i];
				}
				if (tx < 0 || tx >= nx) {
					// キャビティは止まった壁。流路の入口・出口は流したあとに決める
					if (mode === 'cavity') g[OPP[i] * n + idx] = fi;
					continue;
				}
				const t = ty * nx + tx;
				if (solid[t] === 1) {
					const o = OPP[dir];
					let back = fi;
					// 薄いところ（逆向きも壁に当たる格子。後縁の近く）は補間せず単純な bounce-back
					const qq = q != null && dir === i && !(q[o * n + idx] > 0) ? q[i * n + idx] : 0;
					if (qq > 0) {
						if (qq < 0.5) {
							// 後ろの格子が流体で領域の中のときだけ補間する（後縁の近くなどでは単純な bounce-back）
							const bx = x - DIR_X[i];
							const by = y - DIR_Y[i];
							if (bx >= 0 && bx < nx && by >= 0 && by < ny && solid[by * nx + bx] === 0) {
								back = 2 * qq * fi + (1 - 2 * qq) * f[i * n + by * nx + bx];
							}
						} else {
							back = fi / (2 * qq) + (2 * qq - 1) / (2 * qq) * f[o * n + idx];
						}
					}
					g[o * n + idx] = back;
					fx += DIR_X[dir] * (fi + back);
					fy += DIR_Y[dir] * (fi + back);
					continue;
				}
				g[dir * n + t] = fi;
			}
		}
		if (mode === 'channel') boundaries();
		return { fx, fy };
	}

	/** 入口（Zou–He、速さは inletU・縦は 0）と出口（Zou–He、ρ = 1・縦は 0） */
	function boundaries() {
		for (let y = 0; y < ny; y++) {
			const uIn = inletU[y];
			const i0 = y * nx;
			if (solid[i0] === 0) {
				const f2 = g[2 * n + i0];
				const f3 = g[3 * n + i0];
				const f4 = g[4 * n + i0];
				const f6 = g[6 * n + i0];
				const f7 = g[7 * n + i0];
				// ρ0 = 1 の非圧縮の形（運動量 j = u。密度は分かる分布から決まり、速さには掛けない）
				g[n + i0] = f3 + 2 / 3 * uIn;
				g[5 * n + i0] = f7 - 0.5 * (f2 - f4) + uIn / 6;
				g[8 * n + i0] = f6 + 0.5 * (f2 - f4) + uIn / 6;
			}
			const iL = y * nx + nx - 1;
			if (solid[iL] === 0) {
				const f0 = g[iL];
				const f1 = g[n + iL];
				const f2 = g[2 * n + iL];
				const f4 = g[4 * n + iL];
				const f5 = g[5 * n + iL];
				const f8 = g[8 * n + iL];
				const uOut = -1 + (f0 + f2 + f4 + 2 * (f1 + f5 + f8));
				g[3 * n + iL] = f1 - 2 / 3 * uOut;
				g[7 * n + iL] = f5 + 0.5 * (f2 - f4) - uOut / 6;
				g[6 * n + iL] = f8 - 0.5 * (f2 - f4) - uOut / 6;
			}
		}
	}

	return {
		get step() {
			return step;
		},
		advance(): LbmStep {
			const { uMax, rhoDev } = collide();
			const { fx, fy } = stream();
			const t = f;
			f = g;
			g = t;
			step++;
			return { uMax, rhoDev, fx, fy };
		},
		velocity(scale: number) {
			const ox = new Float32Array(n);
			const oy = new Float32Array(n);
			for (let idx = 0; idx < n; idx++) {
				if (solid[idx] === 1) continue;
				ox[idx] = (f[n + idx] - f[3 * n + idx] + f[5 * n + idx] - f[6 * n + idx] - f[7 * n + idx] + f[8 * n + idx]) * scale;
				oy[idx] = (f[2 * n + idx] - f[4 * n + idx] + f[5 * n + idx] + f[6 * n + idx] - f[7 * n + idx] - f[8 * n + idx]) * scale;
			}
			return { ux: ox, uy: oy };
		},
	};
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 固体の粒子法（SPH）と、バードストライクの題材（Mech-Misskey で追加。mech.9）。工房（/mech-sph）だけで使い、MFM にはしない。
// 固体は弾完全塑性（von Mises、平面ひずみ）。偏差応力は Jaumann の速さで進め、降伏面を越えたら半径の向きに戻す（Gray, Monaghan, Swift 2001 の形）。
// 引張りの不安定には Monaghan（2000）の人工応力（ε = 0.3、n = 4）を足す。衝撃には Monaghan の人工粘性。
// 鳥は液体（偏差応力なし、p = c²(ρ − ρ0)、引っ張り（負の圧力）は 0 で切る）。鳥と板のあいだは押す向きの圧力だけで、摩擦と引き合いは入れない。
// 近傍の探し方は流体の芯（sph-core）を使い回す。単位は SI（m・s・kg・Pa）。入力は mm・m/s・MPa で受けて直す

import { buildNeighbors, createSystem, kernelDW, kernelW } from '@/utility/sph-core.js';
import type { SphParams, SphSystem } from '@/utility/sph-core.js';

/** 材料の番号: 鳥（液体）・板（固体）・押さえ（板と同じ固体で、止めておく粒子） */
export const MAT_BIRD = 0;
export const MAT_PLATE = 1;
export const MAT_CLAMP = 2;

export type SolidMaterial = {
	/** 基準の密度 [kg/m³] */
	rho0: number;
	/** 体積の音速 √(K/ρ0) [m/s]（p = c²(ρ − ρ0)） */
	cK: number;
	/** せん断弾性係数 [Pa]（0 なら液体） */
	G: number;
	/** 降伏応力 [Pa]（von Mises。液体では使わない） */
	Y: number;
	/** 人工粘性の音速 [m/s]（固体は縦波の速さ） */
	cWave: number;
	/** 圧力の下限 [Pa]（液体は 0: 引っ張りに耐えず、ちぎれる。固体は −∞） */
	pMin: number;
};

/** 縦波の速さ √((K + 4G/3)/ρ0) */
export function waveSpeed(m: Pick<SolidMaterial, 'rho0' | 'cK' | 'G'>): number {
	return Math.sqrt(m.cK * m.cK + 4 * m.G / (3 * m.rho0));
}

/** ヤング率・ポアソン比・密度・降伏応力（すべて SI）から固体の材料を作る（平面ひずみの 3 次元の K と G） */
export function solidMaterial(E: number, nu: number, rho0: number, Y: number): SolidMaterial {
	const K = E / (3 * (1 - 2 * nu));
	const G = E / (2 * (1 + nu));
	const m = { rho0, cK: Math.sqrt(K / rho0), G, Y, cWave: 0, pMin: -Infinity };
	m.cWave = waveSpeed(m);
	return m;
}

export function liquidMaterial(rho0: number, c: number): SolidMaterial {
	return { rho0, cK: c, G: 0, Y: Infinity, cWave: c, pMin: 0 };
}

export type SolidParams = {
	dx: number;
	h: number;
	dt: number;
	materials: SolidMaterial[];
	/** 人工粘性の係数（Monaghan の α と β） */
	alpha: number;
	beta: number;
	/** 人工応力の係数 ε と指数 n（Monaghan 2000）。ε = 0 で使わない */
	artEps: number;
	artN: number;
	/** 粒子が出たら消す箱 [m] */
	bounds: { x0: number; x1: number; y0: number; y1: number };
};

export type SolidSystem = {
	params: SolidParams;
	n: number;
	/** 近傍の一覧の入れ物（流体の芯の形を借りる） */
	nb: SphSystem;
	mat: Uint8Array;
	mass: Float64Array;
	x: Float64Array;
	y: Float64Array;
	vx: Float64Array;
	vy: Float64Array;
	rho: Float64Array;
	p: Float64Array;
	/** 偏差応力 Sxx・Syy・Szz・Sxy [Pa]（平面ひずみなので zz も持つ） */
	sxx: Float64Array;
	syy: Float64Array;
	szz: Float64Array;
	sxy: Float64Array;
	/** 相当塑性ひずみ */
	ep: Float64Array;
	/** 消えた（箱の外に出た）粒子は 0 */
	active: Uint8Array;
	/** 1 刻みの中で使う入れ物 */
	drho: Float64Array;
	lxx: Float64Array;
	lxy: Float64Array;
	lyx: Float64Array;
	lyy: Float64Array;
	ax: Float64Array;
	ay: Float64Array;
	/** 人工応力 Rxx・Ryy・Rxy（ρ² で割った形） */
	rxx: Float64Array;
	ryy: Float64Array;
	rxy: Float64Array;
	/** 直前の刻みで、鳥から板（押さえを含む）が受けた力の y 成分 [N/m]（奥行き 1 m あたり） */
	contactFy: number;
	t: number;
	steps: number;
};

export type SolidParticles = { x: number[]; y: number[]; mat: number[]; vx?: number[]; vy?: number[] };

export function createSolidSystem(params: SolidParams, parts: SolidParticles): SolidSystem {
	const n = parts.x.length;
	// 近傍の探し方だけを流体の芯から借りる（全部を「流体」として並べ、壁は無し）
	const nbParams: SphParams = {
		dx: params.dx, h: params.h, rho0: 1, c0: 1, nu: 0, alpha: 0, gx: 0, gy: 0,
		periodicX: null, bounds: params.bounds, sinkY: null, dt: params.dt,
	};
	const nb = createSystem(nbParams, { x: parts.x, y: parts.y }, { x: [], y: [] });
	const f = () => new Float64Array(n);
	const sys: SolidSystem = {
		params, n, nb,
		mat: new Uint8Array(n),
		mass: f(), x: nb.x, y: nb.y, vx: f(), vy: f(), rho: f(), p: f(),
		sxx: f(), syy: f(), szz: f(), sxy: f(), ep: f(),
		active: nb.active,
		drho: f(), lxx: f(), lxy: f(), lyx: f(), lyy: f(), ax: f(), ay: f(),
		rxx: f(), ryy: f(), rxy: f(),
		contactFy: 0,
		t: 0, steps: 0,
	};
	for (let i = 0; i < n; i++) {
		const m = params.materials[parts.mat[i]];
		sys.mat[i] = parts.mat[i];
		sys.rho[i] = m.rho0;
		sys.mass[i] = m.rho0 * params.dx * params.dx;
		sys.vx[i] = parts.vx?.[i] ?? 0;
		sys.vy[i] = parts.vy?.[i] ?? 0;
	}
	return sys;
}

/** 偏差応力の von Mises の相当応力 √(3 J2) */
export function vonMises(sxx: number, syy: number, szz: number, sxy: number): number {
	return Math.sqrt(1.5 * (sxx * sxx + syy * syy + szz * szz + 2 * sxy * sxy));
}

/** 人工応力（Monaghan 2000）。主応力のうち引張り（正）のものだけ −ε σ/ρ² にして、もとの向きに戻す */
function artificialStress(sys: SolidSystem, i: number): void {
	const eps = sys.params.artEps;
	if (eps <= 0) {
		sys.rxx[i] = 0; sys.ryy[i] = 0; sys.rxy[i] = 0;
		return;
	}
	const p = sys.p[i];
	const txx = sys.sxx[i] - p;
	const tyy = sys.syy[i] - p;
	const txy = sys.sxy[i];
	const th = 0.5 * Math.atan2(2 * txy, txx - tyy);
	const c = Math.cos(th);
	const s = Math.sin(th);
	const s1 = c * c * txx + 2 * c * s * txy + s * s * tyy;
	const s2 = s * s * txx - 2 * c * s * txy + c * c * tyy;
	const r2 = sys.rho[i] * sys.rho[i];
	const r1 = s1 > 0 ? -eps * s1 / r2 : 0;
	const rr2 = s2 > 0 ? -eps * s2 / r2 : 0;
	sys.rxx[i] = c * c * r1 + s * s * rr2;
	sys.ryy[i] = s * s * r1 + c * c * rr2;
	sys.rxy[i] = c * s * (r1 - rr2);
}

export type SolidStep = 'ok' | 'diverged';

/**
 * 1 刻み進める。順番は流体の芯と同じ（密度と応力を今の速さで進め → 加速度 → 速さ → 位置）。
 * 押さえの粒子は動かさない（速さは 0 のまま）が、応力は進める（板を支える力になる）
 */
export function stepSolid(sys: SolidSystem): SolidStep {
	const { params, n } = sys;
	const { dt, h, materials } = params;
	const nb = sys.nb;
	buildNeighbors(nb);
	const eta2 = 0.01 * h * h;
	const wRef = kernelW(params.dx, h);

	// 密度の変化と速さの勾配
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const mi = sys.mat[i];
		const solidI = mi !== MAT_BIRD;
		let dr = 0; let lxx = 0; let lxy = 0; let lyx = 0; let lyy = 0;
		for (let k = nb.nbStart[i]; k < nb.nbStart[i + 1]; k++) {
			const j = nb.nbJ[k];
			const r = nb.nbR[k];
			if (r <= 0) continue;
			const dw = kernelDW(r, h) / r;
			const gx = dw * nb.nbDx[k];
			const gy = dw * nb.nbDy[k];
			const vol = sys.mass[j] / sys.rho[j];
			const dvx = sys.vx[i] - sys.vx[j];
			const dvy = sys.vy[i] - sys.vy[j];
			dr += vol * (dvx * gx + dvy * gy);
			// 速さの勾配は同じ材料（板と押さえは同じ固体）の中だけで数える（鳥とのあいだは滑る）
			if (solidI && sys.mat[j] !== MAT_BIRD) {
				lxx -= vol * dvx * gx;
				lxy -= vol * dvx * gy;
				lyx -= vol * dvy * gx;
				lyy -= vol * dvy * gy;
			}
		}
		sys.drho[i] = sys.rho[i] * dr;
		sys.lxx[i] = lxx; sys.lxy[i] = lxy; sys.lyx[i] = lyx; sys.lyy[i] = lyy;
	}

	// 密度・圧力・偏差応力を進める
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const m = materials[sys.mat[i]];
		const rho = sys.rho[i] + dt * sys.drho[i];
		if (!(rho > 0) || !Number.isFinite(rho)) return 'diverged';
		sys.rho[i] = rho;
		sys.p[i] = Math.max(m.pMin, m.cK * m.cK * (rho - m.rho0));
		if (m.G > 0) {
			const exx = sys.lxx[i];
			const eyy = sys.lyy[i];
			const exy = 0.5 * (sys.lxy[i] + sys.lyx[i]);
			const w = 0.5 * (sys.lxy[i] - sys.lyx[i]);
			const tr3 = (exx + eyy) / 3;
			const sxx = sys.sxx[i]; const syy = sys.syy[i]; const sxy = sys.sxy[i];
			let nxx = sxx + dt * (2 * m.G * (exx - tr3) + 2 * w * sxy);
			let nyy = syy + dt * (2 * m.G * (eyy - tr3) - 2 * w * sxy);
			let nzz = sys.szz[i] + dt * (2 * m.G * (-tr3));
			let nxy = sxy + dt * (2 * m.G * exy + w * (syy - sxx));
			const eq = vonMises(nxx, nyy, nzz, nxy);
			if (eq > m.Y) {
				const f = m.Y / eq;
				sys.ep[i] += (eq - m.Y) / (3 * m.G);
				nxx *= f; nyy *= f; nzz *= f; nxy *= f;
			}
			sys.sxx[i] = nxx; sys.syy[i] = nyy; sys.szz[i] = nzz; sys.sxy[i] = nxy;
		}
		artificialStress(sys, i);
	}

	// 加速度
	let contact = 0;
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		const mi = sys.mat[i];
		const birdI = mi === MAT_BIRD;
		const ri2 = sys.rho[i] * sys.rho[i];
		const ci = materials[mi].cWave;
		// 応力 σ = −p + S を ρ² で割ったもの
		const axx = (sys.sxx[i] - sys.p[i]) / ri2;
		const ayy = (sys.syy[i] - sys.p[i]) / ri2;
		const axy = sys.sxy[i] / ri2;
		const pc = Math.max(0, sys.p[i]) / ri2;
		let ax = 0; let ay = 0; let cy = 0;
		for (let k = nb.nbStart[i]; k < nb.nbStart[i + 1]; k++) {
			const j = nb.nbJ[k];
			const r = nb.nbR[k];
			if (r <= 0) continue;
			const rx = nb.nbDx[k];
			const ry = nb.nbDy[k];
			const dw = kernelDW(r, h) / r;
			const gx = dw * rx;
			const gy = dw * ry;
			const mj = sys.mass[j];
			const rj2 = sys.rho[j] * sys.rho[j];
			const birdJ = sys.mat[j] === MAT_BIRD;
			const same = birdI === birdJ;
			// 人工粘性（近づく組だけ）
			const dvx = sys.vx[i] - sys.vx[j];
			const dvy = sys.vy[i] - sys.vy[j];
			const vr = dvx * rx + dvy * ry;
			let pi = 0;
			if (vr < 0) {
				const mu = h * vr / (r * r + eta2);
				const cbar = 0.5 * (ci + materials[sys.mat[j]].cWave);
				pi = (-params.alpha * cbar * mu + params.beta * mu * mu) / (0.5 * (sys.rho[i] + sys.rho[j]));
			}
			let fx: number; let fy: number;
			if (same) {
				let txx = axx + (sys.sxx[j] - sys.p[j]) / rj2 - pi;
				let tyy = ayy + (sys.syy[j] - sys.p[j]) / rj2 - pi;
				let txy = axy + sys.sxy[j] / rj2;
				if (params.artEps > 0) {
					const fn = Math.pow(kernelW(r, h) / wRef, params.artN);
					txx += (sys.rxx[i] + sys.rxx[j]) * fn;
					tyy += (sys.ryy[i] + sys.ryy[j]) * fn;
					txy += (sys.rxy[i] + sys.rxy[j]) * fn;
				}
				fx = mj * (txx * gx + txy * gy);
				fy = mj * (txy * gx + tyy * gy);
			} else {
				// 鳥と板のあいだは押す向きの圧力と人工粘性だけ（滑る・くっつかない）
				const q = -(pc + Math.max(0, sys.p[j]) / rj2 + pi);
				fx = mj * q * gx;
				fy = mj * q * gy;
				if (!birdI) cy += fy;
			}
			ax += fx;
			ay += fy;
		}
		sys.ax[i] = ax;
		sys.ay[i] = ay;
		contact += sys.mass[i] * cy;
	}
	sys.contactFy = contact;

	// 速さと位置
	const { x0, x1, y0, y1 } = params.bounds;
	let vmax = 0;
	for (const m of materials) vmax = Math.max(vmax, m.cWave);
	const vmax2 = vmax * vmax;
	for (let i = 0; i < n; i++) {
		if (sys.active[i] === 0) continue;
		if (sys.mat[i] === MAT_CLAMP) continue;
		const vx = sys.vx[i] + dt * sys.ax[i];
		const vy = sys.vy[i] + dt * sys.ay[i];
		const x = sys.x[i] + dt * vx;
		const y = sys.y[i] + dt * vy;
		if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(x) || !Number.isFinite(y)) return 'diverged';
		if (vx * vx + vy * vy > vmax2) return 'diverged';
		sys.vx[i] = vx; sys.vy[i] = vy; sys.x[i] = x; sys.y[i] = y;
		if (x < x0 || x > x1 || y < y0 || y > y1) {
			// 飛び散って箱の外に出た粒子は消す（板が外に出たら計算が壊れたしるし）
			if (sys.mat[i] !== MAT_BIRD) return 'diverged';
			sys.active[i] = 0;
		}
	}
	sys.t += dt;
	sys.steps++;
	return 'ok';
}

/** 全運動量（試験用） [kg·m/s per m] */
export function totalMomentum(sys: SolidSystem): [number, number] {
	let px = 0; let py = 0;
	for (let i = 0; i < sys.n; i++) {
		if (sys.active[i] === 0) continue;
		px += sys.mass[i] * sys.vx[i];
		py += sys.mass[i] * sys.vy[i];
	}
	return [px, py];
}

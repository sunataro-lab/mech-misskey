/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.6 の流体力学の MFM（Mech-Misskey で追加）。
// $[flow …] ポテンシャル流れの重ね合わせ、$[pipe …] 管路の摩擦損失（コールブルックの式）、$[pump …] ポンプと管路の作動点

import { readNumbers, readTuples, splitArgs } from '@/utility/mech-args.js';

export const G = 9.80665;

// ---- $[flow] ----

export type FlowElement =
	| { kind: 'source'; x: number; y: number; m: number }
	| { kind: 'vortex'; x: number; y: number; gamma: number }
	| { kind: 'doublet'; x: number; y: number; kappa: number };

export type PotentialFlow = {
	/** 一様流の速さと向き [rad] */
	U: number;
	alpha: number;
	elements: FlowElement[];
	/** 描く範囲（中心 0、横 ±w、縦 ±w·2/3） */
	w: number;
	preset: 'cylinder' | 'rankine' | 'halfbody' | null;
	/** 円柱の半径（cylinder のとき） */
	R: number | null;
};

export const FLOW_MAX_ELEMENTS = 8;
const MAX_POS = 1e3;
const MAX_STRENGTH = 1e4;

/**
 * `cylinder U=1 R=1 G=0`、`rankine U=1 m=2 a=1`、`halfbody U=1 m=2`、
 * または `U=1 alpha=0 source=x,y,m;… sink=x,y,m vortex=x,y,Γ doublet=x,y,κ`
 */
export function parseFlow(src: string): PotentialFlow | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 1) return null;
	const preset = a.rest[0]?.toLowerCase() ?? null;
	if (preset != null && preset !== 'cylinder' && preset !== 'rankine' && preset !== 'halfbody') return null;
	const lists = ['source', 'sink', 'vortex', 'doublet'];
	const v = readNumbers(a.kv, {
		U: { def: 1, min: -MAX_STRENGTH, max: MAX_STRENGTH },
		alpha: { def: 0, min: -360, max: 360 },
		R: { def: 1, min: 0, max: MAX_POS, open: true },
		G: { def: 0, min: -MAX_STRENGTH, max: MAX_STRENGTH },
		m: { def: 2, min: 0, max: MAX_STRENGTH, open: true },
		a: { def: 1, min: 0, max: MAX_POS, open: true },
		w: { def: 0, min: 0, max: MAX_POS },
	}, preset == null ? lists : []);
	if (v == null) return null;
	const elements: FlowElement[] = [];
	let R: number | null = null;
	if (preset === 'cylinder') {
		// 二重わき出しの向きは x 軸だけなので、円柱は流れを x の向きに限る
		if (v.alpha !== 0) return null;
		R = v.R;
		elements.push({ kind: 'doublet', x: 0, y: 0, kappa: 2 * Math.PI * v.U * v.R * v.R });
		if (v.G !== 0) elements.push({ kind: 'vortex', x: 0, y: 0, gamma: v.G });
	} else if (preset === 'rankine') {
		elements.push({ kind: 'source', x: -v.a, y: 0, m: v.m }, { kind: 'source', x: v.a, y: 0, m: -v.m });
	} else if (preset === 'halfbody') {
		elements.push({ kind: 'source', x: 0, y: 0, m: v.m });
	} else {
		for (const key of lists) {
			const raw = a.kv.get(key);
			if (raw == null) continue;
			const t = readTuples(raw, 3, FLOW_MAX_ELEMENTS);
			if (t == null) return null;
			for (const [x, y, s] of t) {
				if (Math.abs(x) > MAX_POS || Math.abs(y) > MAX_POS || Math.abs(s) > MAX_STRENGTH) return null;
				if (key === 'source' || key === 'sink') elements.push({ kind: 'source', x, y, m: key === 'sink' ? -Math.abs(s) : s });
				else if (key === 'vortex') elements.push({ kind: 'vortex', x, y, gamma: s });
				else elements.push({ kind: 'doublet', x, y, kappa: s });
			}
		}
		if (elements.length > FLOW_MAX_ELEMENTS) return null;
		if (elements.length === 0 && v.U === 0) return null;
	}
	// 描く範囲: 書いてあればそれ、無ければ要素の広がりから
	let w = v.w;
	if (w === 0) {
		let span = preset === 'cylinder' ? v.R : preset === 'rankine' ? v.a : preset === 'halfbody' ? v.m / Math.max(Math.abs(v.U), 1e-9) / Math.PI : 0;
		for (const e of elements) span = Math.max(span, Math.abs(e.x), Math.abs(e.y));
		w = 3 * (span > 0 ? span : 1);
		if (preset === 'halfbody') w = Math.min(w, 3 * Math.max(v.m, 1));
	}
	return { U: v.U, alpha: v.alpha * Math.PI / 180, elements, w, preset, R };
}

/** 複素速度 dw/dz（u − iv）と、その微分。特異点の上なら null */
export function complexVelocity(f: PotentialFlow, x: number, y: number): { u: number; v: number; d: [number, number] } | null {
	let re = f.U * Math.cos(f.alpha);
	let im = -f.U * Math.sin(f.alpha);
	let dre = 0;
	let dim = 0;
	for (const e of f.elements) {
		const zx = x - e.x;
		const zy = y - e.y;
		const r2 = zx * zx + zy * zy;
		if (r2 < 1e-18) return null;
		// 1/z、1/z²、1/z³
		const ix = zx / r2; const iy = -zy / r2;
		const i2x = ix * ix - iy * iy; const i2y = 2 * ix * iy;
		const i3x = i2x * ix - i2y * iy; const i3y = i2x * iy + i2y * ix;
		if (e.kind === 'source') {
			const c = e.m / (2 * Math.PI);
			re += c * ix; im += c * iy; dre -= c * i2x; dim -= c * i2y;
		} else if (e.kind === 'vortex') {
			// −iΓ/(2π z)
			const c = e.gamma / (2 * Math.PI);
			re += c * iy; im -= c * ix; dre -= c * i2y; dim += c * i2x;
		} else {
			// −κ/(2π z²)
			const c = e.kappa / (2 * Math.PI);
			re -= c * i2x; im -= c * i2y; dre += 2 * c * i3x; dim += 2 * c * i3y;
		}
	}
	return { u: re, v: -im, d: [dre, dim] };
}

/**
 * 循環のある円柱の揚力（単位長さ・密度あたり）L′/ρ = −U·Γ。
 * ここの渦は反時計回りの Γ を正にしている（複素速度 −iΓ/(2πz)）。クッタ・ジューコフスキーの定理 L′ = ρV∞Γ は
 * 時計回りの循環を正にした形なので、符号が逆になる。正の値は流れの軸（x 軸から α）を反時計回りに 90° 回した向き
 */
export function cylinderLift(U: number, gamma: number): number {
	return -U * gamma;
}

/** 円柱の中（cylinder の物体の内側）か。中の流れは描かない */
function insideBody(f: PotentialFlow, x: number, y: number): boolean {
	return f.preset === 'cylinder' && f.R != null && Math.hypot(x, y) < f.R * 0.999;
}

/** 流線を、点 p から向き dir（1 で流れの向き、−1 で逆）にたどる */
export function traceStreamline(f: PotentialFlow, start: [number, number], dir: 1 | -1, maxSteps = 600): [number, number][] {
	const ds = f.w / 120;
	const h = f.w * 2 / 3;
	const pts: [number, number][] = [start];
	let p = start;
	const vel = (q: [number, number]): [number, number] | null => {
		if (insideBody(f, q[0], q[1])) return null;
		const c = complexVelocity(f, q[0], q[1]);
		if (c == null) return null;
		const n = Math.hypot(c.u, c.v);
		if (!(n > 1e-9) || !Number.isFinite(n)) return null;
		return [dir * c.u / n, dir * c.v / n];
	};
	for (let i = 0; i < maxSteps; i++) {
		const v1 = vel(p);
		if (v1 == null) break;
		const v2 = vel([p[0] + v1[0] * ds / 2, p[1] + v1[1] * ds / 2]);
		if (v2 == null) break;
		p = [p[0] + v2[0] * ds, p[1] + v2[1] * ds];
		pts.push(p);
		if (Math.abs(p[0]) > f.w * 1.05 || Math.abs(p[1]) > h * 1.05) break;
		// 特異点に吸い込まれたら止める
		if (f.elements.some(e => Math.hypot(p[0] - e.x, p[1] - e.y) < ds)) break;
		// 一周して戻ったら止める（渦のまわり）
		if (i > 20 && Math.hypot(p[0] - start[0], p[1] - start[1]) < ds * 0.8) {
			pts.push(start);
			break;
		}
	}
	return pts;
}

/** 描く流線の束 */
export function streamlines(f: PotentialFlow): [number, number][][] {
	const out: [number, number][][] = [];
	const h = f.w * 2 / 3;
	if (f.U !== 0) {
		// 一様流の上流の辺から（向きに垂直な線の上に並べる）
		const ux = Math.cos(f.alpha) * Math.sign(f.U);
		const uy = Math.sin(f.alpha) * Math.sign(f.U);
		const count = 17;
		for (let i = 0; i < count; i++) {
			const t = (i / (count - 1) - 0.5) * 2 * Math.hypot(f.w, h);
			const px = -ux * f.w * 1.2 - uy * t;
			const py = -uy * f.w * 1.2 + ux * t;
			// 範囲の中に入れる
			const sx = Math.max(-f.w, Math.min(f.w, px));
			const sy = Math.max(-h, Math.min(h, py));
			if (Math.abs(px) > f.w * 1.3 || Math.abs(py) > h * 1.3) continue;
			out.push(traceStreamline(f, [sx, sy], 1));
		}
	}
	for (const e of f.elements) {
		const r = f.w / 40;
		if (e.kind === 'source') {
			for (let k = 0; k < 12; k++) {
				const th = (k + 0.5) / 12 * 2 * Math.PI;
				out.push(traceStreamline(f, [e.x + r * Math.cos(th), e.y + r * Math.sin(th)], e.m > 0 ? 1 : -1));
			}
		} else if (e.kind === 'vortex' && f.preset !== 'cylinder') {
			for (let k = 1; k <= 4; k++) out.push(traceStreamline(f, [e.x + r * 3 * k, e.y], 1, 2000));
		}
	}
	// 円柱のまわりの循環の流れ（閉じた流線）
	if (f.preset === 'cylinder' && f.R != null && f.elements.some(e => e.kind === 'vortex')) {
		for (let k = 1; k <= 3; k++) out.push(traceStreamline(f, [0, -f.R * (1 + 0.15 * k)], 1, 2000));
	}
	return thinStreamlines(out.filter(s => s.length > 2), f.w / 60, STREAMLINE_MAX_POINTS);
}

/** 流線の束の点の数の上限（SVG の path が 1 つの図で数 MB にならないように） */
export const STREAMLINE_MAX_POINTS = 6000;

/**
 * 流線の点を間引く。前に残した点から minGap より近い点を捨て（端は残す）、
 * それでも合わせて maxPoints を超えるときは、同じ割合で飛ばして収める
 */
export function thinStreamlines(lines: [number, number][][], minGap: number, maxPoints: number): [number, number][][] {
	const thinned = lines.map(l => {
		const kept: [number, number][] = [l[0]];
		for (let i = 1; i < l.length - 1; i++) {
			const q = kept[kept.length - 1];
			if (Math.hypot(l[i][0] - q[0], l[i][1] - q[1]) >= minGap) kept.push(l[i]);
		}
		if (l.length > 1) kept.push(l[l.length - 1]);
		return kept;
	});
	const total = thinned.reduce((n, l) => n + l.length, 0);
	if (total <= maxPoints) return thinned;
	const every = Math.ceil(total / maxPoints);
	return thinned.map(l => l.filter((_, i) => i % every === 0 || i === l.length - 1));
}

/** よどみ点（速さが 0 のところ）。ニュートン法で探し、範囲の中のものだけ */
export function stagnationPoints(f: PotentialFlow): [number, number][] {
	const found: [number, number][] = [];
	const h = f.w * 2 / 3;
	for (let i = 0; i <= 12; i++) {
		for (let j = 0; j <= 8; j++) {
			let x = -f.w + 2 * f.w * i / 12;
			let y = -h + 2 * h * j / 8;
			let ok = false;
			for (let it = 0; it < 40; it++) {
				const c = complexVelocity(f, x, y);
				if (c == null) break;
				// f = u − iv、f' = d。z ← z − f/f'
				const fr = c.u; const fi = -c.v;
				const [dr, di] = c.d;
				const den = dr * dr + di * di;
				if (!(den > 1e-30)) break;
				const qx = (fr * dr + fi * di) / den;
				const qy = (fi * dr - fr * di) / den;
				x -= qx; y -= qy;
				if (!Number.isFinite(x) || !Number.isFinite(y)) break;
				if (Math.hypot(qx, qy) < 1e-10 * f.w) { ok = true; break; }
			}
			if (!ok || Math.abs(x) > f.w || Math.abs(y) > h || insideBody(f, x, y)) continue;
			const c = complexVelocity(f, x, y);
			if (c == null || Math.hypot(c.u, c.v) > 1e-6 * Math.max(Math.abs(f.U), 1)) continue;
			if (found.every(([fx, fy]) => Math.hypot(fx - x, fy - y) > f.w * 1e-3)) found.push([x, y]);
		}
	}
	return found.slice(0, 8);
}

// ---- $[pipe] ----

export type Pipe = {
	/** 内径 D [mm]、長さ L [m]、粗さ e [mm] */
	D: number;
	L: number;
	e: number;
	/** 平均流速 [m/s] */
	V: number;
	/** 動粘度 [m²/s]、密度 [kg/m³]（既定は 20 °C の水） */
	nu: number;
	rho: number;
	/** 局所損失の係数の合計 */
	zeta: number;
};

/** 20 °C の水の動粘度 [m²/s]（目安） */
export const WATER_NU = 1.004e-6;

/** `D=50 L=10 V=2 e=0.045`（V の代わりに Q=[m³/s]） */
export function parsePipe(src: string): Pipe | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	if (a.kv.has('V') && a.kv.has('Q')) return null;
	const v = readNumbers(a.kv, {
		D: { def: 50, min: 0, max: 1e4, open: true },
		L: { def: 10, min: 0, max: 1e6, open: true },
		e: { def: 0.045, min: 0, max: 1e3 },
		V: { def: 2, min: 0, max: 1e3, open: true },
		Q: { def: 0, min: 0, max: 1e4 },
		nu: { def: WATER_NU, min: 0, max: 1, open: true },
		rho: { def: 998, min: 0, max: 1e5, open: true },
		zeta: { def: 0, min: 0, max: 1e4 },
	});
	if (v == null) return null;
	if (v.e >= v.D) return null;
	const area = Math.PI * (v.D / 1000) ** 2 / 4;
	const V = a.kv.has('Q') ? v.Q / area : v.V;
	if (!(V > 0) || V > 1e3) return null;
	return { D: v.D, L: v.L, e: v.e, V, nu: v.nu, rho: v.rho, zeta: v.zeta };
}

/** 管摩擦係数。層流（Re < 2300）は 64/Re、それより上はコールブルックの式（くり返して解く） */
export function frictionFactor(re: number, relRough: number): number {
	if (re < 2300) return 64 / re;
	// スワミー・ジェインの式から始める
	let f = 0.25 / Math.log10(relRough / 3.7 + 5.74 / re ** 0.9) ** 2;
	for (let i = 0; i < 50; i++) {
		const next = (-2 * Math.log10(relRough / 3.7 + 2.51 / (re * Math.sqrt(f)))) ** -2;
		if (Math.abs(next - f) < 1e-12) { f = next; break; }
		f = next;
	}
	return f;
}

export function solvePipe(p: Pipe): { re: number; f: number; regime: 'laminar' | 'transition' | 'turbulent'; dp: number; hf: number; Q: number } {
	const D = p.D / 1000;
	const re = p.V * D / p.nu;
	const f = frictionFactor(re, p.e / p.D);
	const dyn = p.rho * p.V * p.V / 2;
	const dp = (f * p.L / D + p.zeta) * dyn;
	return { re, f, regime: re < 2300 ? 'laminar' : re < 4000 ? 'transition' : 'turbulent', dp, hf: dp / (p.rho * G), Q: p.V * Math.PI * D * D / 4 };
}

/**
 * コールブックの式とムーディ線図の範囲（Re は 4000〜1e8、e/D は 0.05 まで）の外か。
 * 層流では粗さによらず 64/Re なので、e/D は乱流の式を使うときだけ見る。遷移域（Re < 4000）は別に断る
 */
export function pipeOutOfRange(re: number, relRough: number): boolean {
	return re > PIPE_RE_MAX || (re >= 2300 && relRough > PIPE_REL_ROUGH_MAX);
}
export const PIPE_RE_MAX = 1e8;
export const PIPE_REL_ROUGH_MAX = 0.05;

// ---- $[pump] ----

export type Pump = {
	/** 締切揚程 [m]、揚程が 0 になる流量 [m³/s] */
	H0: number;
	Q0: number;
	/** 実揚程 [m] */
	Hs: number;
	/** 管路の抵抗の係数 [s²/m⁵]（null なら管路の寸法から） */
	K: number | null;
	pipe: Pipe | null;
};

/** `H0=30 Q0=0.02 Hs=5 K=20000`、または K の代わりに管路 `D=100 L=200 e=0.045 zeta=5` */
export function parsePump(src: string): Pump | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	const pipeKeys = ['D', 'L', 'e', 'zeta', 'nu', 'rho'];
	const usePipe = pipeKeys.some(k => a.kv.has(k));
	if (usePipe && a.kv.has('K')) return null;
	const v = readNumbers(a.kv, {
		H0: { def: 30, min: 0, max: 1e4, open: true },
		Q0: { def: 0.02, min: 0, max: 1e3, open: true },
		Hs: { def: 5, min: -1e4, max: 1e4 },
		K: { def: 20000, min: 0, max: 1e12 },
	}, pipeKeys);
	if (v == null) return null;
	let pipe: Pipe | null = null;
	if (usePipe) {
		const rest = new Map([...a.kv].filter(([k]) => pipeKeys.includes(k)));
		const pv = readNumbers(rest, {
			D: { def: 100, min: 0, max: 1e4, open: true },
			L: { def: 100, min: 0, max: 1e6, open: true },
			e: { def: 0.045, min: 0, max: 1e3 },
			zeta: { def: 0, min: 0, max: 1e4 },
			nu: { def: WATER_NU, min: 0, max: 1, open: true },
			rho: { def: 998, min: 0, max: 1e5, open: true },
		});
		if (pv == null || pv.e >= pv.D) return null;
		pipe = { ...pv, V: 1 };
	}
	return { H0: v.H0, Q0: v.Q0, Hs: v.Hs, K: usePipe ? null : v.K, pipe };
}

/** 回転数の比 s のポンプの揚程（相似則: 締切揚程は s² 倍、流量は s 倍） */
export function pumpHead(p: Pump, q: number, s = 1): number {
	return s * s * p.H0 - p.H0 * (q / p.Q0) ** 2;
}

export function systemHead(p: Pump, q: number): number {
	if (p.pipe == null) return p.Hs + (p.K ?? 0) * q * q;
	if (q <= 0) return p.Hs;
	const D = p.pipe.D / 1000;
	const V = q / (Math.PI * D * D / 4);
	const r = solvePipe({ ...p.pipe, V });
	return p.Hs + r.hf;
}

/**
 * 作動点を出せない理由。shutoff = 締切揚程が実揚程に届かず流れない、
 * beyond = 実揚程が負で、ポンプの揚程が 0 になる流量（s·Q0）でもまだ抵抗曲線のほうが低い。出せるなら null
 */
export function noOperatingPoint(p: Pump, s = 1): 'shutoff' | 'beyond' | null {
	if (s * s * p.H0 - p.Hs <= 0) return 'shutoff';
	// Hs = 0 で管路の抵抗も 0 のとき、交点は s·Q0 ちょうど。丸めの誤差で beyond にしない
	return -systemHead(p, s * p.Q0) > 1e-12 * p.H0 ? 'beyond' : null;
}

/** 作動点（揚程の曲線と抵抗曲線の交点）。出せなければ null（理由は noOperatingPoint） */
export function operatingPoint(p: Pump, s = 1): { Q: number; H: number; power: number } | null {
	if (noOperatingPoint(p, s) != null) return null;
	const diff = (q: number) => pumpHead(p, q, s) - systemHead(p, q);
	let lo = 0;
	let hi = s * p.Q0;
	for (let i = 0; i < 80; i++) {
		const mid = (lo + hi) / 2;
		if (diff(mid) > 0) lo = mid; else hi = mid;
	}
	const Q = (lo + hi) / 2;
	const H = pumpHead(p, Q, s);
	const rho = p.pipe?.rho ?? 998;
	return { Q, H, power: rho * G * Q * H };
}

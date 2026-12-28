/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の当たり判定（Mech-Misskey で追加）。円と凸多角形。多角形どうしは分離軸とクリッピングで、接触点は 2 つまで。
// 教科書の標準の方法。原典とは突き合わせていない。使ってよい計算は dyn-solver.ts と同じ（+ − × ÷ と平方根だけ）

/** n は頂点の数（円は 0）。local・normal は物体の中の頂点と辺の外向きの法線、p・q はそれを世界の座標にしたもの（円の p は中心） */
export type Collider = { n: number; r: number; local: Float64Array; normal: Float64Array; p: Float64Array; q: Float64Array; x0: number; y0: number; x1: number; y1: number };

/** 接触。法線は 1 つ目から 2 つ目への向き。sep はすき間（負ならめり込み）。id と slot は、前のステップの同じ接触点を見つけるため */
export type Manifold = { n: number; nx: number; ny: number; id: number; slot: [number, number]; x: [number, number]; y: [number, number]; sep: [number, number] };

export function newManifold(): Manifold {
	return { n: 0, nx: 0, ny: 0, id: 0, slot: [0, 0], x: [0, 0], y: [0, 0], sep: [0, 0] };
}

/** すき間が margin 以下の接触を out に書く。無ければ out.n = 0 */
export function collide(a: Collider, b: Collider, margin: number, out: Manifold): void {
	out.n = 0;
	if (a.n === 0 && b.n === 0) circles(a, b, margin, out);
	else if (a.n === 0) polyCircle(b, a, margin, out, -1);
	else if (b.n === 0) polyCircle(a, b, margin, out, 1);
	else polygons(a, b, margin, out);
}

function single(out: Manifold, nx: number, ny: number, x: number, y: number, sep: number): void {
	out.n = 1;
	out.nx = nx;
	out.ny = ny;
	out.id = 0;
	out.slot[0] = 0;
	out.x[0] = x;
	out.y[0] = y;
	out.sep[0] = sep;
}

function circles(a: Collider, b: Collider, margin: number, out: Manifold): void {
	const dx = b.p[0] - a.p[0];
	const dy = b.p[1] - a.p[1];
	const q = dx * dx + dy * dy;
	const reach = a.r + b.r + margin;
	if (q > reach * reach) return;
	const d = Math.sqrt(q);
	const nx = d > 0 ? dx / d : 0;
	const ny = d > 0 ? dy / d : 1;
	const sep = d - a.r - b.r;
	const k = a.r + sep / 2;
	single(out, nx, ny, a.p[0] + nx * k, a.p[1] + ny * k, sep);
}

/** 多角形 a と円 b。sign は法線の向き（−1 なら円が 1 つ目） */
function polyCircle(a: Collider, b: Collider, margin: number, out: Manifold, sign: number): void {
	const cx = b.p[0];
	const cy = b.p[1];
	let best = -Infinity;
	let f = 0;
	for (let i = 0; i < 2 * a.n; i += 2) {
		const s = a.q[i] * (cx - a.p[i]) + a.q[i + 1] * (cy - a.p[i + 1]);
		if (s > best) {
			best = s;
			f = i;
		}
	}
	if (best > b.r + margin) return;
	let nx = a.q[f];
	let ny = a.q[f + 1];
	let d = best;
	if (best > 0) {
		// 中心が多角形の外。いちばん近い点が頂点なら、法線は頂点から中心への向き
		const g = f + 2 === 2 * a.n ? 0 : f + 2;
		const ex = a.p[g] - a.p[f];
		const ey = a.p[g + 1] - a.p[f + 1];
		const t = ex * (cx - a.p[f]) + ey * (cy - a.p[f + 1]);
		const v = t <= 0 ? f : t >= ex * ex + ey * ey ? g : -1;
		if (v >= 0) {
			const dx = cx - a.p[v];
			const dy = cy - a.p[v + 1];
			d = Math.sqrt(dx * dx + dy * dy);
			if (d > b.r + margin) return;
			nx = dx / d;
			ny = dy / d;
		}
	}
	const sep = d - b.r;
	const k = b.r + sep / 2;
	single(out, sign * nx, sign * ny, cx - nx * k, cy - ny * k, sep);
}

/** separation が見つけた辺の番号 */
let face = 0;

/** a のどれかの辺を境にしたときの、b とのすき間の最大。辺の番号は face に入れる */
function separation(a: Collider, b: Collider, margin: number): number {
	let best = -Infinity;
	for (let i = 0; i < 2 * a.n; i += 2) {
		const nx = a.q[i];
		const ny = a.q[i + 1];
		const base = nx * a.p[i] + ny * a.p[i + 1];
		let low = Infinity;
		for (let j = 0; j < 2 * b.n; j += 2) {
			const s = nx * b.p[j] + ny * b.p[j + 1] - base;
			if (s < low) low = s;
		}
		if (low > best) {
			best = low;
			face = i;
			if (best > margin) return best;
		}
	}
	return best;
}

function polygons(a: Collider, b: Collider, margin: number, out: Manifold): void {
	const sa = separation(a, b, margin);
	if (sa > margin) return;
	const fa = face;
	const sb = separation(b, a, margin);
	if (sb > margin) return;
	// どちらの辺を基準にするかが、丸めの差で毎ステップ入れ替わらないように、差が小さければ a にする
	const flip = sb > sa + 1e-4;
	const ref = flip ? b : a;
	const inc = flip ? a : b;
	const f = flip ? face : fa;
	const nx = ref.q[f];
	const ny = ref.q[f + 1];

	// 向かい合う辺
	let g = 0;
	let least = Infinity;
	for (let i = 0; i < 2 * inc.n; i += 2) {
		const d = nx * inc.q[i] + ny * inc.q[i + 1];
		if (d < least) {
			least = d;
			g = i;
		}
	}
	const g2 = g + 2 === 2 * inc.n ? 0 : g + 2;
	const f2 = f + 2 === 2 * ref.n ? 0 : f + 2;

	// 基準の辺の幅に切りそろえる（u は辺に沿った座標。反時計回りなので、向かい合う辺は逆向きに走る）
	const tx = -ny;
	const ty = nx;
	const u0 = tx * ref.p[f] + ty * ref.p[f + 1];
	const u1 = tx * ref.p[f2] + ty * ref.p[f2 + 1];
	const x0 = inc.p[g];
	const y0 = inc.p[g + 1];
	const x1 = inc.p[g2];
	const y1 = inc.p[g2 + 1];
	const a0 = tx * x0 + ty * y0;
	const a1 = tx * x1 + ty * y1;
	const du = a1 - a0;
	let t0 = 0;
	let t1 = 1;
	if (Math.abs(du) > 1e-12) {
		const p = (u0 - a0) / du;
		const q = (u1 - a0) / du;
		t0 = Math.max(0, Math.min(p, q));
		t1 = Math.min(1, Math.max(p, q));
	} else if (a0 < u0 || a0 > u1) {
		return;
	}
	if (t0 > t1) return;

	const base = nx * ref.p[f] + ny * ref.p[f + 1];
	const sign = flip ? -1 : 1;
	for (let i = 0; i < 2; i++) {
		const t = i === 0 ? t0 : t1;
		if (i === 1 && t1 - t0 < 1e-9) break;
		const x = x0 + t * (x1 - x0);
		const y = y0 + t * (y1 - y0);
		const sep = nx * x + ny * y - base;
		if (sep > margin) continue;
		const n = out.n++;
		out.slot[n] = i;
		out.sep[n] = sep;
		out.x[n] = x - nx * sep / 2;
		out.y[n] = y - ny * sep / 2;
	}
	out.nx = sign * nx;
	out.ny = sign * ny;
	out.id = 1 + (flip ? 1 : 0) + 2 * (f / 2) + 32 * (g / 2);
}

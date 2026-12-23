/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE のメッシュ（三角形）を作る（Mech-Misskey で追加。mech.5）。
// 境界に点を並べ、内側に点をまき、ドロネー分割（Bowyer–Watson）して、形の外の三角形を捨てる。
// 穴の縁と入り隅の近くは細かくする。最後に辺の中点を足して 2 次の三角形（6 節点）にする

import { distToSegment, pointInPolygon, polygonArea, signedArea } from '@/utility/cae-model.js';
import type { CaeModel, Vec2 } from '@/utility/cae-model.js';

export type CaeMesh = {
	/** 節点の座標（x, y の順に並べたもの） [mm] */
	xy: Float64Array;
	/** 6 節点の三角形（隅 3 つ・辺 12, 23, 31 の中点の順） */
	tri: Int32Array;
	/** 隅の節点の数（先頭からこの数が隅。残りは中点） */
	corners: number;
	/** 外形の辺 i の上にある節点 */
	edgeNodes: number[][];
	/** 穴 i の縁にある節点 */
	holeNodes: number[][];
	/** 外形の頂点 i の節点 */
	vertexNodes: number[];
	/** 境界の線分（中点つき）: [a, 中点, b, 種類（0 = 外形, 1 = 穴）, 番号] */
	boundary: [number, number, number, number, number][];
	/** 自動で決めた、またはモデルの要素の大きさ [mm] */
	size: number;
};

export class MeshError extends Error {
	constructor(public code: 'tooMany' | 'holeSmall' | 'failed') {
		super(code);
	}
}

/** 要素の大きさの自動の値（三角形が target 個くらいになるように） */
export function autoMeshSize(m: CaeModel, target = 500): number {
	const area = polygonArea(m.outline) - m.holes.reduce((s, h) => s + Math.PI * h.r * h.r, 0);
	return Math.sqrt(Math.max(area, 1e-9) * 4 / Math.sqrt(3) / target) * 1.2;
}

type Grader = (p: Vec2) => number;

/** 場所ごとの要素の大きさ。穴の縁と入り隅の近くを小さくし、離れるにつれて大きくする */
function makeGrader(m: CaeModel, h: number): Grader {
	const poly = m.outline;
	const n = poly.length;
	const reentrant: Vec2[] = [];
	// 編集ページで頂点を動かすと、外形が時計回りになることがある。向きを見て、入り隅の判定を合わせる
	const orient = signedArea(poly) >= 0 ? 1 : -1;
	for (let i = 0; i < n; i++) {
		const a = poly[(i + n - 1) % n];
		const b = poly[i];
		const c = poly[(i + 1) % n];
		const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
		if (cross * orient < 0) reentrant.push(b); // 反時計回りの外形で右に曲がる = 入り隅（時計回りなら逆）
	}
	const grow = 0.35;
	return ([x, y]) => {
		let s = h;
		for (const hole of m.holes) {
			const s0 = Math.min(h, 2 * Math.PI * hole.r / 40);
			const d = Math.max(0, Math.hypot(x - hole.x, y - hole.y) - hole.r);
			s = Math.min(s, s0 + grow * d);
		}
		for (const [cx, cy] of reentrant) {
			s = Math.min(s, h / 4 + grow * Math.hypot(x - cx, y - cy));
		}
		return s;
	};
}

/** 内側の点は 8 段（刻み h から h/128）までで並べるので、穴の縁の刻みはそれより細かくできない */
export const MESH_LEVELS = 8;

/** 穴の縁の刻み（2πr/40）が、いちばん細かい段 h/2^(MESH_LEVELS−1) より小さい穴があるか */
export function holeTooSmall(m: CaeModel, h: number): boolean {
	const finest = h / 2 ** (MESH_LEVELS - 1);
	return m.holes.some(ho => 2 * Math.PI * ho.r / 40 < finest);
}

/** 空間を升目に分けて、近い点を速く探す。升目は探す半径に比べて小さすぎないこと（near の手間は (r/升目)² に比例する） */
class PointGrid {
	private cells = new Map<string, number[]>();
	constructor(private cell: number, private pts: Vec2[]) {}
	private key(x: number, y: number) {
		return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`;
	}

	add(i: number) {
		const [x, y] = this.pts[i];
		const k = this.key(x, y);
		const c = this.cells.get(k);
		if (c) c.push(i); else this.cells.set(k, [i]);
	}

	/** 半径 r の中に点があるか */
	near([x, y]: Vec2, r: number): boolean {
		const span = Math.ceil(r / this.cell);
		const cx = Math.floor(x / this.cell);
		const cy = Math.floor(y / this.cell);
		for (let i = -span; i <= span; i++) {
			for (let j = -span; j <= span; j++) {
				const c = this.cells.get(`${cx + i},${cy + j}`);
				if (!c) continue;
				for (const p of c) if (Math.hypot(this.pts[p][0] - x, this.pts[p][1] - y) < r) return true;
			}
		}
		return false;
	}
}

/** ドロネー分割（Bowyer–Watson）。返すのは三角形の頂点の番号（反時計回り） */
export function delaunay(pts: Vec2[]): number[][] {
	const n = pts.length;
	let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
	for (const [x, y] of pts) {
		minX = Math.min(minX, x); minY = Math.min(minY, y);
		maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
	}
	const d = Math.max(maxX - minX, maxY - minY) || 1;
	const mx = (minX + maxX) / 2;
	const my = (minY + maxY) / 2;
	const all: Vec2[] = [...pts, [mx - 20 * d, my - 10 * d], [mx + 20 * d, my - 10 * d], [mx, my + 20 * d]];
	type T = { v: [number, number, number]; cx: number; cy: number; r2: number; dead: boolean };
	const make = (a: number, b: number, c: number): T => {
		const [ax, ay] = all[a]; const [bx, by] = all[b]; const [cx, cy] = all[c];
		const dd = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
		const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / dd;
		const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / dd;
		return { v: [a, b, c], cx: ux, cy: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2, dead: false };
	};
	let tris: T[] = [make(n, n + 1, n + 2)];
	// 点を空間で近い順に入れると速い（升目の順）
	const order = [...pts.keys()].sort((p, q) => {
		const cell = d / Math.sqrt(n);
		const rp = Math.floor((pts[p][1] - minY) / cell);
		const rq = Math.floor((pts[q][1] - minY) / cell);
		if (rp !== rq) return rp - rq;
		return (rp % 2 === 0 ? 1 : -1) * (pts[p][0] - pts[q][0]);
	});
	for (const i of order) {
		const [px, py] = all[i];
		const bad: T[] = [];
		for (const t of tris) {
			if ((px - t.cx) ** 2 + (py - t.cy) ** 2 < t.r2 * (1 + 1e-12)) {
				t.dead = true;
				bad.push(t);
			}
		}
		// 穴の縁（悪い三角形のうち、ほかの悪い三角形と共有しない辺）
		const edges = new Map<string, [number, number]>();
		for (const t of bad) {
			for (let k = 0; k < 3; k++) {
				const a = t.v[k]; const b = t.v[(k + 1) % 3];
				const key = a < b ? `${a},${b}` : `${b},${a}`;
				if (edges.has(key)) edges.delete(key); else edges.set(key, [a, b]);
			}
		}
		tris = tris.filter(t => !t.dead);
		for (const [a, b] of edges.values()) tris.push(make(a, b, i));
	}
	const out: number[][] = [];
	for (const t of tris) {
		if (t.v.some(v => v >= n)) continue;
		const [a, b, c] = t.v;
		const area = (all[b][0] - all[a][0]) * (all[c][1] - all[a][1]) - (all[c][0] - all[a][0]) * (all[b][1] - all[a][1]);
		out.push(area > 0 ? [a, b, c] : [a, c, b]);
	}
	return out;
}

/** モデルからメッシュを作る。maxNodes を超えそうなら MeshError('tooMany') */
export function buildMesh(m: CaeModel, opts: { maxNodes?: number } = {}): CaeMesh {
	const maxNodes = opts.maxNodes ?? 4000;
	/**
	 * 隅の節点が v 個（うち境界が b 個）の 6 節点のメッシュの、節点の数。オイラーの式から辺の数は 3v − b − 3 + 3 × 穴の数で、
	 * 辺ごとに中点が 1 つ付く。内側の点が無ければ v = b なので、境界の点だけで 3b − 3 + 3 × 穴の数 になる
	 */
	const nodesOf = (v: number, b: number) => 4 * v - b - 3 + 3 * m.holes.length;
	const h = m.meshSize ?? autoMeshSize(m);
	const grade = makeGrader(m, h);
	const poly = m.outline;
	const nv = poly.length;
	let pts: Vec2[] = [];
	// 境界の点。boundarySegs は [a, b, 種類, 番号]
	const boundarySegs: [number, number, number, number][] = [];
	const vertexNodes: number[] = [];
	for (let i = 0; i < nv; i++) {
		vertexNodes.push(pts.length);
		pts.push([poly[i][0], poly[i][1]]);
	}
	const holeRadiusNodes: number[] = [];
	for (let i = 0; i < nv; i++) {
		const a = poly[i];
		const b = poly[(i + 1) % nv];
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
		// 辺に沿って、場所の大きさで刻みを決める
		const ts: number[] = [0];
		let t = 0;
		for (let guard = 0; guard < 10000 && t < 1; guard++) {
			const p: Vec2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
			t += grade(p) / len;
			ts.push(Math.min(t, 1));
		}
		// 最後の刻みが短すぎたら、ならす
		const k = Math.max(1, ts.length - 1);
		const segs = ts[ts.length - 1] - ts[ts.length - 2] < 0.5 * (ts[1] - ts[0]) && k > 1 ? k - 1 : k;
		const raw = ts.slice(0, segs + 1);
		const scale = 1 / raw[raw.length - 1];
		let prev = vertexNodes[i];
		for (let s = 1; s < segs; s++) {
			const tt = raw[s] * scale;
			const id = pts.length;
			pts.push([a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt]);
			boundarySegs.push([prev, id, 0, i]);
			prev = id;
		}
		boundarySegs.push([prev, vertexNodes[(i + 1) % nv], 0, i]);
		if (pts.length > maxNodes) throw new MeshError('tooMany');
	}
	for (let i = 0; i < m.holes.length; i++) {
		const hole = m.holes[i];
		const segs = Math.max(16, Math.ceil(2 * Math.PI * hole.r / grade([hole.x + hole.r, hole.y])));
		holeRadiusNodes.push(segs);
		const first = pts.length;
		for (let s = 0; s < segs; s++) {
			const th = 2 * Math.PI * s / segs;
			pts.push([hole.x + hole.r * Math.cos(th), hole.y + hole.r * Math.sin(th)]);
		}
		for (let s = 0; s < segs; s++) {
			// 穴の縁は時計回りにたどる（形の内側が左になるように）
			boundarySegs.push([first + (s + 1) % segs, first + s, 1, i]);
		}
		if (pts.length > maxNodes) throw new MeshError('tooMany');
	}
	let nBoundary = pts.length;
	if (holeTooSmall(m, h)) throw new MeshError('holeSmall');
	if (nodesOf(nBoundary, nBoundary) > maxNodes) throw new MeshError('tooMany');
	// 内側の点（粗い升目から細かい升目へ。近くに点が無いものだけ入れる）
	const hMin = Math.max(1e-9, Math.min(h / 4, ...m.holes.map(ho => Math.min(h, 2 * Math.PI * ho.r / 40))));
	// 升目は h/16 より小さくしない（大きい半径で探すときに升目を何万も回らない）
	const grid = new PointGrid(Math.max(hMin, h / 16), pts);
	for (let i = 0; i < pts.length; i++) grid.add(i);
	let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
	for (const [x, y] of poly) {
		minX = Math.min(minX, x); minY = Math.min(minY, y);
		maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
	}
	const inDomain = (p: Vec2, margin: number) => {
		if (!pointInPolygon(p, poly)) return false;
		for (let i = 0; i < nv; i++) if (distToSegment(p, poly[i], poly[(i + 1) % nv]) < margin) return false;
		for (const ho of m.holes) if (Math.hypot(p[0] - ho.x, p[1] - ho.y) < ho.r + margin) return false;
		return true;
	};
	const interiorCandidates = (estimateLimit: number) => {
		// 1 段ずつ半分の刻みの三角格子。その場所の大きさに合う段の点だけを候補にする
		let level = 0;
		for (let step = h; step >= hMin * 0.99 && level < MESH_LEVELS; step /= 2, level++) {
			const dy = step * Math.sqrt(3) / 2;
			const rows = Math.ceil((maxY - minY) / dy) + 1;
			const cols = Math.ceil((maxX - minX) / step) + 1;
			if (rows * cols > 4e6) break;
			for (let r = 0; r <= rows; r++) {
				for (let c = 0; c <= cols; c++) {
					const p: Vec2 = [minX + c * step + (r % 2 ? step / 2 : 0), minY + r * dy];
					const s = grade(p);
					if (s < step * 0.75 && step > hMin * 1.01) continue; // もっと細かい段に任せる
					if (level >= 2 && s > step * 4) continue; // 2 段より粗い段で並べ終えた所（細かい段で大きな半径を探さない）
					if (!inDomain(p, s * 0.6)) continue;
					if (grid.near(p, s * 0.75)) continue;
					pts.push(p);
					grid.add(pts.length - 1);
					if (pts.length > estimateLimit && nodesOf(pts.length, nBoundary) > maxNodes) throw new MeshError('tooMany');
				}
			}
		}
	};
	// 隅の節点の数は全体のおよそ 4 分の 1（6 節点の三角形にすると中点で増える）。境界の点が多い細い形ではそれより多いので、nodesOf でも確かめる
	interiorCandidates(Math.floor(maxNodes / 3.6));

	// 形の外（穴の中・外形の外）の三角形を捨てる
	const holeCos = holeRadiusNodes.map(s => Math.cos(Math.PI / s));
	const inside = (p: Vec2) => {
		let ok = pointInPolygon(p, poly);
		if (!ok) {
			for (let i = 0; i < nv; i++) if (distToSegment(p, poly[i], poly[(i + 1) % nv]) < h * 1e-6) { ok = true; break; }
		}
		if (!ok) return false;
		for (let i = 0; i < m.holes.length; i++) {
			const ho = m.holes[i];
			if (Math.hypot(p[0] - ho.x, p[1] - ho.y) < ho.r * holeCos[i] * (1 - 1e-6)) return false;
		}
		return true;
	};
	const keepInside = (list: number[][]) => list.filter(([a, b, c]) => {
		const pa = pts[a]; const pb = pts[b]; const pc = pts[c];
		const area = ((pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1])) / 2;
		if (area < hMin * hMin * 1e-6) return false;
		const mid = (p: Vec2, q: Vec2): Vec2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
		return inside([(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3]) && inside(mid(pa, pb)) && inside(mid(pb, pc)) && inside(mid(pc, pa));
	});
	// ドロネー分割は境界を拘束しないので、細い形や深い入り隅では境界の線分が三角形の辺に残らないことがある。
	// そのままだと、その辺の荷重・支えが黙って抜け、凹んだ所を三角形がまたぐ。
	// 残らなかった線分を中点で 2 つに分け（穴の縁は円の上に置く）、その線分を直径とする円の中の内側の点を除いて、
	// 分割し直す（境界に合わせたドロネー分割の、線分を分ける作り方）。何度やっても残らなければ作れないことにする
	const bPts = pts.slice(0, nBoundary);
	let iPts = pts.slice(nBoundary);
	let tris: number[][] = [];
	for (let round = 0; ; round++) {
		pts = [...bPts, ...iPts];
		nBoundary = bPts.length;
		tris = keepInside(delaunay(pts));
		if (tris.length === 0) throw new MeshError('failed');
		const triEdges = new Set<string>();
		for (const [a, b, c] of tris) {
			for (const [p, q] of [[a, b], [b, c], [c, a]]) triEdges.add(p < q ? `${p},${q}` : `${q},${p}`);
		}
		const missing = boundarySegs.filter(([a, b]) => !triEdges.has(a < b ? `${a},${b}` : `${b},${a}`));
		if (missing.length === 0) break;
		if (round >= 12) throw new MeshError('failed');
		const added: [Vec2, Vec2][] = [];
		const nextSegs: [number, number, number, number][] = [];
		for (const seg of boundarySegs) {
			if (!missing.includes(seg)) { nextSegs.push(seg); continue; }
			const [a, b, kind, idx] = seg;
			const pa = bPts[a]; const pb = bPts[b];
			let mp: Vec2 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
			if (kind === 1) {
				const ho = m.holes[idx];
				const ang = Math.atan2(mp[1] - ho.y, mp[0] - ho.x);
				mp = [ho.x + ho.r * Math.cos(ang), ho.y + ho.r * Math.sin(ang)];
			}
			const id = bPts.length;
			bPts.push(mp);
			nextSegs.push([a, id, kind, idx], [id, b, kind, idx]);
			added.push([pa, mp], [mp, pb]);
		}
		boundarySegs.length = 0;
		boundarySegs.push(...nextSegs);
		iPts = iPts.filter(q => added.every(([p1, p2]) => {
			const cx = (p1[0] + p2[0]) / 2; const cy = (p1[1] + p2[1]) / 2;
			return Math.hypot(q[0] - cx, q[1] - cy) > Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2;
		}));
		if (bPts.length + iPts.length > maxNodes / 3.6 && nodesOf(bPts.length + iPts.length, bPts.length) > maxNodes) throw new MeshError('tooMany');
	}

	// 使われなかった点を捨てて番号を詰める（境界の点は残す）
	const used = new Uint8Array(pts.length);
	for (const t of tris) for (const v of t) used[v] = 1;
	for (let i = 0; i < nBoundary; i++) used[i] = 1;
	const remap = new Int32Array(pts.length).fill(-1);
	const cornerPts: Vec2[] = [];
	for (let i = 0; i < pts.length; i++) if (used[i]) { remap[i] = cornerPts.length; cornerPts.push(pts[i]); }
	tris = tris.map(t => t.map(v => remap[v]));

	// 内側の点をならす（ラプラシアン平滑化。三角形が裏返るなら、その点は動かさない）
	const nb: Set<number>[] = cornerPts.map(() => new Set());
	const ofNode: number[][] = cornerPts.map(() => []);
	tris.forEach((t, ti) => {
		for (let k = 0; k < 3; k++) {
			nb[t[k]].add(t[(k + 1) % 3]);
			nb[t[k]].add(t[(k + 2) % 3]);
			ofNode[t[k]].push(ti);
		}
	});
	const signedArea2 = (t: number[]) => {
		const [a, b, c] = t.map(v => cornerPts[v]);
		return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
	};
	for (let iter = 0; iter < 4; iter++) {
		// 境界の点（先頭の nBoundary 個。番号を詰めても順は変わらない）は動かさない
		for (let i = nBoundary; i < cornerPts.length; i++) {
			let sx = 0; let sy = 0;
			for (const j of nb[i]) { sx += cornerPts[j][0]; sy += cornerPts[j][1]; }
			if (nb[i].size === 0) continue;
			const old = cornerPts[i];
			cornerPts[i] = [sx / nb[i].size, sy / nb[i].size];
			if (ofNode[i].some(ti => signedArea2(tris[ti]) <= 0)) cornerPts[i] = old;
		}
	}

	// 中点を足して 6 節点にする。穴の縁の中点は円の上に置く
	const corners = cornerPts.length;
	const xyList: number[] = [];
	for (const [x, y] of cornerPts) xyList.push(x, y);
	const midOf = new Map<string, number>();
	const boundaryKind = new Map<string, [number, number]>();
	for (const [a, b, kind, idx] of boundarySegs) {
		const ra = remap[a]; const rb = remap[b];
		boundaryKind.set(ra < rb ? `${ra},${rb}` : `${rb},${ra}`, [kind, idx]);
	}
	let next = corners;
	const midpoint = (a: number, b: number) => {
		const key = a < b ? `${a},${b}` : `${b},${a}`;
		const got = midOf.get(key);
		if (got != null) return got;
		let x = (cornerPts[a][0] + cornerPts[b][0]) / 2;
		let y = (cornerPts[a][1] + cornerPts[b][1]) / 2;
		const bk = boundaryKind.get(key);
		if (bk != null && bk[0] === 1) {
			const ho = m.holes[bk[1]];
			const ang = Math.atan2(y - ho.y, x - ho.x);
			x = ho.x + ho.r * Math.cos(ang);
			y = ho.y + ho.r * Math.sin(ang);
		}
		xyList.push(x, y);
		midOf.set(key, next);
		return next++;
	};
	const tri6 = new Int32Array(tris.length * 6);
	tris.forEach(([a, b, c], ti) => {
		tri6.set([a, b, c, midpoint(a, b), midpoint(b, c), midpoint(c, a)], ti * 6);
	});
	if (next > maxNodes) throw new MeshError('tooMany');

	const boundary: CaeMesh['boundary'] = [];
	const edgeNodes: number[][] = poly.map(() => []);
	const holeNodes: number[][] = m.holes.map(() => []);
	const edgeSets = poly.map(() => new Set<number>());
	const holeSets = m.holes.map(() => new Set<number>());
	for (const [a, b, kind, idx] of boundarySegs) {
		const ra = remap[a]; const rb = remap[b];
		const key = ra < rb ? `${ra},${rb}` : `${rb},${ra}`;
		const mid = midOf.get(key);
		if (mid == null) throw new MeshError('failed'); // 上で確かめてあるので、ここには来ない
		boundary.push([ra, mid, rb, kind, idx]);
		const set = kind === 0 ? edgeSets[idx] : holeSets[idx];
		set.add(ra); set.add(mid); set.add(rb);
	}
	edgeSets.forEach((s, i) => { edgeNodes[i] = [...s]; });
	holeSets.forEach((s, i) => { holeNodes[i] = [...s]; });
	return {
		xy: Float64Array.from(xyList),
		tri: tri6,
		corners,
		edgeNodes,
		holeNodes,
		vertexNodes: vertexNodes.map(v => remap[v]),
		boundary,
		size: h,
	};
}

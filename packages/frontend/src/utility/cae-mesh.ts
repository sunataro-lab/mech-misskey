/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE のメッシュ（三角形）を作る（Mech-Misskey で追加。mech.5）。
// 境界に点を並べ、内側に点をまき、ドロネー分割（Bowyer–Watson）して、形の外の三角形を捨てる。
// 穴の縁と入り隅の近くは細かくする。最後に辺の中点を足して 2 次の三角形（6 節点）にする

import { axisTolerance, distToSegment, isAxisym, pointInPolygon, polygonArea, signedArea } from '@/utility/cae-model.js';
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

/**
 * 自動の細分化（2026.12.0-mech.8）で決めた目標の大きさ。解き終えたメッシュの隅の節点ごとの値 [mm]（長さは mesh.corners）で、
 * 間は直線でつなぐ。形は同じモデルのもの。隣との変わり方は、呼ぶ側でなだらかにしておく
 */
export type SizeTarget = { mesh: CaeMesh; size: Float64Array };

/** 場所ごとの要素の大きさ。穴の縁と入り隅の近くを小さくし、離れるにつれて大きくする */
function makeGrader(m: CaeModel, h: number, boreLevels = BORE_LEVELS): Grader {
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
	const bore = boreLevels > 1 ? boreSize(m, h / boreLevels) : () => Infinity;
	return ([x, y]) => {
		let s = Math.min(h, bore([x, y]));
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

/** 初めのメッシュと自動の細分化で、軸対称の細い中心の穴のために細かくする限り（要素の大きさに対する比の逆数） */
const BORE_LEVELS = 8;
export const BORE_LEVELS_REFINED = 64;

/** 軸対称の、内側を向いた面（中心の穴の面）の線分。軸に触れるものは除く（2026.12.0-mech.8） */
function boreEdges(m: CaeModel): number[] {
	if (!isAxisym(m)) return [];
	const poly = m.outline;
	const tol = axisTolerance(m);
	const orient = signedArea(poly) >= 0 ? 1 : -1;
	return poly.flatMap(([ax, ay], i) => {
		const [bx, by] = poly[(i + 1) % poly.length];
		return (by - ay) * orient < 0 && ax > tol && bx > tol ? [i] : [];
	});
}

/**
 * 軸対称の中心の穴の面の近くの、要素の大きさの上限（無ければ Infinity）。円周の向きの応力は半径の程度の距離で変わるので、
 * 面では半径の半分までにし、離れるにつれて大きくする。下限は floor（細すぎる穴で節点の数が上限を超えないように）
 */
export function boreSize(m: CaeModel, floor: number): (p: Vec2) => number {
	const poly = m.outline;
	const edges = boreEdges(m).map((i): [Vec2, Vec2] => [poly[i], poly[(i + 1) % poly.length]]);
	if (edges.length === 0) return () => Infinity;
	return ([x, y]) => {
		let s = Infinity;
		for (const [a, b] of edges) {
			const dx = b[0] - a[0]; const dy = b[1] - a[1];
			const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
			const r = a[0] + t * dx;
			s = Math.min(s, Math.max(floor, r / 2) + 0.35 * Math.hypot(x - r, y - a[1] - t * dy));
		}
		return s;
	};
}

/** 穴の面の要素の長さの、半径に対する比の上限 */
const BORE_COARSE = 1.2;

/** 中心の穴の半径に比べて、穴の面の要素が粗すぎるか（応力が小さく出る。2026.12.0-mech.8） */
export function boreTooCoarse(m: CaeModel, mesh: CaeMesh): boolean {
	const edges = new Set(boreEdges(m));
	if (edges.size === 0) return false;
	return mesh.boundary.some(([a, , b, kind, i]) => {
		if (kind !== 0 || !edges.has(i)) return false;
		const len = Math.hypot(mesh.xy[a * 2] - mesh.xy[b * 2], mesh.xy[a * 2 + 1] - mesh.xy[b * 2 + 1]);
		return len > BORE_COARSE * Math.min(mesh.xy[a * 2], mesh.xy[b * 2]);
	});
}

/** 中心の穴の面の要素の、いちばん長い辺の長さ（中心の穴が無ければ 0） */
export function boreLength(m: CaeModel, mesh: CaeMesh): number {
	const edges = new Set(boreEdges(m));
	return mesh.boundary.reduce((max, [a, , b, kind, i]) => (kind === 0 && edges.has(i) ? Math.max(max, Math.hypot(mesh.xy[a * 2] - mesh.xy[b * 2], mesh.xy[a * 2 + 1] - mesh.xy[b * 2 + 1])) : max), 0);
}

/** 細分化の前の、場所ごとの要素の大きさ */
export function baseSize(m: CaeModel): (p: Vec2) => number {
	return makeGrader(m, m.meshSize ?? autoMeshSize(m));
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

/**
 * 隅の節点が v 個（うち境界が b 個）の 6 節点のメッシュの、節点の数。オイラーの式から辺の数は 3v − b − 3 + 3 × 穴の数で、
 * 辺ごとに中点が 1 つ付く。内側の点が無ければ v = b なので、境界の点だけで 3b − 3 + 3 × 穴の数 になる
 */
function nodeCount(m: CaeModel, v: number, b: number): number {
	return 4 * v - b - 3 + 3 * m.holes.length;
}

/** 三角形に分ける前の点。先頭の nBoundary 個が境界の点（外形の頂点が初め） */
type MeshPoints = {
	pts: Vec2[];
	nBoundary: number;
	/** 境界の線分 [a, b, 種類（0 = 外形, 1 = 穴）, 番号] */
	boundarySegs: [number, number, number, number][];
	vertexNodes: number[];
	/** いちばん細かい刻み */
	hMin: number;
	/** 穴の縁の刻みの数（等分のとき）。null なら場所ごとに刻みが違う */
	holeSegs: number[] | null;
};

/**
 * モデルからメッシュを作る。maxNodes を超えそうなら MeshError('tooMany')。
 * target があれば（2026.12.0-mech.8 の自動の細分化）、要素の大きさはモデルの値ではなく target に合わせ、
 * maxNodes を超えそうなときは target を一様に緩めて作り直す
 */
export function buildMesh(m: CaeModel, opts: { maxNodes?: number; target?: SizeTarget; boreNodes?: number } = {}): CaeMesh {
	const maxNodes = opts.maxNodes ?? 4000;
	const h = m.meshSize ?? autoMeshSize(m);
	if (opts.target == null) {
		// 軸対称の細長い管では、中心の穴の面を細かくすると節点が足りなくなる。収まるまで緩め、だめなら細かくしない
		if (boreEdges(m).length > 0) {
			for (const limit of new Set([Math.min(maxNodes, opts.boreNodes ?? maxNodes), maxNodes])) {
				for (let levels = BORE_LEVELS; levels > 1; levels /= 2) {
					try {
						return triangulate(m, h, limit, gradedPoints(m, h, limit, levels));
					} catch (err) {
						if (!(err instanceof MeshError)) throw err;
					}
				}
			}
		}
		return triangulate(m, h, maxNodes, gradedPoints(m, h, maxNodes, 1));
	}
	return buildToTarget(m, h, maxNodes, opts.target);
}

/** モデルの要素の大きさと、穴・入り隅の近さで点を並べる */
function gradedPoints(m: CaeModel, h: number, maxNodes: number, boreLevels: number): MeshPoints {
	const nodesOf = (v: number, b: number) => nodeCount(m, v, b);
	const grade = makeGrader(m, h, boreLevels);
	const poly = m.outline;
	const nv = poly.length;
	const pts: Vec2[] = [];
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
	const nBoundary = pts.length;
	if (holeTooSmall(m, h)) throw new MeshError('holeSmall');
	if (nodesOf(nBoundary, nBoundary) > maxNodes) throw new MeshError('tooMany');
	// 内側の点（粗い升目から細かい升目へ。近くに点が無いものだけ入れる）
	const bore = boreLevels > 1 && boreEdges(m).length > 0 ? [Math.max(h / boreLevels, Math.min(...poly.filter(([x]) => x > axisTolerance(m)).map(([x]) => x)) / 2)] : [];
	const hMin = Math.max(1e-9, Math.min(h / 4, ...bore, ...m.holes.map(ho => Math.min(h, 2 * Math.PI * ho.r / 40))));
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
	return { pts, nBoundary, boundarySegs, vertexNodes, hMin, holeSegs: holeRadiusNodes };
}

/** 穴の縁を、場所ごとに違う刻みで分けるときの、刻みの数の下限（円を 2 次の曲線で近くときの粗さの限り） */
const HOLE_MIN_SEGS = 16;
/** 細分化のときの、点を並べる格子の刻みの段の比 */
const LEVEL_RATIO = Math.SQRT2;
/** 目標を緩めて作り直す回数の上限 */
const FIT_TRIES = 16;

/** 目標の大きさに合わせてメッシュを作る。maxNodes を超えるなら、目標を一様に緩める */
function buildToTarget(m: CaeModel, h: number, maxNodes: number, target: SizeTarget): CaeMesh {
	let scale = 1;
	let lastError: MeshError = new MeshError('tooMany');
	for (let i = 0; i < FIT_TRIES; i++) {
		const front = targetPoints(m, target, scale, maxNodes);
		const n = nodeCount(m, front.pts.length, front.nBoundary);
		if (n > maxNodes) {
			// 節点の数は大きさの 2 乗に反比例する
			scale *= Math.max(1.02, Math.sqrt(n / maxNodes) * 1.005);
			lastError = new MeshError('tooMany');
			continue;
		}
		try {
			return triangulate(m, h, maxNodes, front);
		} catch (err) {
			if (!(err instanceof MeshError)) throw err;
			// 境界の線分を分けて増えた、または境界が残らなかった。少し違う大きさで作り直す
			lastError = err;
			scale *= 1.04;
		}
	}
	throw lastError;
}

/**
 * 端から端までの刻みを、大きさ s の逆数の積分（要素の数）が等しくなるように決める。
 * 大きさは (位置, 値) の折れ線。返すのは内側の分点の位置（両端は含まない）
 */
function gradeLine(at: [number, number][], minSegs: number): number[] {
	// 区間の中で s は 1 次式なので、∫ds/s は対数になる
	const count = (d: number, s0: number, s1: number) => Math.abs(s1 - s0) < 1e-9 * s0 ? d / s0 : d * Math.log(s1 / s0) / (s1 - s0);
	const cum = [0];
	for (let i = 1; i < at.length; i++) cum.push(cum[i - 1] + count(at[i][0] - at[i - 1][0], at[i - 1][1], at[i][1]));
	const total = cum[cum.length - 1];
	const segs = Math.max(minSegs, Math.round(total));
	const out: number[] = [];
	for (let k = 1, i = 1; k < segs; k++) {
		const want = total * k / segs;
		while (i < at.length - 1 && cum[i] < want) i++;
		const [x0, s0] = at[i - 1];
		const [x1, s1] = at[i];
		const g = (s1 - s0) / (x1 - x0);
		const y = want - cum[i - 1];
		out.push(Math.abs(s1 - s0) < 1e-9 * s0 ? x0 + s0 * y : x0 + s0 * Math.expm1(g * y) / g);
	}
	return out;
}

/** 目標の大きさ（scale 倍）で点を並べる。点が多すぎるときは途中で止めて返す（呼ぶ側が数を見て緩める） */
function targetPoints(m: CaeModel, target: SizeTarget, scale: number, maxNodes: number): MeshPoints {
	const { mesh: bg } = target;
	const size = target.size.map(s => s * scale);
	const poly = m.outline;
	const nv = poly.length;
	const pts: Vec2[] = poly.map(([x, y]) => [x, y]);
	const boundarySegs: [number, number, number, number][] = [];
	const at = (n: number): Vec2 => [bg.xy[n * 2], bg.xy[n * 2 + 1]];
	const byPos = (p: [number, number], q: [number, number]) => p[0] - q[0];
	for (let i = 0; i < nv; i++) {
		const a = poly[i];
		const b = poly[(i + 1) % nv];
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const line = bg.edgeNodes[i].filter(n => n < bg.corners)
			.map((n): [number, number] => { const p = at(n); return [Math.hypot(p[0] - a[0], p[1] - a[1]), size[n]]; }).sort(byPos);
		let prev = i;
		for (const d of gradeLine(line, 1)) {
			const id = pts.length;
			pts.push([a[0] + (b[0] - a[0]) * d / len, a[1] + (b[1] - a[1]) * d / len]);
			boundarySegs.push([prev, id, 0, i]);
			prev = id;
		}
		boundarySegs.push([prev, (i + 1) % nv, 0, i]);
	}
	m.holes.forEach((hole, i) => {
		const cap = 2 * Math.PI * hole.r / HOLE_MIN_SEGS;
		const ring = bg.holeNodes[i].filter(n => n < bg.corners).map((n): [number, number] => {
			const p = at(n);
			return [(Math.atan2(p[1] - hole.y, p[0] - hole.x) + 2 * Math.PI) % (2 * Math.PI) * hole.r, Math.min(cap, size[n])];
		}).sort(byPos);
		// 1 周して、始めの点に戻る
		const line = [...ring, [ring[0][0] + 2 * Math.PI * hole.r, ring[0][1]] as [number, number]];
		const first = pts.length;
		for (const d of [line[0][0], ...gradeLine(line, HOLE_MIN_SEGS)]) {
			pts.push([hole.x + hole.r * Math.cos(d / hole.r), hole.y + hole.r * Math.sin(d / hole.r)]);
		}
		const segs = pts.length - first;
		for (let s = 0; s < segs; s++) boundarySegs.push([first + (s + 1) % segs, first + s, 1, i]);
	});
	const nBoundary = pts.length;

	// 内側の点。元のメッシュの三角形ごとに、その中の目標の大きさに合う刻みの三角格子の点だけを調べる
	// （形の全体を細かい格子で走査しないので、狭い所をいくら細かくしても、手間は出来上がる点の数に比例する）
	let sMax = 0;
	let sMin = Infinity;
	for (const s of size) { sMax = Math.max(sMax, s); sMin = Math.min(sMin, s); }
	const front: MeshPoints = { pts, nBoundary, boundarySegs, vertexNodes: poly.map((_, i) => i), hMin: sMin, holeSegs: null };
	// 数の見当に使うので、上限の 4 倍まで数えたら止める
	const enough = (n: number) => nodeCount(m, n, nBoundary) > maxNodes * 4;
	if (enough(pts.length)) return front;
	const level = (s: number) => Math.max(0, Math.round(Math.log(sMax / s) / Math.log(LEVEL_RATIO)));
	const ofLevel: number[][] = Array.from({ length: level(sMin) + 1 }, () => []);
	const ne = bg.tri.length / 6;
	for (let e = 0; e < ne; e++) {
		const s = [size[bg.tri[e * 6]], size[bg.tri[e * 6 + 1]], size[bg.tri[e * 6 + 2]]];
		for (let l = level(Math.max(...s)); l <= level(Math.min(...s)); l++) ofLevel[l].push(e);
	}
	let minX = Infinity; let minY = Infinity;
	for (const [x, y] of poly) { minX = Math.min(minX, x); minY = Math.min(minY, y); }
	const grid = new PointGrid(Math.max(sMin, sMax / 16), pts);
	for (let i = 0; i < pts.length; i++) grid.add(i);
	const clear = (p: Vec2, margin: number) => {
		for (let i = 0; i < nv; i++) if (distToSegment(p, poly[i], poly[(i + 1) % nv]) < margin) return false;
		return m.holes.every(ho => Math.hypot(p[0] - ho.x, p[1] - ho.y) >= ho.r + margin);
	};
	for (let l = 0; l < ofLevel.length; l++) {
		const step = sMax / LEVEL_RATIO ** l;
		const dy = step * Math.sqrt(3) / 2;
		for (const e of ofLevel[l]) {
			const [na, nb, nc] = [bg.tri[e * 6], bg.tri[e * 6 + 1], bg.tri[e * 6 + 2]];
			const [ax, ay] = at(na); const [bx, by] = at(nb); const [cx, cy] = at(nc);
			const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
			const r1 = Math.floor((Math.max(ay, by, cy) - minY) / dy + 1e-9);
			for (let r = Math.ceil((Math.min(ay, by, cy) - minY) / dy - 1e-9); r <= r1; r++) {
				const x0 = minX + (r % 2 ? step / 2 : 0);
				const c1 = Math.floor((Math.max(ax, bx, cx) - x0) / step + 1e-9);
				for (let c = Math.ceil((Math.min(ax, bx, cx) - x0) / step - 1e-9); c <= c1; c++) {
					const p: Vec2 = [x0 + c * step, minY + r * dy];
					const lb = ((p[0] - ax) * (cy - ay) - (cx - ax) * (p[1] - ay)) / det;
					const lc = ((bx - ax) * (p[1] - ay) - (p[0] - ax) * (by - ay)) / det;
					if (lb < -1e-9 || lc < -1e-9 || lb + lc > 1 + 1e-9) continue;
					const s = size[na] * (1 - lb - lc) + size[nb] * lb + size[nc] * lc;
					if (level(s) !== l || !clear(p, s * 0.6) || grid.near(p, s * 0.75)) continue;
					pts.push(p);
					grid.add(pts.length - 1);
					if (enough(pts.length)) return front;
				}
			}
		}
	}
	return front;
}

/** 穴ごとの、縁の点の角度（小さい順） */
function anglesOnHoles(m: CaeModel, bPts: Vec2[], boundarySegs: MeshPoints['boundarySegs']): number[][] {
	const out: number[][] = m.holes.map(() => []);
	for (const [a, , kind, i] of boundarySegs) {
		if (kind === 1) out[i].push(Math.atan2(bPts[a][1] - m.holes[i].y, bPts[a][0] - m.holes[i].x));
	}
	return out.map(l => l.sort((p, q) => p - q));
}

/** 穴の中心から見て p の向きにある、縁の弦までの距離 */
function chordRadius(ho: CaeModel['holes'][number], angles: number[], p: Vec2): number {
	const th = Math.atan2(p[1] - ho.y, p[0] - ho.x);
	let i = angles.findIndex(a => a > th);
	if (i < 0) i = 0;
	const lo = angles[(i + angles.length - 1) % angles.length];
	const half = (angles[i] - lo + (i === 0 ? 2 * Math.PI : 0)) / 2;
	return ho.r * Math.cos(half) / Math.cos(th - lo - half);
}

/** 6 節点の三角形の 3 つの隅で、面積の倍率（ヤコビアン）が正か。中点は辺の真ん中の近くなので、隅が開いていれば中も裏返らない */
function cornersOpen(xy: number[], t: ArrayLike<number>): boolean {
	const p = (n: number): Vec2 => [xy[n * 2], xy[n * 2 + 1]];
	const area = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
	const whole = area(p(t[0]), p(t[1]), p(t[2]));
	for (let k = 0; k < 3; k++) {
		// 隅 a での辺の接線は 4m − 3a − b の向き
		const a = p(t[k]); const b = p(t[(k + 1) % 3]); const c = p(t[(k + 2) % 3]);
		const m = p(t[3 + k]); const q = p(t[3 + (k + 2) % 3]);
		const u: Vec2 = [4 * m[0] - 3 * a[0] - b[0], 4 * m[1] - 3 * a[1] - b[1]];
		const w: Vec2 = [4 * q[0] - 3 * a[0] - c[0], 4 * q[1] - 3 * a[1] - c[1]];
		if (!(u[0] * w[1] - u[1] * w[0] > 0.1 * whole)) return false;
	}
	return true;
}

/** 点を三角形に分けて、6 節点のメッシュにする */
function triangulate(m: CaeModel, h: number, maxNodes: number, front: MeshPoints): CaeMesh {
	const nodesOf = (v: number, b: number) => nodeCount(m, v, b);
	const { boundarySegs, vertexNodes, hMin, holeSegs } = front;
	const poly = m.outline;
	const nv = poly.length;
	let pts = front.pts;
	let nBoundary = front.nBoundary;
	// 形の外（穴の中・外形の外）の三角形を捨てる
	const holeCos = holeSegs?.map(s => Math.cos(Math.PI / s));
	// 刻みが場所で違う穴は、縁の点を結んだ多角形の中かで見る（線分を分けるたびに作り直す）
	let holeAngles: number[][] = [];
	// 外形の上とみなす幅。場所ごとに大きさを変えるメッシュでは、いちばん細かい所に合わせる（粗い所に合わせると、細い切込みの先のすき間がつながる）
	const onEdge = (holeSegs == null ? Math.min(h, hMin) : h) * 1e-6;
	const inside = (p: Vec2) => {
		let ok = pointInPolygon(p, poly);
		if (!ok) {
			for (let i = 0; i < nv; i++) if (distToSegment(p, poly[i], poly[(i + 1) % nv]) < onEdge) { ok = true; break; }
		}
		if (!ok) return false;
		for (let i = 0; i < m.holes.length; i++) {
			const ho = m.holes[i];
			const limit = holeCos != null ? ho.r * holeCos[i] : chordRadius(ho, holeAngles[i], p);
			if (Math.hypot(p[0] - ho.x, p[1] - ho.y) < limit * (1 - 1e-6)) return false;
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
		if (holeCos == null) holeAngles = anglesOnHoles(m, bPts, boundarySegs);
		tris = keepInside(delaunay(pts));
		if (tris.length === 0) throw new MeshError('failed');
		const triEdges = new Map<string, number>();
		for (const [a, b, c] of tris) {
			for (const [p, q] of [[a, b], [b, c], [c, a]]) {
				const key = p < q ? `${p},${q}` : `${q},${p}`;
				triEdges.set(key, (triEdges.get(key) ?? 0) + 1);
			}
		}
		// 点がほぼ同じ円の上に並ぶと、まれに三角形が重なる（1 つの辺に 3 つ以上が付く）。大きさを少し変えて作り直す
		if (holeSegs == null) for (const c of triEdges.values()) if (c > 2) throw new MeshError('failed');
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
	/** 三角形の形の良さ（正三角形で 1、つぶれると 0、裏返ると負） */
	const quality = (t: number[]) => {
		const [a, b, c] = t.map(v => cornerPts[v]);
		const l2 = (p: Vec2, q: Vec2) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
		return 2 * Math.sqrt(3) * signedArea2(t) / (l2(a, b) + l2(b, c) + l2(c, a));
	};
	const worst = (i: number) => ofNode[i].reduce((q, ti) => Math.min(q, quality(tris[ti])), Infinity);
	for (let iter = 0; iter < 4; iter++) {
		// 境界の点（先頭の nBoundary 個。番号を詰めても順は変わらない）は動かさない
		for (let i = nBoundary; i < cornerPts.length; i++) {
			let sx = 0; let sy = 0;
			for (const j of nb[i]) { sx += cornerPts[j][0]; sy += cornerPts[j][1]; }
			if (nb[i].size === 0) continue;
			const old = cornerPts[i];
			// 大きさが急に変わる所では、平均の位置が穴の縁に寄りすぎることがある。細分化では、形が悪くなる動きもやめる
			const keep = holeSegs == null ? Math.min(0.5, worst(i)) : -Infinity;
			cornerPts[i] = [sx / nb[i].size, sy / nb[i].size];
			if (holeSegs == null && worst(i) < keep) cornerPts[i] = old;
			else if (ofNode[i].some(ti => signedArea2(tris[ti]) <= 0)) cornerPts[i] = old;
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
	// 縁の丸みで中点がずれて、要素が裏返っていないか（細分化では、少し違う大きさで作り直す）
	if (holeSegs == null) for (let e = 0; e < tris.length; e++) if (!cornersOpen(xyList, tri6.subarray(e * 6, e * 6 + 6))) throw new MeshError('failed');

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

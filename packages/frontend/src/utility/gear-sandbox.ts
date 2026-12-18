/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 歯車の砂場（/mech-sandbox。Mech-Misskey で追加）の芯: 部品の形式、置いた形からのかみ合いの検出、回転数の解き方。
// 運動学だけで解く（重さ・摩擦は扱わない。トルクは効率 100% として動力から出す）。
// 座標は画面と同じく y が下向き [mm]。角速度は時計回り（画面で見て）を正とする（y が下向きの座標での数学の正の向き）。

//#region 形式

export const SANDBOX_FORMAT = 'mech-gear-sandbox';
export const SANDBOX_VERSION = 1;

export const SANDBOX_LIMITS = {
	shafts: 60,
	parts: 120,
	belts: 30,
	coord: 5000,
	teeth: [6, 200] as const,
	module: [0.5, 10] as const,
	pulley: [5, 1000] as const,
	rackLength: [10, 3000] as const,
	rpm: 10000,
	torque: 10000,
	layers: 4,
} as const;

/** 軸。地面に固定するか、遊星のキャリアに載せる（mount = キャリアの部品の id） */
export type Shaft = {
	id: string;
	x: number;
	y: number;
	mount: string | null;
	/** モーター（回転数 [rpm]・トルク [N·m]）。null なら無い */
	motor: { rpm: number; torque: number } | null;
	/** 止める（ブレーキ。内歯車を止めて遊星を使うときなど） */
	brake: boolean;
	/** 出力の軸の目盛り（回転数とトルクを大きく出す） */
	output: boolean;
};

export type GearPart = { id: string; kind: 'gear'; shaft: string; layer: number; z: number; m: number };
/** 内歯車（歯数 z の歯が内側にある輪） */
export type RingPart = { id: string; kind: 'ring'; shaft: string; layer: number; z: number; m: number };
/** ベルト車（直径 d [mm]） */
export type PulleyPart = { id: string; kind: 'pulley'; shaft: string; layer: number; d: number };
/** 遊星のキャリア（軸に固定した腕。mount にこの id を持つ軸が、腕と一緒に回る） */
export type CarrierPart = { id: string; kind: 'carrier'; shaft: string; layer: number };
/** ラック: ピッチ線が (x, y) を通り、角度 angle [rad] の向きに長さ length。歯は進む向きの左側（y が下向きの座標の (−sin, cos) の側）にかみ合う */
export type RackPart = { id: string; kind: 'rack'; x: number; y: number; angle: number; length: number; layer: number; m: number };

export type SandboxPart = GearPart | RingPart | PulleyPart | CarrierPart | RackPart;

/** ベルト（crossed なら十字掛けで、向きが逆になる） */
export type Belt = { id: string; a: string; b: string; crossed: boolean };

export type SandboxDoc = {
	format: typeof SANDBOX_FORMAT;
	version: typeof SANDBOX_VERSION;
	shafts: Shaft[];
	parts: SandboxPart[];
	belts: Belt[];
};

/** 座標を砂場の範囲（±SANDBOX_LIMITS.coord [mm]）に収める。margin は部品の広がりのぶん内側に寄せる */
export function clampCoord(v: number, margin = 0): number {
	const lim = Math.max(0, SANDBOX_LIMITS.coord - margin);
	return Math.max(-lim, Math.min(lim, v));
}

export function emptyDoc(): SandboxDoc {
	return { format: SANDBOX_FORMAT, version: SANDBOX_VERSION, shafts: [], parts: [], belts: [] };
}

/** ピッチ円の半径 [mm]（ベルト車は直径の半分、キャリアとラックは 0） */
export function pitchRadius(p: SandboxPart): number {
	switch (p.kind) {
		case 'gear':
		case 'ring': return p.m * p.z / 2;
		case 'pulley': return p.d / 2;
		default: return 0;
	}
}

//#endregion

//#region 検査（読み込むとき）

const ID = /^[A-Za-z0-9_-]{1,16}$/;

function isObj(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v != null && !Array.isArray(v);
}

function num(v: unknown, lo: number, hi: number): v is number {
	return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
}

function int(v: unknown, lo: number, hi: number): v is number {
	return num(v, lo, hi) && Number.isInteger(v);
}

/**
 * 読み込んだ JSON を確かめて、砂場の形式にする。形式・版・数の上限・値の範囲・参照の先を見る。読めなければ null。
 * 知らない項目は捨てる（ファイルに余計なものを書かれても、画面には持ち込まない）。
 */
export function validateDoc(raw: unknown): SandboxDoc | null {
	const L = SANDBOX_LIMITS;
	if (!isObj(raw) || raw.format !== SANDBOX_FORMAT || raw.version !== SANDBOX_VERSION) return null;
	const { shafts, parts, belts } = raw;
	if (!Array.isArray(shafts) || !Array.isArray(parts) || !Array.isArray(belts)) return null;
	if (shafts.length > L.shafts || parts.length > L.parts || belts.length > L.belts) return null;
	const ids = new Set<string>();
	const fresh = (id: unknown): id is string => {
		if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return false;
		ids.add(id);
		return true;
	};

	const outShafts: Shaft[] = [];
	for (const s of shafts) {
		if (!isObj(s) || !fresh(s.id) || !num(s.x, -L.coord, L.coord) || !num(s.y, -L.coord, L.coord)) return null;
		if (s.mount != null && typeof s.mount !== 'string') return null;
		let motor: Shaft['motor'] = null;
		if (s.motor != null) {
			if (!isObj(s.motor) || !num(s.motor.rpm, -L.rpm, L.rpm) || !num(s.motor.torque, 0, L.torque)) return null;
			motor = { rpm: s.motor.rpm, torque: s.motor.torque };
		}
		outShafts.push({ id: s.id, x: s.x, y: s.y, mount: (s.mount as string | null | undefined) ?? null, motor, brake: s.brake === true, output: s.output === true });
	}

	const outParts: SandboxPart[] = [];
	for (const p of parts) {
		if (!isObj(p) || !fresh(p.id) || !int(p.layer, 0, L.layers - 1)) return null;
		const layer = p.layer;
		switch (p.kind) {
			case 'gear':
			case 'ring':
				if (typeof p.shaft !== 'string' || !int(p.z, L.teeth[0], L.teeth[1]) || !num(p.m, L.module[0], L.module[1])) return null;
				outParts.push({ id: p.id, kind: p.kind, shaft: p.shaft, layer, z: p.z, m: p.m });
				break;
			case 'pulley':
				if (typeof p.shaft !== 'string' || !num(p.d, L.pulley[0], L.pulley[1])) return null;
				outParts.push({ id: p.id, kind: 'pulley', shaft: p.shaft, layer, d: p.d });
				break;
			case 'carrier':
				if (typeof p.shaft !== 'string') return null;
				outParts.push({ id: p.id, kind: 'carrier', shaft: p.shaft, layer });
				break;
			case 'rack':
				if (!num(p.x, -L.coord, L.coord) || !num(p.y, -L.coord, L.coord) || !num(p.angle, -10, 10)) return null;
				if (!num(p.length, L.rackLength[0], L.rackLength[1]) || !num(p.m, L.module[0], L.module[1])) return null;
				outParts.push({ id: p.id, kind: 'rack', x: p.x, y: p.y, angle: p.angle, length: p.length, layer, m: p.m });
				break;
			default:
				return null;
		}
	}

	const outBelts: Belt[] = [];
	for (const b of belts) {
		if (!isObj(b) || !fresh(b.id) || typeof b.a !== 'string' || typeof b.b !== 'string' || b.a === b.b) return null;
		outBelts.push({ id: b.id, a: b.a, b: b.b, crossed: b.crossed === true });
	}

	// 参照の先
	const shaftIds = new Set(outShafts.map(s => s.id));
	const carriers = new Map(outParts.filter((p): p is CarrierPart => p.kind === 'carrier').map(p => [p.id, p]));
	const pulleys = new Set(outParts.filter(p => p.kind === 'pulley').map(p => p.id));
	for (const p of outParts) {
		if (p.kind !== 'rack' && !shaftIds.has(p.shaft)) return null;
	}
	for (const s of outShafts) {
		if (s.mount == null) continue;
		const c = carriers.get(s.mount);
		if (c == null) return null;
		// キャリアの軸は地面に固定したものだけ（キャリアの上にキャリアは載せない）。自分のキャリアに自分を載せない
		const pivot = outShafts.find(t => t.id === c.shaft);
		if (pivot == null || pivot.mount != null || pivot.id === s.id) return null;
	}
	for (const b of outBelts) {
		if (!pulleys.has(b.a) || !pulleys.has(b.b)) return null;
	}
	return { format: SANDBOX_FORMAT, version: SANDBOX_VERSION, shafts: outShafts, parts: outParts, belts: outBelts };
}

//#endregion

//#region かみ合いの検出

export type Link =
	| { kind: 'mesh'; a: string; b: string; internal: boolean; frame: string | null }
	| { kind: 'rack'; gear: string; rack: string }
	| { kind: 'belt'; belt: string; a: string; b: string; crossed: boolean };

export type Collision = { a: string; b: string };

/** かみ合いとみなす中心距離のずれ（モジュールに比べて） */
const MESH_TOL = 0.02;

function shaftOf(doc: SandboxDoc, id: string): Shaft | undefined {
	return doc.shafts.find(s => s.id === id);
}

/**
 * 2 つの軸の間のかみ合いを測る枠（両方を一緒に運ぶもの）。地面なら null、遊星のキャリアならその id。
 * 一緒に運ばれない組（片方だけキャリアに載っていて、もう片方がキャリアの軸と同じ位置に無い）は、回ると離れるので undefined。
 */
function commonFrame(doc: SandboxDoc, p: Shaft, q: Shaft): string | null | undefined {
	if (p.mount == null && q.mount == null) return null;
	if (p.mount != null && p.mount === q.mount) return p.mount;
	const [moving, fixed] = p.mount != null ? [p, q] : [q, p];
	if (fixed.mount != null) return undefined;
	const carrier = doc.parts.find(c => c.id === moving.mount);
	if (carrier?.kind !== 'carrier') return undefined;
	const pivot = shaftOf(doc, carrier.shaft);
	if (pivot == null) return undefined;
	return Math.hypot(pivot.x - fixed.x, pivot.y - fixed.y) < 1e-6 ? moving.mount : undefined;
}

/** 置いた形から、かみ合い・ラック・ベルトのつながりと、ぶつかっている組を拾う（同じ層どうしだけ） */
export function findLinks(doc: SandboxDoc): { links: Link[]; collisions: Collision[] } {
	const links: Link[] = [];
	const collisions: Collision[] = [];
	const toothed = doc.parts.filter((p): p is GearPart | RingPart => p.kind === 'gear' || p.kind === 'ring');

	for (let i = 0; i < toothed.length; i++) {
		for (let j = i + 1; j < toothed.length; j++) {
			const a = toothed[i];
			const b = toothed[j];
			if (a.layer !== b.layer || a.shaft === b.shaft) continue;
			const sa = shaftOf(doc, a.shaft);
			const sb = shaftOf(doc, b.shaft);
			if (sa == null || sb == null) continue;
			const d = Math.hypot(sa.x - sb.x, sa.y - sb.y);
			const ra = pitchRadius(a);
			const rb = pitchRadius(b);
			if (a.kind === 'ring' && b.kind === 'ring') continue;
			const sameModule = Math.abs(a.m - b.m) < 1e-9;
			const frame = commonFrame(doc, sa, sb);
			if (a.kind === 'gear' && b.kind === 'gear') {
				if (sameModule && Math.abs(d - (ra + rb)) < MESH_TOL * a.m) {
					if (frame !== undefined) links.push({ kind: 'mesh', a: a.id, b: b.id, internal: false, frame });
				} else if (d < ra + rb + Math.min(a.m, b.m) * 2 - 1e-9 && frame !== undefined) {
					// 歯先円どうしが重なる（かみ合いでない）
					collisions.push({ a: a.id, b: b.id });
				}
				continue;
			}
			// 片方が内歯車
			const [ring, gear] = a.kind === 'ring' ? [a, b] : [b, a];
			const rr = pitchRadius(ring);
			const rg = pitchRadius(gear);
			if (sameModule && gear.z < ring.z && Math.abs(d - (rr - rg)) < MESH_TOL * gear.m) {
				if (frame !== undefined) links.push({ kind: 'mesh', a: gear.id, b: ring.id, internal: true, frame });
			} else if (d + rg + gear.m > rr - ring.m + 1e-9 && d < rr + ring.m * 2 + rg && frame !== undefined) {
				// 内歯車の歯にかかっている（かみ合いでない）
				collisions.push({ a: gear.id, b: ring.id });
			}
		}
	}

	// ラックとピニオン（ピニオンは地面の軸だけ）
	for (const rack of doc.parts) {
		if (rack.kind !== 'rack') continue;
		const ux = Math.cos(rack.angle);
		const uy = Math.sin(rack.angle);
		for (const g of doc.parts) {
			if (g.kind !== 'gear' || g.layer !== rack.layer || Math.abs(g.m - rack.m) > 1e-9) continue;
			const s = shaftOf(doc, g.shaft);
			if (s == null || s.mount != null) continue;
			const dx = s.x - rack.x;
			const dy = s.y - rack.y;
			const along = dx * ux + dy * uy;
			// 左側の法線 (−sin, cos) の向きの距離
			const side = -dx * uy + dy * ux;
			if (along < 0 || along > rack.length) continue;
			if (Math.abs(side - pitchRadius(g)) < MESH_TOL * g.m) links.push({ kind: 'rack', gear: g.id, rack: rack.id });
		}
	}

	// ベルト（ベルト車は地面の軸だけ）
	for (const belt of doc.belts) {
		const pa = doc.parts.find(p => p.id === belt.a);
		const pb = doc.parts.find(p => p.id === belt.b);
		if (pa?.kind !== 'pulley' || pb?.kind !== 'pulley' || pa.shaft === pb.shaft) continue;
		const sa = shaftOf(doc, pa.shaft);
		const sb = shaftOf(doc, pb.shaft);
		if (sa == null || sb == null || sa.mount != null || sb.mount != null) continue;
		links.push({ kind: 'belt', belt: belt.id, a: pa.id, b: pb.id, crossed: belt.crossed });
	}
	return { links, collisions };
}

/** かみ合う中心が乗る所: 相手の歯車のまわりの円か、ラックに沿った直線 */
type Locus =
	| { kind: 'circle'; cx: number; cy: number; r: number; partner: string }
	| { kind: 'line'; px: number; py: number; ux: number; uy: number; length: number; partner: string };

type SnapCandidate = { x: number; y: number; partner: string; dist: number };

function projectLocus(l: Locus, x: number, y: number): SnapCandidate {
	if (l.kind === 'circle') {
		const dx = x - l.cx;
		const dy = y - l.cy;
		const d = Math.hypot(dx, dy) || 1e-9;
		const px = l.cx + dx / d * l.r;
		const py = l.cy + dy / d * l.r;
		return { x: px, y: py, partner: l.partner, dist: Math.hypot(x - px, y - py) };
	}
	const t = Math.max(0, Math.min(l.length, (x - l.px) * l.ux + (y - l.py) * l.uy));
	const px = l.px + l.ux * t;
	const py = l.py + l.uy * t;
	return { x: px, y: py, partner: l.partner, dist: Math.hypot(x - px, y - py) };
}

/** 2 つの所が交わる点（円と円、円と直線。直線どうしは扱わない） */
function intersectLoci(a: Locus, b: Locus): [number, number][] {
	if (a.kind === 'line' && b.kind === 'line') return [];
	if (a.kind === 'line') return intersectLoci(b, a);
	if (b.kind === 'circle') {
		const dx = b.cx - a.cx;
		const dy = b.cy - a.cy;
		const d = Math.hypot(dx, dy);
		if (d < 1e-9 || d > a.r + b.r || d < Math.abs(a.r - b.r)) return [];
		const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
		const h = Math.sqrt(Math.max(0, a.r * a.r - along * along));
		const mx = a.cx + dx / d * along;
		const my = a.cy + dy / d * along;
		return [[mx - dy / d * h, my + dx / d * h], [mx + dy / d * h, my - dx / d * h]];
	}
	// 円と直線: |p + u·t − c| = r
	const fx = b.px - a.cx;
	const fy = b.py - a.cy;
	const bb = fx * b.ux + fy * b.uy;
	const cc = fx * fx + fy * fy - a.r * a.r;
	const disc = bb * bb - cc;
	if (disc < 0) return [];
	const sq = Math.sqrt(disc);
	return [-bb - sq, -bb + sq].filter(t => t >= 0 && t <= b.length).map(t => [b.px + b.ux * t, b.py + b.uy * t]);
}

/**
 * 歯車を置く・動かすとき、ほかの歯車（内歯車・ラックも）とかみ合う位置に吸い付ける。
 * 2 つと同時にかみ合う位置（アイドラなど）が近く（モジュールの 4 倍以内）にあれば、それを先に選ぶ。
 * 無ければ、1 つとかみ合う近い（モジュールの 1.5 倍以内）位置。どれも無ければ null。
 */
export function snapToMesh(doc: SandboxDoc, x: number, y: number, z: number, m: number, layer: number, ignoreShaft?: string): { x: number; y: number; partner: string } | null {
	return snapShaftToMesh(doc, x, y, [{ z, m, layer }], ignoreShaft);
}

/**
 * 軸に載った歯車（段歯車なら層ごとに 1 枚ずつ）を、それぞれの層の相手とかみ合う位置に吸い付ける。
 * 2 つの層が両方かみ合う点（2 つの円の交点）があれば、そちらを先に選ぶ
 */
export function snapShaftToMesh(doc: SandboxDoc, x: number, y: number, gears: { z: number; m: number; layer: number }[], ignoreShaft?: string): { x: number; y: number; partner: string } | null {
	const loci: Locus[] = [];
	for (const g of gears) loci.push(...meshLoci(doc, g.z, g.m, g.layer, ignoreShaft));
	return pickSnap(loci, x, y, Math.max(...gears.map(g => g.m)));
}

function meshLoci(doc: SandboxDoc, z: number, m: number, layer: number, ignoreShaft?: string): Locus[] {
	const r = m * z / 2;
	const loci: Locus[] = [];
	for (const p of doc.parts) {
		if (p.layer !== layer || p.kind === 'pulley' || p.kind === 'carrier' || Math.abs(p.m - m) > 1e-9) continue;
		if (p.kind === 'rack') {
			const ux = Math.cos(p.angle);
			const uy = Math.sin(p.angle);
			// 歯は進む向きの左側（−sin, cos）。ピニオンの中心はピッチ線から r だけその側
			loci.push({ kind: 'line', px: p.x - uy * r, py: p.y + ux * r, ux, uy, length: p.length, partner: p.id });
			continue;
		}
		if (p.shaft === ignoreShaft) continue;
		const s = shaftOf(doc, p.shaft);
		if (s == null) continue;
		const target = p.kind === 'gear' ? pitchRadius(p) + r : pitchRadius(p) - r;
		if (target <= 0) continue;
		loci.push({ kind: 'circle', cx: s.x, cy: s.y, r: target, partner: p.id });
	}
	return loci;
}

function pickSnap(loci: Locus[], x: number, y: number, m: number): { x: number; y: number; partner: string } | null {
	const nearest = (cands: SnapCandidate[]) => cands.reduce<SnapCandidate | null>((best, c) => (best == null || c.dist < best.dist ? c : best), null);
	const doubles: SnapCandidate[] = [];
	for (let i = 0; i < loci.length; i++) {
		for (let j = i + 1; j < loci.length; j++) {
			for (const [px, py] of intersectLoci(loci[i], loci[j])) {
				const dist = Math.hypot(x - px, y - py);
				if (dist <= 4 * m) doubles.push({ x: px, y: py, partner: loci[i].partner, dist });
			}
		}
	}
	const best = nearest(doubles) ?? nearest(loci.map(l => projectLocus(l, x, y)).filter(c => c.dist <= 1.5 * m));
	return best == null ? null : { x: best.x, y: best.y, partner: best.partner };
}

//#endregion

//#region 解き方

export type ShaftState = 'driven' | 'idle' | 'free';

export type SandboxSolution = {
	/** 固着（つながりが食い違って回れない） */
	jammed: boolean;
	/** 固着のとき、取り除くと回れるようになるつながり（Link の番号）・モーター・ブレーキの軸 */
	culprits: { links: number[]; shafts: string[] };
	/** 軸ごとの回転数 [rpm]（時計回りが正）と状態。driven = モーターで決まる、idle = モーターにつながっていない（止まっている）、free = つながっているが決まらない（自由度が残る） */
	shafts: Record<string, { rpm: number; state: ShaftState }>;
	/** ラックの速さ [mm/s]（進む向きが正） */
	racks: Record<string, { speed: number; state: ShaftState }>;
	/** モーターの動力の合計 [W] */
	power: number;
	links: Link[];
	collisions: Collision[];
};

const RPM_TO_RAD = 2 * Math.PI / 60;

/** 変数の番号（軸・ラックの id から）。無ければ作りの誤り */
function indexOf(varOf: Map<string, number>, id: string): number {
	const k = varOf.get(id);
	if (k == null) throw new Error(`unknown id: ${id}`);
	return k;
}

type Row = { coef: Map<number, number>; rhs: number; source: { link: number } | { motor: string } | { brake: string } };

function buildRows(doc: SandboxDoc, links: Link[], varOf: Map<string, number>): Row[] {
	const rows: Row[] = [];
	const partById = new Map(doc.parts.map(p => [p.id, p]));
	const add = (coef: Map<number, number>, k: number, v: number) => coef.set(k, (coef.get(k) ?? 0) + v);
	const carrierShaft = (frame: string | null) => {
		if (frame == null) return null;
		const c = partById.get(frame);
		return c?.kind === 'carrier' ? varOf.get(c.shaft) ?? null : null;
	};

	links.forEach((link, i) => {
		const coef = new Map<number, number>();
		if (link.kind === 'mesh') {
			const a = partById.get(link.a) as GearPart;
			const b = partById.get(link.b) as GearPart | RingPart;
			const va = indexOf(varOf, a.shaft);
			const vb = indexOf(varOf, b.shaft);
			const ra = pitchRadius(a);
			const rb = pitchRadius(b);
			const sign = link.internal ? -1 : 1;
			// (ωa − ωF)·ra + sign·(ωb − ωF)·rb = 0（外歯は向きが逆、内歯は同じ。F はキャリア）
			add(coef, va, ra);
			add(coef, vb, sign * rb);
			const vf = carrierShaft(link.frame);
			if (vf != null) add(coef, vf, -ra - sign * rb);
		} else if (link.kind === 'rack') {
			const g = partById.get(link.gear) as GearPart;
			// v = r·ω（rad/s）
			add(coef, indexOf(varOf, link.rack), 1);
			add(coef, indexOf(varOf, g.shaft), -pitchRadius(g) * RPM_TO_RAD);
		} else {
			const a = partById.get(link.a) as PulleyPart;
			const b = partById.get(link.b) as PulleyPart;
			add(coef, indexOf(varOf, a.shaft), pitchRadius(a));
			add(coef, indexOf(varOf, b.shaft), link.crossed ? pitchRadius(b) : -pitchRadius(b));
		}
		for (const [k, v] of [...coef]) if (Math.abs(v) < 1e-12) coef.delete(k);
		if (coef.size > 0) rows.push({ coef, rhs: 0, source: { link: i } });
	});

	for (const s of doc.shafts) {
		const v = indexOf(varOf, s.id);
		if (s.brake) rows.push({ coef: new Map([[v, 1]]), rhs: 0, source: { brake: s.id } });
		else if (s.motor != null) rows.push({ coef: new Map([[v, 1]]), rhs: s.motor.rpm, source: { motor: s.id } });
	}
	return rows;
}

type Reduced = { consistent: boolean; pivots: number[]; matrix: number[][] };

/** 行を簡約して（ガウス・ジョルダン）、矛盾が無いかを見る。matrix の最後の列は右辺 */
function reduce(rows: Row[], n: number): Reduced {
	const m = rows.map(r => {
		const line = new Array<number>(n + 1).fill(0);
		for (const [k, v] of r.coef) line[k] = v;
		line[n] = r.rhs;
		return line;
	});
	// 大きな文書で引数を展開しすぎない（Math.max(...配列) は要素が多いと RangeError になる）
	let scale = 1;
	for (const line of m) for (const v of line) if (Math.abs(v) > scale) scale = Math.abs(v);
	const tol = 1e-9 * scale;
	const pivots: number[] = [];
	let row = 0;
	for (let col = 0; col < n && row < m.length; col++) {
		let best = row;
		for (let r = row + 1; r < m.length; r++) if (Math.abs(m[r][col]) > Math.abs(m[best][col])) best = r;
		if (Math.abs(m[best][col]) < tol) continue;
		[m[row], m[best]] = [m[best], m[row]];
		const p = m[row][col];
		for (let c = col; c <= n; c++) m[row][c] /= p;
		for (let r = 0; r < m.length; r++) {
			if (r === row || m[r][col] === 0) continue;
			const f = m[r][col];
			for (let c = col; c <= n; c++) m[r][c] -= f * m[row][c];
		}
		pivots.push(col);
		row++;
	}
	let rhsScale = 1;
	for (const r of rows) if (Math.abs(r.rhs) > rhsScale) rhsScale = Math.abs(r.rhs);
	const consistent = m.slice(row).every(line => Math.abs(line[n]) < 1e-7 * rhsScale);
	return { consistent, pivots, matrix: m };
}

/** 置いたものを解く */
export function solveSandbox(doc: SandboxDoc): SandboxSolution {
	const { links, collisions } = findLinks(doc);
	const varOf = new Map<string, number>();
	doc.shafts.forEach(s => varOf.set(s.id, varOf.size));
	const racks = doc.parts.filter(p => p.kind === 'rack');
	racks.forEach(r => varOf.set(r.id, varOf.size));
	const n = varOf.size;
	const rows = buildRows(doc, links, varOf);

	// つながりの成分（モーターがある成分だけが回る）
	const parent = Array.from({ length: n }, (_, i) => i);
	const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
	for (const r of rows) {
		const ks = [...r.coef.keys()];
		for (let i = 1; i < ks.length; i++) parent[find(ks[i])] = find(ks[0]);
	}
	const motorRoots = new Set(doc.shafts.filter(s => s.motor != null && !s.brake).map(s => find(indexOf(varOf, s.id))));

	const reduced = reduce(rows, n);
	const values = new Array<number>(n).fill(0);
	const determined = new Array<boolean>(n).fill(false);
	let culprits: SandboxSolution['culprits'] = { links: [], shafts: [] };

	if (reduced.consistent) {
		// 自由な変数を 0 にした解。軸がピボットで、その行にほかの自由な変数が無ければ、値は決まる
		const pivotSet = new Set(reduced.pivots);
		reduced.pivots.forEach((col, r) => {
			const line = reduced.matrix[r];
			values[col] = line[n];
			determined[col] = line.every((v, c) => c === n || c === col || pivotSet.has(c) || Math.abs(v) < 1e-9);
		});
	} else {
		culprits = findCulprits(rows, n);
	}

	const stateOf = (k: number): ShaftState => {
		if (!motorRoots.has(find(k))) return 'idle';
		return determined[k] ? 'driven' : 'free';
	};
	const shafts: SandboxSolution['shafts'] = {};
	for (const s of doc.shafts) {
		const k = indexOf(varOf, s.id);
		const state = reduced.consistent ? stateOf(k) : 'idle';
		shafts[s.id] = { rpm: state === 'driven' ? clean(values[k]) : 0, state };
	}
	const rackOut: SandboxSolution['racks'] = {};
	for (const r of racks) {
		const k = indexOf(varOf, r.id);
		const state = reduced.consistent ? stateOf(k) : 'idle';
		rackOut[r.id] = { speed: state === 'driven' ? clean(values[k]) : 0, state };
	}
	let power = 0;
	if (reduced.consistent) {
		// モーターの動力は向きによらず正（T·|ω|）。符号つきで足すと、逆向きに回るモーターどうしで打ち消し合う
		for (const s of doc.shafts) if (s.motor != null && !s.brake) power += Math.abs(s.motor.torque) * Math.abs(s.motor.rpm) * RPM_TO_RAD;
	}
	return { jammed: !reduced.consistent, culprits, shafts, racks: rackOut, power, links, collisions };
}

function clean(v: number): number {
	return Math.abs(v) < 1e-9 ? 0 : v;
}

/** 固着の原因探しにかける手間の上限（掛け算の回数の目安。60 軸の格子で全部の行を試すと 2×10⁸ 回ほど） */
export const CULPRIT_BUDGET = 3e8;

/**
 * 矛盾したとき、1 つ取り除くと矛盾が消える行（かみ合い・ベルト・モーター・ブレーキ）を探す。
 * 行を 1 つずつ外して解き直すので、手間は 行の数² × 変数の数² ほど。CULPRIT_BUDGET を超える分は探さない。
 * モーターとブレーキの行を先に試す（矛盾の元になりやすく、数も少ない）
 */
function findCulprits(rows: Row[], n: number): SandboxSolution['culprits'] {
	const out: SandboxSolution['culprits'] = { links: [], shafts: [] };
	const costPerTry = Math.max(1, rows.length * (n + 1) * Math.max(1, n));
	const tries = Math.min(rows.length, Math.floor(CULPRIT_BUDGET / costPerTry));
	const order = rows.map((_, i) => i);
	order.sort((a, b) => Number('link' in rows[a].source) - Number('link' in rows[b].source));
	for (const i of order.slice(0, tries)) {
		const rest = rows.filter((_, j) => j !== i);
		if (!reduce(rest, n).consistent) continue;
		const src = rows[i].source;
		if ('link' in src) out.links.push(src.link);
		else out.shafts.push('motor' in src ? src.motor : src.brake);
	}
	return out;
}

/**
 * 出力の軸のトルク [N·m]。効率 100% として、モーターの動力の合計を出力の軸の角速度で割る（ほかに仕事をする軸が無いとき）。
 * 回っていない・決まらないなら null。
 */
export function outputTorque(sol: SandboxSolution, shaftId: string): number | null {
	const s = sol.shafts[shaftId] as SandboxSolution['shafts'][string] | undefined;
	if (s == null || s.state !== 'driven' || s.rpm === 0 || sol.power === 0) return null;
	return sol.power / (s.rpm * RPM_TO_RAD);
}

/**
 * モーターの軸から出力の軸までの速比の式（地面の軸だけを通る道。`(−20/40)·(−15/30)` の形の項の並び）。
 * 遊星（キャリアの枠のかみ合い）を通るときや、道が無いときは null。
 */
export function ratioPath(doc: SandboxDoc, sol: SandboxSolution, from: string, to: string): string[] | null {
	if (from === to) return [];
	const partById = new Map(doc.parts.map(p => [p.id, p]));
	type Edge = { to: string; term: string };
	const edges = new Map<string, Edge[]>();
	const push = (a: string, edge: Edge) => edges.set(a, [...(edges.get(a) ?? []), edge]);
	for (const link of sol.links) {
		if (link.kind === 'mesh') {
			if (link.frame != null) return null;
			const a = partById.get(link.a) as GearPart;
			const b = partById.get(link.b) as GearPart | RingPart;
			const sign = link.internal ? '' : '−';
			push(a.shaft, { to: b.shaft, term: `(${sign}${a.z}/${b.z})` });
			push(b.shaft, { to: a.shaft, term: `(${sign}${b.z}/${a.z})` });
		} else if (link.kind === 'belt') {
			const a = partById.get(link.a) as PulleyPart;
			const b = partById.get(link.b) as PulleyPart;
			const sign = link.crossed ? '−' : '';
			push(a.shaft, { to: b.shaft, term: `(${sign}${a.d}/${b.d})` });
			push(b.shaft, { to: a.shaft, term: `(${sign}${b.d}/${a.d})` });
		}
	}
	// 幅優先でいちばん短い道
	const prev = new Map<string, { from: string; term: string }>();
	const queue = [from];
	const seen = new Set([from]);
	for (let head = 0; head < queue.length; head++) {
		const cur = queue[head];
		if (cur === to) break;
		for (const edge of edges.get(cur) ?? []) {
			if (seen.has(edge.to)) continue;
			seen.add(edge.to);
			prev.set(edge.to, { from: cur, term: edge.term });
			queue.push(edge.to);
		}
	}
	if (!seen.has(to)) return null;
	const terms: string[] = [];
	for (let cur = to; cur !== from;) {
		const step = prev.get(cur);
		if (step == null) return null;
		terms.unshift(step.term);
		cur = step.from;
	}
	return terms;
}

//#endregion

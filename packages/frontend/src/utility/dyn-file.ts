/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場のファイル（*.mechdyn.json）の読み書き（Mech-Misskey で追加）。
// 大きさ → JSON → 型 → 版 → 数の順に見て、新しいオブジェクトに写す（知らない項目は落とす）

import { DYN_LIMITS } from '@/utility/dyn-model.js';
import { isConvexCcw, polygonProps, shapeHalfThickness } from '@/utility/dyn-geometry.js';
import type { DynAnchor, DynBody, DynDoc, DynForce, DynPin, DynRod, DynShape, DynSpring, Vec } from '@/utility/dyn-model.js';

/** ファイルの大きさの上限 [byte] */
export const DYN_FILE_BYTES = 64 * 1024;
/** sessionStorage で工房に渡すときの鍵（添付の帯から開くとき） */
export const DYN_HANDOFF_KEY = 'mechDynHandoff';

/** version は新しい版で作られたファイル、limit は大きさか部品の数の上限を超えたもの、broken はそのほかの読めないもの */
export type DynReadResult = { ok: true; doc: DynDoc } | { ok: false; reason: 'broken' | 'version' | 'limit' };

const ID = /^[A-Za-z0-9_-]{1,16}$/;

class Broken extends Error {}

function obj(v: unknown): Record<string, unknown> {
	if (v == null || typeof v !== 'object' || Array.isArray(v)) throw new Broken();
	return v as Record<string, unknown>;
}

// -0 は JSON に書くと 0 になる。書いて読んでも同じ結果になるように、読むときに 0 にそろえる
function num(v: unknown, lo: number, hi: number): number {
	if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Broken();
	return v === 0 ? 0 : v;
}

function sym(v: unknown, max: number): number {
	return num(v, -max, max);
}

function bool(v: unknown): boolean {
	if (typeof v !== 'boolean') throw new Broken();
	return v;
}

function list(v: unknown): unknown[] {
	if (!Array.isArray(v)) throw new Broken();
	return v;
}

function readShape(raw: unknown): DynShape {
	const L = DYN_LIMITS;
	const o = obj(raw);
	switch (o.kind) {
		case 'circle': return { kind: 'circle', r: num(o.r, L.size[0], L.size[1]) };
		case 'box': return { kind: 'box', w: num(o.w, L.size[0], L.size[1]), h: num(o.h, L.size[0], L.size[1]) };
		case 'poly': {
			const src = list(o.pts);
			if (src.length < 3 || src.length > L.vertices) throw new Broken();
			const pts = src.map((p): Vec => {
				const q = list(p);
				if (q.length !== 2) throw new Broken();
				return [sym(q[0], L.size[1]), sym(q[1], L.size[1])];
			});
			let size = 0;
			for (let i = 0; i < pts.length; i++) {
				size = Math.max(size, Math.abs(pts[i][0]), Math.abs(pts[i][1]));
				for (let j = 0; j < i; j++) {
					const dx = pts[i][0] - pts[j][0];
					const dy = pts[i][1] - pts[j][1];
					// 頂点の重なり
					if (dx * dx + dy * dy < 1e-8) throw new Broken();
				}
			}
			if (!isConvexCcw(pts)) throw new Broken();
			const { x, y } = polygonProps(pts);
			const shape: DynShape = { kind: 'poly', pts };
			// 重心は原点（画面が作ったものは丸めの分だけずれる）。細すぎる形は慣性モーメントと当たり判定が荒れるので断る
			if (!(shapeHalfThickness(shape) >= L.size[0] / 4) || Math.abs(x) > 1e-6 * size || Math.abs(y) > 1e-6 * size) throw new Broken();
			return shape;
		}
		default: throw new Broken();
	}
}

/** ファイルに書いて読み直せる形か。画面で形を作るときと寸法を変えるときも、これで確かめる */
export function isReadableShape(shape: DynShape): boolean {
	try {
		readShape(shape);
		return true;
	} catch (err) {
		if (err instanceof Broken) return false;
		throw err;
	}
}

function readAll(raw: Record<string, unknown>): DynDoc {
	const L = DYN_LIMITS;
	if (typeof raw.title !== 'string' || raw.title.length > L.title) throw new Broken();
	const ids = new Set<string>();
	const fresh = (id: unknown): string => {
		if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) throw new Broken();
		ids.add(id);
		return id;
	};

	const bodies = list(raw.bodies).map((v): DynBody => {
		const o = obj(v);
		const c = sym(o.c, 1.001);
		const s = sym(o.s, 1.001);
		// 向きの組の長さは 1（桁を減らして書いたファイルも読めるように、少しの丸めは許して直す）
		const len = Math.sqrt(c * c + s * s);
		if (Math.abs(len - 1) > 1e-3) throw new Broken();
		const exact = Math.abs(len - 1) <= 1e-15;
		const color = num(o.color, 0, 7);
		if (!Number.isInteger(color)) throw new Broken();
		return {
			id: fresh(o.id),
			shape: readShape(o.shape),
			x: sym(o.x, L.coord),
			y: sym(o.y, L.coord),
			c: exact ? c : c / len,
			s: exact ? s : s / len,
			vx: sym(o.vx, L.speed),
			vy: sym(o.vy, L.speed),
			w: sym(o.w, L.spin),
			m: num(o.m, L.mass[0], L.mass[1]),
			fixed: bool(o.fixed),
			mu: num(o.mu, 0, L.mu),
			e: num(o.e, 0, 1),
			color,
		};
	});

	const bodyIds = new Set(ids);
	const anchor = (v: unknown): DynAnchor => {
		const o = obj(v);
		if (o.body === null) return { body: null, x: sym(o.x, L.coord), y: sym(o.y, L.coord) };
		if (typeof o.body !== 'string' || !bodyIds.has(o.body)) throw new Broken();
		// 物体の外に張り出した点にも付けられる
		return { body: o.body, x: sym(o.x, L.size[1]), y: sym(o.y, L.size[1]) };
	};

	const springs = list(raw.springs).map((v): DynSpring => {
		const o = obj(v);
		return { id: fresh(o.id), a: anchor(o.a), b: anchor(o.b), k: num(o.k, 0, L.k), c: num(o.c, 0, L.c), L0: num(o.L0, L.length[0], L.length[1]) };
	});
	const rods = list(raw.rods).map((v): DynRod => {
		const o = obj(v);
		return { id: fresh(o.id), a: anchor(o.a), b: anchor(o.b), L: num(o.L, L.length[0], L.length[1]) };
	});
	const pins = list(raw.pins).map((v): DynPin => {
		const o = obj(v);
		const motor = o.motor === null ? null : obj(o.motor);
		return {
			id: fresh(o.id), a: anchor(o.a), b: anchor(o.b),
			motor: motor && { w: sym(motor.w, L.motorSpeed), T: num(motor.T, 0, L.torque) },
		};
	});
	const forces = list(raw.forces).map((v): DynForce => {
		const o = obj(v);
		if (typeof o.body !== 'string' || !bodyIds.has(o.body)) throw new Broken();
		return { id: fresh(o.id), body: o.body, x: sym(o.x, L.size[1]), y: sym(o.y, L.size[1]), fx: sym(o.fx, L.force), fy: sym(o.fy, L.force), follow: bool(o.follow) };
	});
	const g = list(raw.g);
	if (g.length !== 2) throw new Broken();
	return { type: 'mech-dynamics', version: 1, title: raw.title, g: [sym(g[0], L.gravity), sym(g[1], L.gravity)], bodies, springs, rods, pins, forces };
}

/** 部品の数が上限を超えているか */
function overCount(raw: Record<string, unknown>): boolean {
	const L = DYN_LIMITS;
	const n = (v: unknown): number => Array.isArray(v) ? v.length : 0;
	if (n(raw.bodies) > L.bodies || n(raw.springs) > L.springs || n(raw.rods) + n(raw.pins) > L.joints || n(raw.forces) > L.forces) return true;
	return Array.isArray(raw.pins) && raw.pins.filter(p => p != null && typeof p === 'object' && p.motor != null).length > L.motors;
}

/** 中身を確かめて、新しいオブジェクトに写す */
export function validateDyn(raw: unknown): DynReadResult {
	try {
		const o = obj(raw);
		if (o.type !== 'mech-dynamics' || typeof o.version !== 'number' || !Number.isInteger(o.version) || o.version < 1) return { ok: false, reason: 'broken' };
		if (o.version > 1) return { ok: false, reason: 'version' };
		if (overCount(o)) return { ok: false, reason: 'limit' };
		return { ok: true, doc: readAll(o) };
	} catch (err) {
		if (err instanceof Broken) return { ok: false, reason: 'broken' };
		throw err;
	}
}

/** ファイルの中身（文字列）から読む */
export function parseDyn(json: string): DynReadResult {
	// 1 文字は 1 byte 以上なので、長すぎるものは数えずに断る
	if (json.length > DYN_FILE_BYTES || new TextEncoder().encode(json).length > DYN_FILE_BYTES) return { ok: false, reason: 'limit' };
	let raw: unknown;
	try {
		// ほかのソフトが付けた BOM は読み飛ばす
		raw = JSON.parse(json.replace(/^\uFEFF/, ''));
	} catch {
		return { ok: false, reason: 'broken' };
	}
	return validateDyn(raw);
}

/** 保存する文字列にする。数は丸めないので、読み直しても同じ動きになる */
export function serializeDyn(doc: DynDoc): string {
	const anchor = (a: DynAnchor): DynAnchor => ({ body: a.body, x: a.x, y: a.y });
	const shape = (s: DynShape): DynShape => {
		switch (s.kind) {
			case 'circle': return { kind: 'circle', r: s.r };
			case 'box': return { kind: 'box', w: s.w, h: s.h };
			case 'poly': return { kind: 'poly', pts: s.pts.map(([x, y]): Vec => [x, y]) };
		}
	};
	const out: DynDoc = {
		type: 'mech-dynamics', version: 1, title: doc.title, g: [doc.g[0], doc.g[1]],
		bodies: doc.bodies.map(b => ({ id: b.id, shape: shape(b.shape), x: b.x, y: b.y, c: b.c, s: b.s, vx: b.vx, vy: b.vy, w: b.w, m: b.m, fixed: b.fixed, mu: b.mu, e: b.e, color: b.color })),
		springs: doc.springs.map(v => ({ id: v.id, a: anchor(v.a), b: anchor(v.b), k: v.k, c: v.c, L0: v.L0 })),
		rods: doc.rods.map(v => ({ id: v.id, a: anchor(v.a), b: anchor(v.b), L: v.L })),
		pins: doc.pins.map(v => ({ id: v.id, a: anchor(v.a), b: anchor(v.b), motor: v.motor && { w: v.motor.w, T: v.motor.T } })),
		forces: doc.forces.map(v => ({ id: v.id, body: v.body, x: v.x, y: v.y, fx: v.fx, fy: v.fy, follow: v.follow })),
	};
	return JSON.stringify(out);
}

/** 保存・共有する文字列。読み直せない中身（大きすぎる・値が範囲の外）なら null */
export function exportDyn(doc: DynDoc): string | null {
	const json = serializeDyn(doc);
	return parseDyn(json).ok ? json : null;
}

export function emptyDyn(): DynDoc {
	return { type: 'mech-dynamics', version: 1, title: '', g: [0, -9.8], bodies: [], springs: [], rods: [], pins: [], forces: [] };
}

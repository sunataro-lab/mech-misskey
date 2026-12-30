/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の条件と、その共有の形式（*.mechcae3.json。Mech-Misskey で追加）。
// STL は中に入れず、SHA-256 と大きさ・名前で指す。JSON に書かれたアドレスは読まない（知らない項目は捨てる）。
// 面は「もとのファイルの三角形の番号と、広げる角度」で持つので、STL が同じならいつも同じ面になる

import { materialProblem } from '@/utility/cae-model.js';
import type { CaeMaterial } from '@/utility/cae-model.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { CAE3_UNITS } from '@/utility/cae3/shape.js';
import type { Cae3Face, Cae3Unit, Vec3 } from '@/utility/cae3/shape.js';

export { CAE3_FILE_SUFFIX, isCae3File } from '@/utility/cae3/file.js';

/** all = 完全固定、normal = 面に垂直な向きだけ固定 */
export type Cae3Support = { face: Cae3Face; fix: 'all' | 'normal' };

export type Cae3Load =
	/** 面全体にかかる合計の力 [N]。面積で一様に分ける */
	| { kind: 'force'; face: Cae3Face; f: Vec3 }
	/** 圧力 [MPa]。面を押す向きが正 */
	| { kind: 'pressure'; face: Cae3Face; p: number };

export const CAE3_QUANTITIES = ['mises', 'principal', 'disp'] as const;

/** 色で見る量。ミーゼス応力・最大主応力・変位の大きさ */
export type Cae3Quantity = typeof CAE3_QUANTITIES[number];

export type Cae3Model = {
	type: 'mech-cae3';
	version: 1;
	unit: Cae3Unit;
	/** 解析する STL。大きさは [byte] */
	stl: { sha256: string; bytes: number; name: string };
	/** 等方の材料（2 次元の CAE と同じ表と範囲） */
	material: CaeMaterial;
	supports: Cae3Support[];
	loads: Cae3Load[];
	/** 重力などの加速度 [m/s²]。この向きに力がかかる。無ければ null */
	gravity: Vec3 | null;
	/** 要素の数のめやす */
	cells: number;
	/** 見ていた量と、見ていた向き（物から目へ向かう向きと、画面の上の向き。どちらも単位ベクトル） */
	view: { quantity: Cae3Quantity; dir: Vec3; up: Vec3 };
};

/** この版が読める version の最大。これより大きければ、新しい版で作られたファイル */
export const CAE3_VERSION_MAX = 1;

function record(v: unknown): Record<string, unknown> | null {
	return typeof v === 'object' && v != null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

function num(v: unknown, lo: number, hi: number): number | null {
	return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
}

function text(v: unknown, max: number): string {
	return typeof v === 'string' ? Array.from(v).slice(0, max).join('') : '';
}

function vec(v: unknown, limit: number): Vec3 | null {
	if (!Array.isArray(v) || v.length !== 3) return null;
	const out = v.map(x => num(x, -limit, limit));
	return out.every(x => x != null) ? out as Vec3 : null;
}

function unitVec(v: unknown): Vec3 | null {
	const a = vec(v, 1.001);
	return a != null && Math.abs(Math.hypot(...a) - 1) < 1e-3 ? a : null;
}

function readFace(v: unknown): Cae3Face | null {
	const o = record(v);
	const tri = num(o?.tri, 0, CAE3_LIMITS.triangles - 1);
	const angle = num(o?.angle, CAE3_LIMITS.angleMin, CAE3_LIMITS.angleMax);
	return tri == null || angle == null || !Number.isInteger(tri) ? null : { tri, angle };
}

function readMaterial(v: unknown): CaeMaterial | null {
	const o = record(v);
	if (o == null) return null;
	const { E, nu, rho, alpha, sy } = o;
	if (typeof E !== 'number' || typeof nu !== 'number' || typeof rho !== 'number' || typeof alpha !== 'number' || typeof sy !== 'number') return null;
	const m: CaeMaterial = { name: text(o.name, CAE3_LIMITS.materialName), E, nu, rho, alpha, sy };
	return materialProblem(m) == null ? m : null;
}

/** 新しい版の Mech-Misskey で作られたファイルか（壊れたファイルと分けて知らせる） */
export function isNewerCae3Model(v: unknown): boolean {
	const o = record(v);
	return o != null && o.type === 'mech-cae3' && typeof o.version === 'number' && Number.isInteger(o.version) && o.version > CAE3_VERSION_MAX;
}

/** 読み込んだ JSON を確かめて形にする。だめなら null（知らない項目は捨て、範囲の外の数は断る） */
export function validateCae3Model(v: unknown): Cae3Model | null {
	const o = record(v);
	if (o == null || o.type !== 'mech-cae3' || o.version !== 1) return null;
	const L = CAE3_LIMITS;
	if (typeof o.unit !== 'string' || !Object.hasOwn(CAE3_UNITS, o.unit)) return null;
	const stl = record(o.stl);
	const bytes = num(stl?.bytes, 1, L.stlBytes);
	if (stl == null || typeof stl.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(stl.sha256) || bytes == null || !Number.isInteger(bytes)) return null;
	const material = readMaterial(o.material);
	if (material == null || !Array.isArray(o.supports) || !Array.isArray(o.loads) || o.supports.length + o.loads.length > L.faces) return null;
	const supports: Cae3Support[] = [];
	for (const e of o.supports) {
		const s = record(e);
		const face = readFace(s?.face);
		if (s == null || face == null || (s.fix !== 'all' && s.fix !== 'normal')) return null;
		supports.push({ face, fix: s.fix });
	}
	const loads: Cae3Load[] = [];
	for (const e of o.loads) {
		const l = record(e);
		const face = readFace(l?.face);
		if (l == null || face == null) return null;
		if (l.kind === 'force') {
			const f = vec(l.f, L.force);
			if (f == null) return null;
			loads.push({ kind: 'force', face, f });
		} else if (l.kind === 'pressure') {
			const p = num(l.p, -L.pressure, L.pressure);
			if (p == null) return null;
			loads.push({ kind: 'pressure', face, p });
		} else {
			return null;
		}
	}
	const gravity = o.gravity == null ? null : vec(o.gravity, L.accel);
	if (o.gravity != null && gravity == null) return null;
	const cells = num(o.cells, L.cellsMin, L.cellsMax);
	if (cells == null || !Number.isInteger(cells)) return null;
	const view = record(o.view);
	const quantity = CAE3_QUANTITIES.find(q => q === view?.quantity);
	const dir = unitVec(view?.dir);
	const up = unitVec(view?.up);
	if (quantity == null || dir == null || up == null) return null;
	return {
		type: 'mech-cae3', version: 1, unit: o.unit as Cae3Unit,
		stl: { sha256: stl.sha256, bytes, name: text(stl.name, L.stlName) },
		material, supports, loads, gravity, cells, view: { quantity, dir, up },
	};
}

export type Cae3Parsed = { ok: true; model: Cae3Model } | { ok: false; code: 'tooLarge' | 'newer' | 'broken' };

/** ファイルの中身（バイト列）を読む */
export function parseCae3File(buffer: ArrayBuffer): Cae3Parsed {
	if (buffer.byteLength > CAE3_LIMITS.fileBytes) return { ok: false, code: 'tooLarge' };
	let json: unknown;
	try {
		json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
	} catch {
		return { ok: false, code: 'broken' };
	}
	const model = validateCae3Model(json);
	if (model != null) return { ok: true, model };
	return { ok: false, code: isNewerCae3Model(json) ? 'newer' : 'broken' };
}

/** 保存する JSON の文字列。読み直せない中身（範囲の外など）や、大きすぎるものなら null */
export function serializeCae3Model(model: Cae3Model): string | null {
	const checked = validateCae3Model(model);
	if (checked == null) return null;
	const json = JSON.stringify(checked);
	return new TextEncoder().encode(json).length <= CAE3_LIMITS.fileBytes ? json : null;
}

/** この条件が指している STL か（大きさと SHA-256 で見る。名前は見ない） */
export function isSameStl(model: Pick<Cae3Model, 'stl'>, file: { sha256: string; bytes: number }): boolean {
	return model.stl.bytes === file.bytes && model.stl.sha256 === file.sha256;
}

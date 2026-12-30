/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の画面の文（Mech-Misskey で追加）: 失敗の理由、面と条件の呼び名

import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { fmt } from '@/utility/mech-expr.js';
import type { Cae3Condition, Cae3FaceInfo } from '@/utility/cae3/faces.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import type { Cae3Parsed } from '@/utility/cae3/model.js';
import { StlTooManyTrianglesError } from '@/utility/cae3/read-stl.js';
import type { Cae3ErrorCode, Cae3Failure, Cae3Success } from '@/utility/cae3/run.js';
import type { Cae3ShapeProblem, Vec3 } from '@/utility/cae3/shape.js';
import { StlFormatError, StlTooLargeError } from '@/utility/stl.js';

/** 1 文に並べる場所の数 */
const PLACES = 3;

/** 場所や力の 3 つの成分。ほかの成分より桁違いに小さい値は、丸めの誤差とみて 0 と書く。applied（かけた力の大きさ）を渡せば、それより桁違いに小さい値も 0 と書く */
export function pointText(p: Vec3, applied = 0): string {
	const small = Math.max(1e-6 * Math.max(...p.map(Math.abs)), 1e-5 * applied);
	return `(${p.map(x => fmt(Math.abs(x) < small ? 0 : x, 3)).join(', ')})`;
}

/** 平らな面や力の向き。軸にそろっていれば +X のように、そうでなければ単位ベクトルで書く */
export function directionText(n: Vec3): string {
	const axis = n.findIndex(x => Math.abs(x) > 0.9999);
	return axis >= 0 ? `${n[axis] > 0 ? '+' : '−'}${'XYZ'[axis]}` : `(${n.map(x => (Math.round(x * 100) / 100 + 0).toString()).join(', ')})`;
}

export function faceText(info: Cae3FaceInfo): string {
	if (info.tris.length === 0) return i18n.ts._mech._cae3.faceMissing;
	const at = { area: fmt(info.area, 3), at: pointText(info.center) };
	return info.normal != null ? i18n.tsx._mech._cae3.faceFlat({ ...at, dir: directionText(info.normal) }) : i18n.tsx._mech._cae3.faceCurved(at);
}

export function conditionName(c: Cae3Condition): string {
	if (c.kind === 'support') return i18n.ts._mech._cae3.fix[c.support.fix];
	return c.load.kind === 'force' ? i18n.ts._mech._cae3.force : i18n.ts._mech._cae3.pressure;
}

/** 欄の読み上げの名前。単位が無ければ名前だけ */
export function fieldName(name: string, unit: string): string {
	return unit === '' ? name : i18n.tsx._mech._cae3.fieldUnit({ name, unit });
}

export function forceFieldName(axis: 'x' | 'y' | 'z'): string {
	return fieldName(i18n.tsx._mech._cae3.forceAxis({ axis }), 'N');
}

//#region 失敗の理由

const SHAPE: Record<Cae3ShapeProblem['code'], (p: Cae3ShapeProblem) => string> = {
	empty: () => i18n.ts._mech._cae3._shape.empty,
	size: () => i18n.tsx._mech._cae3._shape.size({ min: fmt(CAE3_LIMITS.sizeMin), max: fmt(CAE3_LIMITS.sizeMax) }),
	open: p => i18n.tsx._mech._cae3._shape.open({ n: number(p.count) }),
	flipped: () => i18n.ts._mech._cae3._shape.flipped,
	intersect: p => i18n.tsx._mech._cae3._shape.intersect({ n: number(p.count) }),
	bodies: p => i18n.tsx._mech._cae3._shape.bodies({ n: number(p.count) }),
};

export const CAE3_SHAPE_CODES = Object.keys(SHAPE) as Cae3ShapeProblem['code'][];

/** 解析できない形の理由と、その場所 */
export function shapeProblemText(p: Cae3ShapeProblem): string {
	const text = SHAPE[p.code](p);
	if (p.at.length === 0) return text;
	return `${text}\n${i18n.tsx._mech._cae3._shape.places({ list: p.at.slice(0, PLACES).map(at => pointText(at)).join(', ') + (p.count > PLACES ? ', …' : '') })}`;
}

const ERRORS: Record<Cae3ErrorCode, (f: Cae3Failure) => string> = {
	shape: f => (f.detail != null ? shapeProblemText(f.detail) : i18n.ts._mech._cae3._error.shape),
	overlap: () => i18n.ts._mech._cae3._error.overlap,
	tooSlender: () => i18n.ts._mech._cae3._error.tooSlender,
	memory: () => i18n.ts._mech._cae3._error.memory,
	tooMany: () => i18n.ts._mech._cae3._error.tooMany,
	material: () => i18n.ts._mech._cae3._error.material,
	faceMissing: () => i18n.ts._mech._cae3._error.faceMissing,
	noSupport: () => i18n.ts._mech._cae3._error.noSupport,
	noLoad: () => i18n.ts._mech._cae3._error.noLoad,
	free: f => [i18n.ts._mech._cae3._error.free, ...(f.motions ?? []).flatMap(m => [
		...(m.translation.some(x => x !== 0) ? [i18n.tsx._mech._cae3._error.freeMove({ dir: directionText(m.translation) })] : []),
		...(m.rotation.some(x => x !== 0) ? [i18n.tsx._mech._cae3._error.freeTurn({ at: pointText(m.center), dir: directionText(m.rotation) })] : []),
	])].join('\n'),
	notConverged: () => i18n.ts._mech._cae3._error.notConverged,
	failed: () => i18n.ts._mech._cae3._error.failed,
	timeout: () => i18n.tsx._mech._cae3._error.timeout({ s: CAE3_LIMITS.timeout / 1000 }),
	cancelled: () => i18n.ts._mech._cae3._error.cancelled,
	unsupported: () => i18n.ts._mech._cae3._error.unsupported,
};

export const CAE3_ERROR_CODES = Object.keys(ERRORS) as Cae3ErrorCode[];

export function cae3ErrorText(f: Cae3Failure): string {
	return ERRORS[f.code](f);
}

const STOPS: Record<NonNullable<Cae3Success['stop']>, () => string> = {
	timeout: () => i18n.tsx._mech._cae3._stop.timeout({ s: CAE3_LIMITS.timeout / 1000 }),
	cancelled: () => i18n.ts._mech._cae3._stop.cancelled,
	notConverged: () => i18n.ts._mech._cae3._stop.notConverged,
	memory: () => i18n.ts._mech._cae3._stop.memory,
	failed: () => i18n.ts._mech._cae3._stop.failed,
};

export const CAE3_STOP_CODES = Object.keys(STOPS) as NonNullable<Cae3Success['stop']>[];

/** 粗い格子の結果で終わった理由 */
export function cae3StopText(stop: NonNullable<Cae3Success['stop']>): string {
	return STOPS[stop]();
}

/** STL を読めなかった理由。ファイルを取れなかったときもここに来る */
export function stlErrorText(err: unknown): string {
	if (err instanceof StlTooLargeError) return i18n.tsx._mech._cae3._file.tooLarge({ max: bytes(CAE3_LIMITS.stlBytes) });
	if (err instanceof StlTooManyTrianglesError) return i18n.tsx._mech._cae3._file.tooManyTriangles({ n: number(err.triangles), max: number(CAE3_LIMITS.triangles) });
	if (err instanceof StlFormatError) return i18n.ts._mech._cae3._file.badStl;
	return i18n.ts._mech._model.loadFailed;
}

/** 条件のファイルを読めなかった理由 */
export function modelErrorText(code: Extract<Cae3Parsed, { ok: false }>['code']): string {
	switch (code) {
		case 'tooLarge': return i18n.tsx._mech._caeFile.tooLarge({ max: bytes(CAE3_LIMITS.fileBytes) });
		case 'newer': return i18n.ts._mech._caeFile.newer;
		case 'broken': return i18n.ts._mech._caeFile.loadFailed;
	}
}

//#endregion

/** 数の欄の値。数でない（空を含む）か範囲の外なら null */
export function readNumber(v: unknown, lo: number, hi: number): number | null {
	if (v == null || (typeof v === 'string' && v.trim() === '')) return null;
	const n = Number(v);
	return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

/** 範囲の外の値を入れたときの文 */
export function rangeText(name: string, lo: number, hi: number, unit: string): string {
	return i18n.tsx._mech._cae3.valueRange({ name, min: fmt(lo), max: fmt(hi), unit });
}

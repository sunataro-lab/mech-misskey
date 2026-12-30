/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の共有の形式（*.mechcae3.json）の読み書き（Mech-Misskey で追加）

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import { isCaeFile } from '@/utility/cae-file.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { isCae3File, isNewerCae3Model, isSameStl, parseCae3File, serializeCae3Model, validateCae3Model } from '@/utility/cae3/model.js';
import type { Cae3Model } from '@/utility/cae3/model.js';

const sha = '0123456789abcdef'.repeat(4);
const model = (): Cae3Model => ({
	type: 'mech-cae3', version: 1, unit: 'mm',
	stl: { sha256: sha, bytes: 684, name: 'ブラケット.stl' },
	material: { ...CAE_MATERIALS.al },
	supports: [{ face: { tri: 0, angle: 20 }, fix: 'all' }, { face: { tri: 4, angle: 20 }, fix: 'normal' }],
	loads: [{ kind: 'force', face: { tri: 2, angle: 0.1 }, f: [0, 0, -100] }, { kind: 'pressure', face: { tri: 3, angle: 80 }, p: 1.5 }],
	gravity: [0, 0, -9.81],
	cells: CAE3_LIMITS.cellsDefault,
	view: { quantity: 'mises', dir: [0, -1, 0], up: [0, 0, 1] },
});
const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
/** 深い所の 1 か所だけを変えたもの */
const change = (path: string, value: unknown) => {
	const m = JSON.parse(JSON.stringify(model())) as Record<string, unknown>;
	const keys = path.split('.');
	let o = m;
	for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
	o[keys[keys.length - 1]] = value;
	return m;
};

test('ファイルの見分け。2 次元の CAE のファイルとは混ざらない', () => {
	for (const type of ['application/json', 'text/plain', 'application/octet-stream', '']) expect(isCae3File({ type, name: 'A.MechCAE3.json' })).toBe(true);
	expect(isCae3File({ type: 'image/png', name: 'a.mechcae3.json' })).toBe(false);
	expect(isCae3File({ type: 'application/json', name: 'a.mechcae.json' })).toBe(false);
	expect(isCaeFile({ type: 'application/json', name: 'a.mechcae3.json' })).toBe(false);
});

test('書いて読むと同じ中身になる', () => {
	const json = serializeCae3Model(model())!;
	expect(parseCae3File(bytes(json))).toEqual({ ok: true, model: model() });
	const none = { ...model(), gravity: null };
	expect(parseCae3File(bytes(serializeCae3Model(none)!))).toEqual({ ok: true, model: none });
});

test('知らない項目は捨てる（アドレスも残らない）', () => {
	const m = change('stl.url', 'https://example.com/a.stl');
	m.extra = 1;
	(m.view as Record<string, unknown>).zoom = 2;
	((m.supports as Record<string, unknown>[])[0]).note = 'x';
	expect(validateCae3Model(m)).toEqual(model());
	const proto = JSON.parse(JSON.stringify(model()).replace('{', '{"__proto__":{"gravity":[1,1,1]},')) as unknown;
	expect(validateCae3Model(proto)).toEqual(model());
});

describe('範囲の外・形の違うものは断る', () => {
	const L = CAE3_LIMITS;
	const bad: [string, unknown][] = [
		['type', 'mech-cae'], ['version', 0], ['version', '1'], ['unit', 'ft'], ['unit', 'toString'], ['unit', null],
		['stl.sha256', sha.toUpperCase()], ['stl.sha256', sha.slice(1)], ['stl.sha256', `${sha}\n`], ['stl.bytes', 0], ['stl.bytes', 1.5], ['stl.bytes', L.stlBytes + 1], ['stl', null],
		['material.E', 0], ['material.nu', 0.5], ['material.rho', '7850'], ['material.sy', 1e5], ['material', []],
		['supports', {}], ['supports.0.fix', 'x'], ['supports.0.face.tri', -1], ['supports.0.face.tri', 1.5], ['supports.0.face.tri', L.triangles], ['supports.0.face.angle', 0.09], ['supports.0.face.angle', 80.1], ['supports.0.face', null], ['supports.0', null],
		['loads', null], ['loads.0.kind', 'moment'], ['loads.0.f', [0, 0]], ['loads.0.f', [0, 0, 1.1e9]], ['loads.0.f', [0, null, 0]], ['loads.1.p', 1.1e5], ['loads.1.p', null], ['loads.0', 1],
		['gravity', [0, 0]], ['gravity', [0, 0, 1.1e5]], ['gravity', 9.81],
		['cells', L.cellsMin - 1], ['cells', L.cellsMax + 1], ['cells', 1000.5],
		['view.quantity', 'safety'], ['view.dir', [0, 0, 0]], ['view.dir', [1, 1, 0]], ['view.up', null], ['view', null],
	];
	test.each(bad)('%s = %j', (path, value) => {
		expect(validateCae3Model(change(path, value))).toBeNull();
	});

	test('上限のちょうど内側は読める', () => {
		for (const [path, value] of [['supports.0.face.tri', L.triangles - 1], ['supports.0.face.angle', L.angleMin], ['supports.0.face.angle', L.angleMax], ['loads.0.f', [0, 0, 1e9]], ['cells', L.cellsMin], ['cells', L.cellsMax], ['stl.bytes', L.stlBytes]] as [string, unknown][]) {
			expect(validateCae3Model(change(path, value))).not.toBeNull();
		}
	});

	test('面の数は、支えと荷重を合わせて 32 まで', () => {
		const s = model().supports[0];
		const load = model().loads[0];
		const make = (n: number) => ({ ...model(), supports: Array.from({ length: 16 }, () => s), loads: Array.from({ length: n }, () => load) });
		expect(validateCae3Model(make(16))).not.toBeNull();
		expect(validateCae3Model(make(17))).toBeNull();
	});

	test('長い名前は切り、文字を割らない', () => {
		const m = validateCae3Model(change('stl.name', '😀'.repeat(300)))!;
		expect(m.stl.name).toBe('😀'.repeat(L.stlName));
		expect(validateCae3Model(change('material.name', 'あ'.repeat(50)))!.material.name).toBe('あ'.repeat(L.materialName));
		expect(validateCae3Model(change('stl.name', 5))!.stl.name).toBe('');
	});
});

test('壊れたファイル・新しい版・大きすぎるファイルを分けて返す', () => {
	expect(parseCae3File(bytes('{'))).toEqual({ ok: false, code: 'broken' });
	expect(parseCae3File(bytes('null'))).toEqual({ ok: false, code: 'broken' });
	expect(parseCae3File(Uint8Array.from([0xff, 0xfe]).buffer)).toEqual({ ok: false, code: 'broken' });
	expect(parseCae3File(bytes(JSON.stringify({ ...model(), version: 2 })))).toEqual({ ok: false, code: 'newer' });
	expect(isNewerCae3Model({ type: 'mech-cae', version: 9 })).toBe(false);
	expect(isNewerCae3Model({ type: 'mech-cae3', version: 1.5 })).toBe(false);
	const json = JSON.stringify(model());
	const pad = (n: number) => bytes(json + ' '.repeat(n - new TextEncoder().encode(json).length));
	expect(parseCae3File(pad(CAE3_LIMITS.fileBytes)).ok).toBe(true);
	expect(parseCae3File(pad(CAE3_LIMITS.fileBytes + 1))).toEqual({ ok: false, code: 'tooLarge' });
	expect(serializeCae3Model({ ...model(), cells: 0 })).toBeNull();
});

test('STL は、大きさと SHA-256 で見る', () => {
	expect(isSameStl(model(), { sha256: sha, bytes: 684 })).toBe(true);
	expect(isSameStl(model(), { sha256: sha, bytes: 685 })).toBe(false);
	expect(isSameStl(model(), { sha256: sha.replace('0', '1'), bytes: 684 })).toBe(false);
});

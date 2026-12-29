/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の工房の MFM の一覧（mech.7 で分野ごとに分け、組み立て器の形を足した）の試験

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, MFM_FIELDS, builderForm, buildMfm, exampleBody, filterCatalog } from '@/utility/mech-mfm-catalog.js';
import { parseAircraft, parseAtm, parseNozzle, parseOrbit, parseRocket, parseWing } from '@/utility/aerospace.js';
import { parseGroundtrack } from '@/utility/groundtrack.js';
import { parseReentry } from '@/utility/reentry.js';
import { parseAttitude } from '@/utility/attitude.js';
import { parseWindtri } from '@/utility/windtri.js';
import { parseWbal } from '@/utility/wbal.js';
import { parseTakeoff } from '@/utility/takeoff.js';
import { parseCfd } from '@/utility/cfd-cases.js';
import { parsePlace } from '@/utility/place.js';
import { parseC2d } from '@/utility/c2d.js';
import { parseDcmotor } from '@/utility/dcmotor.js';
import { parseStepper } from '@/utility/stepper.js';
import { parseInertia } from '@/utility/inertia.js';
import { readGcodeMfm } from '@/utility/gcode.js';
import { parseCutting } from '@/utility/cutting.js';
import { parseXbar } from '@/utility/xbar.js';
import { parseCpk } from '@/utility/cpk.js';
import { runDoe } from '@/utility/doe.js';
import { parseEngine, parseVehicle } from '@/utility/vehicle.js';
import { parseQuartercar } from '@/utility/quartercar.js';
import { parseTire } from '@/utility/tire.js';
import { parseWindturbine } from '@/utility/windturbine.js';
import { parseProp } from '@/utility/prop-bemt.js';
import { parseSpecspeed } from '@/utility/specspeed.js';
import { parseCircuit } from '@/utility/circuit.js';
import { parseShortFiber } from '@/utility/short-fiber.js';

const byName = (name: string) => {
	const e = MFM_CATALOG.find(x => x.name === name);
	if (e == null) throw new Error(`no ${name}`);
	return e;
};

/** locales/<lang>.yml の _mech._lab.mfm の下のキー（工房の一覧の名前） */
function labMfmKeys(lang: string): string[] {
	const lines = readFileSync(resolve(import.meta.dirname, `../../../../locales/${lang}.yml`), 'utf8').split('\n');
	const mech = lines.indexOf('_mech:');
	const lab = lines.indexOf('  _lab:', mech);
	const mfm = lines.indexOf('    mfm:', lab);
	const keys: string[] = [];
	for (let i = mfm + 1; i < lines.length && lines[i].startsWith('      '); i++) {
		const m = /^ {6}([A-Za-z0-9]+):/.exec(lines[i]);
		if (m != null) keys.push(m[1]);
	}
	return keys;
}

describe('MFM の一覧', () => {
	test('どの MFM にも工房の一覧の名前の文言がある（ja・en）', () => {
		for (const lang of ['ja-JP', 'en-US']) {
			const keys = labMfmKeys(lang);
			for (const e of MFM_CATALOG) expect(keys, `${lang} ${e.name}`).toContain(e.name);
		}
	});

	test('名前は重ならず、すべて MFM_TAGS にあり、上限の表にある独自の MFM を全部含む', () => {
		const names = MFM_CATALOG.map(e => e.name);
		expect(new Set(names).size).toBe(names.length);
		for (const n of names) expect(MFM_TAGS).toContain(n);
		for (const n of Object.keys(MECH_MFM_LIMITS)) expect(names).toContain(n);
		expect(names.length).toBe(103);
	});

	test('分野は決めたものだけで、どの分野にも 1 つ以上ある', () => {
		for (const e of MFM_CATALOG) expect(MFM_FIELDS).toContain(e.field);
		for (const f of MFM_FIELDS) expect(MFM_CATALOG.some(e => e.field === f)).toBe(true);
	});

	test('見本はどれも $[名前 中身] の形', () => {
		for (const e of MFM_CATALOG) expect(exampleBody(e)).not.toBeNull();
	});

	test('航空宇宙・CFD・制御・メカトロニクス・加工・品質工学（mech.7）・自動車・流体機械（2026.12.0-mech.8）・電気回路・不連続繊維の見本はそれぞれの読み取りで読める', () => {
		const parsers: Record<string, (s: string) => unknown> = {
			atm: parseAtm, orbit: parseOrbit, rocket: parseRocket, nozzle: parseNozzle, aircraft: parseAircraft, wing: parseWing,
			groundtrack: parseGroundtrack, reentry: parseReentry, attitude: parseAttitude, windtri: parseWindtri, wbal: parseWbal, takeoff: parseTakeoff,
			cfd: parseCfd, place: parsePlace, c2d: (src: string) => (parseC2d(src).kind === 'ok' ? src : null),
			dcmotor: (src: string) => (parseDcmotor(src).kind === 'ok' ? src : null), stepper: parseStepper, inertia: parseInertia,
			gcode: (src: string) => ('code' in readGcodeMfm(src) ? null : src), cutting: parseCutting,
			xbar: (src: string) => (parseXbar(src).kind === 'ok' ? src : null), cpk: (src: string) => (parseCpk(src).kind === 'ok' ? src : null),
			doe: (src: string) => ('code' in runDoe(src) ? null : src),
			engine: (src: string) => (parseEngine(src).kind === 'ok' ? src : null),
			vehicle: (src: string) => (parseVehicle(src).kind === 'ok' ? src : null),
			quartercar: (src: string) => (parseQuartercar(src).kind === 'ok' ? src : null),
			tire: (src: string) => (parseTire(src).kind === 'ok' ? src : null),
			windturbine: (src: string) => (parseWindturbine(src).kind === 'ok' ? src : null),
			prop: (src: string) => (parseProp(src).kind === 'ok' ? src : null),
			specspeed: (src: string) => (parseSpecspeed(src).kind === 'ok' ? src : null),
			circuit: (src: string) => (parseCircuit(src).kind === 'ok' ? src : null),
			shortfiber: parseShortFiber,
		};
		for (const [name, parse] of Object.entries(parsers)) {
			const body = exampleBody(byName(name));
			expect(body).not.toBeNull();
			expect(parse(body!), name).not.toBeNull();
		}
	});
});

describe('組み立て器の形', () => {
	test('数の引数だけの見本は形を返し、組・式を含む見本は null', () => {
		for (const n of ['atm', 'orbit', 'nozzle', 'aircraft', 'wing', 'vib', 'mohr']) expect(builderForm(byName(n)), n).not.toBeNull();
		// rocket は数の並び（isp=300,350）、step は式、countdown は日時なので組み立て器では扱わない
		for (const n of ['rocket', 'step', 'countdown']) expect(builderForm(byName(n)), n).toBeNull();
	});

	test('形から組み立て直すと見本と同じ MFM になる', () => {
		for (const n of ['orbit', 'nozzle', 'aircraft', 'wing', 'vib']) {
			const e = byName(n);
			const form = builderForm(e)!;
			expect(buildMfm(e.name, form)).toBe(e.example);
		}
	});

	test('先頭の語も残す', () => {
		const form = builderForm(byName('buckling'));
		// buckling は end=pinned が数ではないので null
		expect(form).toBeNull();
		const truss = builderForm(byName('truss'))!;
		expect(truss.word).toBe('warren');
		expect(buildMfm('truss', truss)).toBe(byName('truss').example);
	});
});

describe('絞り込み', () => {
	test('名前と表示の名前のどちらでも当たり、空なら全部', () => {
		const label = (e: { name: string }) => (e.name === 'wing' ? '翼の平面形' : e.name);
		expect(filterCatalog(MFM_CATALOG, '', label).length).toBe(MFM_CATALOG.length);
		expect(filterCatalog(MFM_CATALOG, '翼', label).map(e => e.name)).toEqual(['wing']);
		expect(filterCatalog(MFM_CATALOG, ' ORBIT ', label).map(e => e.name)).toEqual(['orbit']);
		expect(filterCatalog(MFM_CATALOG, 'zzz', label)).toEqual([]);
	});
});

describe('文言のキー', () => {
	// mech.14 で、下書きの文言に同じキーが 2 つあり、取りまとめで {n} の無い文が残って部品が落ちた。
	// i18n.tsx は {…} の無い文を作らず、i18n.ts は {…} をそのまま画面に出すので、どちらも ja-JP と en-US の両方で確かめる
	const LANGS = ['ja-JP', 'en-US'];

	/** _mech の下の「a.b.c → 文」。親の節は null */
	function mechStrings(lang: string): Map<string, string | null> {
		const lines = readFileSync(resolve(import.meta.dirname, `../../../../locales/${lang}.yml`), 'utf8').split('\n');
		const out = new Map<string, string | null>();
		const path: string[] = [];
		for (let i = lines.indexOf('_mech:') + 1; i < lines.length && !/^\S/.test(lines[i]); i++) {
			const m = /^( +)([^\s:#]+):(?: (.*))?$/.exec(lines[i]);
			if (m == null) continue;
			const depth = m[1].length / 2 - 1;
			path.length = depth;
			path[depth] = m[2].replace(/^"(.*)"$/, '$1');
			out.set(path.join('.'), m[3] == null || m[3] === '' ? null : m[3]);
		}
		return out;
	}

	const strings = LANGS.map(mechStrings);

	/** 文（葉）のキーを返す。.length などが後ろに付いていれば落とす。節なら null、どこにも無ければ undefined */
	function leafOf(path: string): string | null | undefined {
		const keys = path.split('.');
		for (let n = keys.length; n > 0; n--) {
			const key = keys.slice(0, n).join('.');
			const v = strings[0].get(key);
			if (v === undefined) continue;
			return v != null ? key : n === keys.length ? null : undefined;
		}
		return undefined;
	}

	/** ソースの中の _mech の文の使い方の誤り */
	function problemsOf(source: string): string[] {
		const bad: string[] = [];
		// <I18n :src="…"> は {…} のある文をそのまま受け取る
		const src = source.replace(/:src="i18n\.ts\.[\w.]+"/g, '');
		const check = (kind: string, path: string, direct: boolean) => {
			const leaf = leafOf(path);
			if (leaf === null) return;
			if (leaf === undefined) {
				// 別名のほうは、同じ名前のほかの変数かもしれないので見ない
				if (direct) bad.push(`${path}: 無いキー`);
				return;
			}
			strings.forEach((s, k) => {
				const v = s.get(leaf);
				if (v == null) bad.push(`${leaf}: ${LANGS[k]} に無い`);
				else if (/\{\w+\}/.test(v) !== (kind === 'tsx')) bad.push(`${leaf}: ${LANGS[k]} の文と i18n.${kind} が合わない`);
			});
		};
		for (const m of src.matchAll(/i18n\.(tsx?)\._mech\.(\w+(?:\.\w+)*)/g)) check(m[1], m[2], true);
		// const tsx = i18n.tsx._mech._stepper; のような別名も追う。同じ名前が何度も出たら、手前のいちばん近い宣言で読む
		const names = new Set([...src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*i18n\.tsx?\._mech\b/g)].map(m => m[1]));
		for (const name of names) {
			const decls = [...src.matchAll(new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*(?:i18n\\.(tsx?)\\._mech((?:\\.\\w+)*)\\s*;)?`, 'g'))];
			for (const m of src.matchAll(new RegExp(`(?<![\\w.$])${name}\\??\\.(\\w+(?:\\.\\w+)*)`, 'g'))) {
				const d = decls.findLast(x => x.index < m.index);
				if (d?.[1] == null) continue;
				check(d[1], [...d[2].split('.').slice(1), m[1]].join('.'), false);
			}
		}
		return bad;
	}

	test('誤った使い方を見つける', () => {
		const [arg, plain] = ['_stepper.range', '_stepper.noAcc'];
		expect(problemsOf(`i18n.tsx._mech.${arg}({}); i18n.ts._mech.${plain}; i18n.ts._mech._stepper[k]; i18n.ts._mech.${plain}.length`)).toEqual([]);
		expect(problemsOf(`i18n.ts._mech.${arg}`)).toHaveLength(2);
		expect(problemsOf(`i18n.tsx._mech.${plain}({})`)).toHaveLength(2);
		expect(problemsOf('i18n.ts._mech._stepper.noSuchKey')).toHaveLength(1);
		expect(problemsOf(`<I18n :src="i18n.ts._mech.${arg}">`)).toEqual([]);
		// 別名
		expect(problemsOf('const t = i18n.ts._mech._stepper; t.range')).toHaveLength(2);
		expect(problemsOf('const t = i18n.ts._mech._stepper; t.noAcc; function f() { const t = i18n.tsx._mech._stepper; t.range({}); }')).toEqual([]);
		expect(problemsOf('const t = i18n.tsx._mech._stepper; (open ? t.rangeOpen : t.noAcc)({})')).toHaveLength(2);
	});

	test('src のどこでも、引数のある文は i18n.tsx、無い文は i18n.ts で呼び、キーがある', () => {
		const root = resolve(import.meta.dirname, '../../src');
		const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => /\.(?:vue|ts)$/.test(f));
		const bad: string[] = [];
		let used = 0;
		for (const f of files) {
			const src = readFileSync(resolve(root, f), 'utf8');
			if (!src.includes('._mech')) continue;
			used++;
			bad.push(...problemsOf(src).map(p => `${f} ${p}`));
		}
		expect(used).toBeGreaterThan(100);
		expect([...new Set(bad)]).toEqual([]);
	});
});

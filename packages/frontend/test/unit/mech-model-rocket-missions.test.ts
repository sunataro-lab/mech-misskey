/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケットのお題が解けることと、リンクの文字の試験

import { describe, expect, test } from 'vitest';
import type { RocketDesign } from '@/utility/model-rocket.js';
import type { Launch, MissionRule, RocketMission } from '@/utility/model-rocket-missions.js';
import { CD_RANGE, DEFAULT_ROCKET, ENGINE_CLASSES, FIN_COUNTS, NOSE_SHAPES, ROCKET_PARAMS, ROCKET_PARAM_KEYS, buildRocket, snapRocket } from '@/utility/model-rocket.js';
import { ROCKET_FLIGHT, flyRocket } from '@/utility/model-rocket-flight.js';
import { ROCKET_LINK_LENGTH, decodeRocket, encodeRocket } from '@/utility/model-rocket-link.js';
import { ROCKET_MISSIONS, judgeMission, ruleMet } from '@/utility/model-rocket-missions.js';
import { readBests, readSolved } from '@/utility/model-rocket-records.js';

function launch(p: Partial<RocketDesign> = {}, dt?: number): Launch {
	const design = { ...DEFAULT_ROCKET, ...p };
	const build = buildRocket(design);
	if (typeof build === 'string') throw new Error(build);
	return { design, build, flight: flyRocket(build, { dt })! };
}

/** お題ごとの、★ が付く設計 */
const ANSWERS: Record<RocketMission['key'], Partial<RocketDesign>> = {
	exact: { ballast: 42, diameter: 30, finSpan: 42, delay: 3 },
	margin: { tilt: 0, diameter: 20, bodyLength: 180, noseLength: 40, finRoot: 25, finTip: 15, finSpan: 29, finSweep: 30, delay: 6 },
	small: { engine: 'A', tilt: 0, diameter: 20, bodyLength: 160, noseLength: 30, finRoot: 20, finTip: 10, finSpan: 25, finSweep: 20, delay: 5 },
	payload: { engine: 'C', tilt: 0, diameter: 40, ballast: 50, bodyLength: 150, noseLength: 40, finRoot: 25, finTip: 12, finSpan: 35, finSweep: 25, delay: 5 },
	landing: { tilt: 27, delay: 7 },
	eject: { engine: 'C', tilt: 0, ballast: 20, bodyLength: 400, delay: 6 },
};

describe('お題', () => {
	test('6 問あり、鍵は重ならない', () => {
		expect(ROCKET_MISSIONS).toHaveLength(6);
		expect(new Set(ROCKET_MISSIONS.map(m => m.key)).size).toBe(6);
	});

	test.each(ROCKET_MISSIONS.map(m => [m.key, m] as const))('%s は、見つけた設計で ★ になる。初めの設計では解けない', (key, mission) => {
		const design = { ...DEFAULT_ROCKET, ...ANSWERS[key] };
		// スライダーで作れる値
		expect(snapRocket(design)).toEqual(design);
		const l = launch(ANSWERS[key]);
		const r = judgeMission(mission, l);
		expect(r.rules.filter(x => !x.ok).map(x => x.rule.kind), JSON.stringify([l.flight.apogee.y, l.build.margin, l.flight.landing.x, l.flight.ejection?.speed])).toEqual([]);
		expect(r).toMatchObject({ solved: true, star: true });
		// 刻みを半分にしても合格のまま
		expect(judgeMission(mission, launch(ANSWERS[key], ROCKET_FLIGHT.dt / 2)).star).toBe(true);
		expect(judgeMission(mission, launch())).toMatchObject({ solved: false, star: false });
	});

	test('着地のお題は、初めの機体の傾きかエンジンだけを変えても解けない', () => {
		const mission = ROCKET_MISSIONS.find(m => m.key === 'landing')!;
		for (const engine of ENGINE_CLASSES) {
			for (let tilt = 0; tilt <= ROCKET_PARAMS.tilt.max; tilt++) expect(judgeMission(mission, launch({ engine, tilt })).solved, `${engine} ${tilt}`).toBe(false);
		}
	});

	test('抗力係数を自分で決めた打ち上げと、まっすぐ飛ばない機体は合格にしない', () => {
		const mission = ROCKET_MISSIONS[0];
		const l = launch({ ...ANSWERS.exact, cd: 0.6 });
		expect(ruleMet({ kind: 'cdEstimate' }, l)).toBe(false);
		expect(judgeMission(mission, l).solved).toBe(false);
		const bad = launch({ finSpan: 10 });
		for (const rule of [{ kind: 'heightMin', min: 0 }, { kind: 'heightNear', target: 5, within: 100 }, { kind: 'landNear', target: 0, within: 100 }, { kind: 'safe' }] as MissionRule[]) {
			expect(ruleMet(rule, bad)).toBe(false);
		}
	});

	test('★ は、条件を満たしているときだけ', () => {
		const mission = ROCKET_MISSIONS.find(m => m.key === 'eject')!;
		const l = launch({ ...ANSWERS.eject, engine: 'B' });
		const fake = { ...l, flight: { ...l.flight, ejection: { t: 5, x: 0, y: 200, speed: 0 } } };
		expect(ruleMet(mission.star, fake)).toBe(true);
		expect(judgeMission(mission, fake).star).toBe(false);
	});
});

const base = encodeRocket({ design: DEFAULT_ROCKET, mission: null });
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

describe('リンクの往復', () => {
	test('短く、URL にそのまま入る字だけ', () => {
		expect(base).toHaveLength(ROCKET_LINK_LENGTH);
		expect(ROCKET_LINK_LENGTH).toBeLessThanOrEqual(30);
		expect(encodeURIComponent(base)).toBe(base);
		expect(base[0]).toBe('1');
		expect(decodeRocket(base)).toEqual({ design: DEFAULT_ROCKET, mission: null });
	});

	test('ばらばらの設計 300 個と、範囲の両端', () => {
		let seed = 11;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		const make = (value: (r: { min: number; max: number }) => number, i: number): RocketDesign => snapRocket({
			...Object.fromEntries(ROCKET_PARAM_KEYS.map(k => [k, value(ROCKET_PARAMS[k])])),
			nose: NOSE_SHAPES[i % 3], finCount: FIN_COUNTS[i % 2], engine: ENGINE_CLASSES[Math.floor(i / 3) % 3],
			cd: i % 4 === 0 ? null : value(CD_RANGE),
		} as RocketDesign);
		const designs = [make(r => r.min, 1), make(r => r.max, 2), ...Array.from({ length: 300 }, (_, i) => make(r => r.min + (r.max - r.min) * rand(), i))];
		designs.forEach((design, i) => {
			const setup = { design, mission: i % 7 === 0 ? null : i % 7 - 1 };
			const src = encodeRocket(setup);
			expect(decodeRocket(src)).toEqual(setup);
			expect(encodeRocket(decodeRocket(src)!)).toBe(src);
			expect(typeof buildRocket(design)).toBe('object');
		});
	});
});

describe('細工したリンク', () => {
	test.each([
		['空', ''],
		['短い', base.slice(0, -1)],
		['長い', base + 'A'],
		['とても長い', base.repeat(5000)],
		['知らない版', '2' + base.slice(1)],
		['知らないお題', '1H' + base.slice(2)],
		['知らない形', '1AS' + base.slice(3)],
		['使わない字', base.slice(0, -1) + '%'],
		['改行', base + '\n'],
		['全角', base.slice(0, -1) + 'Ａ'],
		['__proto__', '__proto__'],
		['HTML', '<img src=x onerror=alert(1)>'.slice(0, ROCKET_LINK_LENGTH)],
	])('%s は読まない', (_, src) => {
		expect(decodeRocket(src)).toBeNull();
	});

	test('文字列でないものは読まない', () => {
		for (const v of [null, undefined, 1, [base], { toString: () => base }]) expect(decodeRocket(v)).toBeNull();
	});

	test('どの値も、範囲のいちばん上の 1 つ先を断る', () => {
		const order = ['diameter', 'bodyLength', 'noseLength', 'finRoot', 'finTip', 'finSpan', 'finSweep', 'ballast', 'delay', 'tilt'] as const;
		const tops = [...order.map(k => Math.round((ROCKET_PARAMS[k].max - ROCKET_PARAMS[k].min) / ROCKET_PARAMS[k].step)), Math.round((CD_RANGE.max - CD_RANGE.min) / CD_RANGE.step) + 1];
		tops.forEach((top, i) => {
			const put = (n: number) => base.slice(0, 3 + i * 2) + DIGITS[n >> 6] + DIGITS[n & 63] + base.slice(5 + i * 2);
			expect(decodeRocket(put(top)), `${i}`).not.toBeNull();
			expect(decodeRocket(put(top + 1)), `${i}`).toBeNull();
			expect(decodeRocket(put(4095)), `${i}`).toBeNull();
		});
	});
});

describe('端末の記録', () => {
	test('書いたとおりに読み、壊れた分だけ捨てる', () => {
		expect(readBests(JSON.stringify({ B: { value: 200, rocket: base }, A: { value: 90, rocket: base }, C: { value: -1, rocket: base }, D: 1 }))).toEqual({ B: { value: 200, rocket: base } });
		expect(readSolved('["eject","exact","exact","other",5]')).toEqual(['exact', 'eject']);
		for (const src of [null, '', '{', 'null', '5', '"x"', '[1]', '{"A":null}', '{"B":{"value":"1","rocket":"x"}}']) {
			expect(readBests(src)).toEqual({});
			expect(readSolved(src)).toEqual([]);
		}
	});
});

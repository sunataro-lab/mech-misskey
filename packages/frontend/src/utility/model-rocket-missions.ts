/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケット（/mech-rocket。Mech-Misskey で追加）のお題。解けることは test/unit/mech-model-rocket-missions.test.ts で確かめている

import type { EngineClass, RocketBuild, RocketDesign } from '@/utility/model-rocket.js';
import type { RocketFlight } from '@/utility/model-rocket-flight.js';

/** 条件。値は画面に出す単位（m・口径・m/s・mm・g・°） */
export type MissionRule =
	| { kind: 'engine'; engine: EngineClass }
	| { kind: 'marginMin'; min: number }
	| { kind: 'marginRange'; min: number; max: number }
	| { kind: 'heightMin'; min: number }
	| { kind: 'heightNear'; target: number; within: number }
	| { kind: 'landNear'; target: number; within: number }
	| { kind: 'ejectMax'; max: number }
	| { kind: 'diameterMin'; min: number }
	| { kind: 'ballastMin'; min: number }
	| { kind: 'tiltMin'; min: number }
	/** 抗力係数は、形からの見積もりを使う */
	| { kind: 'cdEstimate' }
	/** ランチャーを離れ、パラシュートで降りる */
	| { kind: 'safe' };

export type RocketMission = {
	key: 'exact' | 'margin' | 'small' | 'payload' | 'landing' | 'eject';
	rules: readonly MissionRule[];
	/** ★ の条件（rules に足す） */
	star: MissionRule;
};

const COMMON: readonly MissionRule[] = [{ kind: 'safe' }, { kind: 'cdEstimate' }];

/** 並びは、リンクの版の一部（model-rocket-link.ts）。足すときは後ろに */
export const ROCKET_MISSIONS: readonly RocketMission[] = [
	{ key: 'exact', rules: [{ kind: 'heightNear', target: 100, within: 5 }, { kind: 'marginMin', min: 1 }, { kind: 'engine', engine: 'B' }, ...COMMON], star: { kind: 'heightNear', target: 100, within: 1 } },
	{ key: 'margin', rules: [{ kind: 'heightMin', min: 270 }, { kind: 'marginRange', min: 1.4, max: 1.6 }, { kind: 'engine', engine: 'B' }, ...COMMON], star: { kind: 'heightMin', min: 310 } },
	{ key: 'small', rules: [{ kind: 'heightMin', min: 130 }, { kind: 'marginMin', min: 1 }, { kind: 'engine', engine: 'A' }, ...COMMON], star: { kind: 'heightMin', min: 150 } },
	{ key: 'payload', rules: [{ kind: 'heightMin', min: 200 }, { kind: 'diameterMin', min: 40 }, { kind: 'ballastMin', min: 50 }, { kind: 'marginMin', min: 1 }, { kind: 'engine', engine: 'C' }, ...COMMON], star: { kind: 'heightMin', min: 240 } },
	{ key: 'landing', rules: [{ kind: 'landNear', target: 200, within: 5 }, { kind: 'tiltMin', min: 15 }, { kind: 'marginMin', min: 1 }, { kind: 'engine', engine: 'B' }, ...COMMON], star: { kind: 'landNear', target: 200, within: 1 } },
	{ key: 'eject', rules: [{ kind: 'ejectMax', max: 5 }, { kind: 'heightMin', min: 300 }, { kind: 'marginMin', min: 1 }, { kind: 'engine', engine: 'C' }, ...COMMON], star: { kind: 'ejectMax', max: 1 } },
];

export type Launch = { design: RocketDesign; build: RocketBuild; flight: RocketFlight };

/** 画面に出す桁に丸める（出ている数字と合否が食い違わないように） */
const round = (v: number, digits: number) => Number(v.toFixed(digits));

export function ruleMet(rule: MissionRule, { design, build, flight }: Launch): boolean {
	const flown = flight.status === 'ok';
	switch (rule.kind) {
		case 'engine': return design.engine === rule.engine;
		case 'marginMin': return round(build.margin, 2) >= rule.min;
		case 'marginRange': return round(build.margin, 2) >= rule.min && round(build.margin, 2) <= rule.max;
		case 'heightMin': return flown && round(flight.apogee.y, 1) >= rule.min;
		case 'heightNear': return flown && Math.abs(round(flight.apogee.y, 1) - rule.target) <= rule.within;
		case 'landNear': return flown && Math.abs(round(flight.landing.x, 1) - rule.target) <= rule.within;
		case 'ejectMax': return flown && flight.ejection != null && round(flight.ejection.speed, 1) <= rule.max;
		case 'diameterMin': return design.diameter >= rule.min;
		case 'ballastMin': return design.ballast >= rule.min;
		case 'tiltMin': return design.tilt >= rule.min;
		case 'cdEstimate': return design.cd == null;
		case 'safe': return flown && !flight.crashed;
	}
}

export type MissionResult = { rules: { rule: MissionRule; ok: boolean }[]; solved: boolean; star: boolean };

export function judgeMission(mission: RocketMission, launch: Launch): MissionResult {
	const rules = mission.rules.map(rule => ({ rule, ok: ruleMet(rule, launch) }));
	const solved = rules.every(r => r.ok);
	return { rules, solved, star: solved && ruleMet(mission.star, launch) };
}

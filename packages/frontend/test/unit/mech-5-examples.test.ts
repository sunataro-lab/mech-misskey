/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.5 の MFM の見本（mech-lab のページと使い方のページの例）が読めて解けること、CAE の決まった形の読み方（Mech-Misskey で追加）

import { describe, expect, test } from 'vitest';
import { parseBeam, solveBeam } from '@/utility/beam.js';
import { mohr, parseMohr } from '@/utility/mohr.js';
import { parseTruss, solveTruss } from '@/utility/truss.js';
import { buckling, parseBuckling } from '@/utility/buckling.js';
import { computeFft, parseFft } from '@/utility/fft.js';
import { combineUncertainty, parseUncertainty } from '@/utility/uncertainty.js';
import { parseBridge } from '@/utility/strain-bridge.js';
import { CAE_PRESETS, parseCaeMfm, presetModel, readForce, readLength } from '@/utility/cae-presets.js';
import { checkGeometry, validateCaeModel } from '@/utility/cae-model.js';
import { runCae } from '@/utility/cae-run.js';
import { addHole, insertVertex, loadOf, nearestTarget, removeHole, removeVertex, setLoad, setSupport, supportOf } from '@/utility/cae-edit.js';

describe('mech.5 の見本', () => {
	test('はり・モール円・トラス・座屈', () => {
		const b = parseBeam('simple L=6 w=2 P=10@3');
		expect(b).not.toBeNull();
		expect(solveBeam(b!).maxMoment.v).toBeCloseTo(2 * 36 / 8 + 10 * 6 / 4, 6);
		const m = parseMohr('sx=80 sy=-20 txy=30');
		expect(m).not.toBeNull();
		expect(mohr(m!).s1).toBeCloseTo(30 + Math.hypot(50, 30), 6);
		const t = parseTruss('warren panels=4 span=12 h=3 P=10');
		expect(t).not.toBeNull();
		expect(solveTruss(t!).degree).toBe(0);
		const k = parseBuckling('L=1000 d=20 end=pinned');
		expect(k).not.toBeNull();
		expect(buckling(k!).formula).toBe('euler');
	});

	test('FFT・不確かさ・ブリッジ（MFM の斜体の * も読む）', () => {
		const f = parseFft('sin(2<i>pi</i>50*t)+0.5*sin(2*pi*120*t) fs=1000 n=1024');
		expect(f).not.toBeNull();
		const r = computeFft(f!);
		expect(r.peaks[0].f).toBeCloseTo(50, -1);
		const u = parseUncertainty('R=V/I V=5±0.01 I=0.1±0.001');
		expect(u).not.toBeNull();
		expect(combineUncertainty(u!).value).toBeCloseTo(50, 9);
		expect(parseBridge('half V=5 K=2.1 e=500')).not.toBeNull();
	});
});

describe('CAE の決まった形', () => {
	test('単位を読む', () => {
		expect(readForce('10kN')).toBe(1e4);
		expect(readForce('2.5MN')).toBe(2.5e6);
		expect(readForce('100')).toBe(100);
		expect(readForce('1e10')).toBeNull();
		expect(readLength('2cm')).toBe(20);
		expect(readLength('0.1m')).toBe(100);
		expect(readLength('-1')).toBeNull();
	});

	test('どの形も、既定の寸法で形が正しく、JSON として読み戻せる', () => {
		for (const name of CAE_PRESETS) {
			const p = parseCaeMfm(name);
			expect(p, name).not.toBeNull();
			expect(checkGeometry(p!.model), name).toBe('ok');
			expect(validateCaeModel(JSON.parse(JSON.stringify(p!.model))), name).not.toBeNull();
		}
	});

	test('書き方を読む・読めないものを断る', () => {
		const p = parseCaeMfm('plate-hole w=200 h=100 r=10 load=10kN mat=al t=2 mode=modal show=sx');
		expect(p?.analysis).toBe('modal');
		expect(p?.show).toBe('sx');
		expect(p?.model.material.name).toContain('A6061');
		expect(p?.model.thickness).toBe(2);
		expect(parseCaeMfm('穴あき板')?.preset).toBe('plate-hole');
		expect(parseCaeMfm('plate-hole foo=1')).toBeNull();
		expect(parseCaeMfm('constructor')).toBeNull();
		expect(parseCaeMfm('plate-hole mat=constructor')).toBeNull();
		expect(parseCaeMfm('plate-hole mat=toString')).toBeNull();
		expect(parseCaeMfm('plate-hole constructor=1')).toBeNull();
		expect(parseCaeMfm('plate-hole mode=eval')).toBeNull();
		// 穴が板からはみ出すと形にならない
		expect(parseCaeMfm('plate-hole w=100 h=20 r=15')).toBeNull();
		expect(parseCaeMfm('x'.repeat(301))).toBeNull();
	});

	test('MFM の見本は解けて、結果が力のつり合いを満たす', () => {
		const p = parseCaeMfm('plate-hole w=200 h=100 r=10 load=10kN');
		const r = runCae({ analysis: 'static', model: p!.model });
		expect(r.ok).toBe(true);
		if (!r.ok || r.analysis !== 'static') return;
		expect(r.field.reaction[0]).toBeCloseTo(-1e4, 0);
		expect(Math.abs(r.field.reaction[1])).toBeLessThan(1);
	});

	test('presetModel は範囲の外の寸法を断る', () => {
		expect(presetModel('cantilever', { l: 100, h: 0 }, 100)).toBeNull();
		expect(presetModel('notch', { w: 200, h: 60, d: 35, r: 4 }, 5e3)).toBeNull();
	});
});

describe('CAE の編集の操作', () => {
	const base = () => parseCaeMfm('plate-hole')!.model;

	test('頂点を足すと、後ろの辺と頂点の番号がずれる', () => {
		const m = insertVertex(base(), 0);
		expect(m.outline.length).toBe(5);
		expect(m.outline[1]).toEqual([100, 0]);
		// 左の辺（3）は 4 に、右の辺（1）は 2 に
		expect(supportOf(m, { kind: 'edge', i: 4 })).toBe('x');
		expect(loadOf(m, { kind: 'edge', i: 2 }).fx).toBe(1e4);
		expect(supportOf(m, { kind: 'vertex', i: 0 })).toBe('y');
		expect(checkGeometry(m)).toBe('ok');
	});

	test('頂点を消すと、後ろの辺の条件が消えて番号が戻る', () => {
		const m = removeVertex(insertVertex(base(), 0), 1);
		expect(m).toEqual(base());
		const t = removeVertex(base(), 0);
		expect(t.outline.length).toBe(3);
		expect(t.supports.some(s => s.target.kind === 'vertex')).toBe(false);
		expect(removeVertex(t, 0)).toBe(t);
	});

	test('穴・支え・荷重', () => {
		let m = addHole(base(), 40, 50, 5);
		m = setSupport(m, { kind: 'hole', i: 1 }, 'xy');
		m = removeHole(m, 0);
		expect(m.holes).toEqual([{ x: 40, y: 50, r: 5 }]);
		expect(supportOf(m, { kind: 'hole', i: 0 })).toBe('xy');
		m = setLoad(m, { kind: 'edge', i: 1 }, 0, 0);
		expect(m.loads.length).toBe(0);
		m = setLoad(m, { kind: 'edge', i: 1 }, 5, Infinity);
		expect(m.loads.length).toBe(0);
		m = setSupport(m, { kind: 'hole', i: 0 }, null);
		expect(m.supports.length).toBe(2);
	});

	test('近いものを選ぶ', () => {
		const m = base();
		expect(nearestTarget(m, 1, 1)).toEqual({ kind: 'vertex', i: 0 });
		expect(nearestTarget(m, 100, 2)).toEqual({ kind: 'edge', i: 0 });
		expect(nearestTarget(m, 111, 50)).toEqual({ kind: 'hole', i: 0 });
		expect(nearestTarget(m, 60, 50)).toBeNull();
	});
});

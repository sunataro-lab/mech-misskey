/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いて試すページ（/mech-sketch）の、絵のリンクと、風洞の格子と計算

import { describe, expect, test } from 'vitest';
import { createCfdRun, createFlowRun, infoOf, parseCfd, planCfd, wallFractions } from '@/utility/cfd-cases.js';
import type { CfdPlan, CfdRun } from '@/utility/cfd-cases.js';
import { appendHistory, emptyHistory, strouhal } from '@/utility/cfd-analysis.js';
import { SKETCH_HEIGHT, SKETCH_RES, placeSketch } from '@/utility/cfd-sketch-plan.js';
import { createSketchRun, insideSketch, planSketch, prepareSketch, validSketchFlow } from '@/utility/cfd-sketch.js';
import { BOARD_H, BOARD_W, PEN_WIDTHS, SKETCH_MAX_POINTS, strokesBox, toStroke, validStrokes } from '@/utility/sketch.js';
import type { Pt, Stroke } from '@/utility/sketch.js';
import { SKETCH_LINK_MAX, decodeSketch, encodeSketch } from '@/utility/sketch-link.js';
import { FLOW_SAMPLES, flowSample } from '@/utility/sketch-samples.js';

const ring = (cx: number, cy: number, r: number, n: number, from = 0, to = 360): Pt[] => Array.from({ length: n }, (_, i) => {
	const a = (from + (to - from) * i / n) * Math.PI / 180;
	return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const line = (width: Stroke['width'], ...points: Pt[]): Stroke => {
	const s = toStroke(points, width);
	if (s == null) throw new Error('no stroke');
	return s;
};

/** 疑似の乱数（毎回同じ） */
function random(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return s / 2147483648;
	};
}

describe('リンク', () => {
	test('作って読むと同じ絵と条件に戻る', () => {
		for (const k of FLOW_SAMPLES) {
			for (const re of SKETCH_RES) {
				const src = encodeSketch({ strokes: flowSample(k), re });
				expect(src).toMatch(/^[A-Za-z0-9_-]+$/);
				expect(decodeSketch(src)).toEqual({ strokes: flowSample(k), re });
			}
		}
	});

	test('離れた点・端の点・1 点だけの線も戻る', () => {
		const strokes: Stroke[] = [
			{ width: 4, points: [[0, 0], [BOARD_W, BOARD_H], [BOARD_W, 0], [209, 31], [240, 0], [208, 0]] },
			{ width: 14, points: [[7, 9]] },
			{ width: 0, points: [[10, 10], [200, 10], [10, 170]] },
		];
		expect(decodeSketch(encodeSketch({ strokes, re: 200 }))).toEqual({ strokes, re: 200 });
	});

	test('乱数の絵 200 枚が戻る', () => {
		const r = random(3);
		for (let n = 0; n < 200; n++) {
			const strokes = Array.from({ length: 1 + Math.floor(r() * 6) }, (): Stroke => {
				const width = [0, ...PEN_WIDTHS][Math.floor(r() * 4)] as Stroke['width'];
				return { width, points: Array.from({ length: (width === 0 ? 3 : 1) + Math.floor(r() * 20) }, (): Pt => [Math.floor(r() * (BOARD_W + 1)), Math.floor(r() * (BOARD_H + 1))]) };
			});
			expect(decodeSketch(encodeSketch({ strokes, re: 50 }))).toEqual({ strokes, re: 50 });
		}
	});

	test('長すぎる絵はリンクにしない。なめらかな線なら、点の上限の 400 個まで入る', () => {
		const far = Array.from({ length: SKETCH_MAX_POINTS }, (_, i): Pt => i % 2 === 0 ? [0, 0] : [240, 180]);
		expect(encodeSketch({ strokes: [{ width: 4, points: far }], re: 50 })).toBeNull();
		const near = Array.from({ length: 20 }, (_, k): Stroke => ({ width: 4, points: Array.from({ length: 20 }, (__, i): Pt => [5 * i, 5 * k + i]) }));
		const src = encodeSketch({ strokes: near, re: 50 });
		expect(src?.length).toBeLessThanOrEqual(SKETCH_LINK_MAX);
		expect(decodeSketch(src)?.strokes).toEqual(near);
	});

	test('壊れたリンクは読まない', () => {
		const good = encodeSketch({ strokes: flowSample('car'), re: 100 })!;
		for (const bad of [null, undefined, 3, '', '1', 'x', `2${good.slice(1)}`, `${good[0]}D${good.slice(2)}`, good.slice(0, -1), `${good}A`, good.replace(/.$/, '!'), '1A'.padEnd(SKETCH_LINK_MAX + 1, 'A'), '1AAAAAAAAAAAA', '1AB__AAAA']) {
			expect(decodeSketch(bad), String(bad).slice(0, 20)).toBeNull();
		}
		// どこを 1 字変えても、落ちずに null か決まりに収まる絵になる
		for (let i = 0; i < good.length; i++) {
			for (const c of ['A', '_', '9', '%']) {
				const r = decodeSketch(good.slice(0, i) + c + good.slice(i + 1));
				if (r != null) expect(validStrokes(r.strokes)).toBe(true);
			}
		}
	});
});

describe('風洞: 格子と条件', () => {
	test('絵の高さは流れの 31 %、横に長い絵は幅が流路の 45 % に収まる', () => {
		for (const nx of [128, 256]) {
			const ny = nx / 2;
			for (const strokes of [...FLOW_SAMPLES.map(flowSample), [line(4, [10, 90], [230, 92])], [line(4, [120, 2], [120, 178])], [line(14, [3, 3])]]) {
				const g = placeSketch(strokes, nx, ny)!;
				const b = strokesBox(strokes)!;
				const scale = Math.min(SKETCH_HEIGHT * ny / (b.y1 - b.y0), 0.45 * nx / (b.x1 - b.x0));
				const xs = g.flatMap(s => s.points.map(p => p[0]));
				const ys = g.flatMap(s => s.points.map(p => p[1]));
				expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(SKETCH_HEIGHT * ny + 1e-9);
				expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(0.45 * nx + 1e-9);
				// 入口から離れ、うしろに流路の 4 割は残る
				expect(Math.min(...xs)).toBeGreaterThan(0.1 * nx);
				expect(Math.max(...xs)).toBeLessThan(0.6 * nx);
				g.forEach((s, i) => expect(s.radius).toBeCloseTo(Math.max(0.75, strokes[i].width * scale / 2), 9));
			}
		}
		expect(placeSketch([], 128, 64)).toBeNull();
	});

	test('塗りつぶした細い形にも、斜めのすき間ができない', () => {
		// 幅 2 の斜めの帯（格子では 1 個より細い）
		const g = placeSketch([line(0, [60, 30], [180, 150], [180, 153], [60, 33])], 128, 64)!;
		expect(g[0]).toMatchObject({ fill: true, radius: 0.75 });
		const inside = insideSketch(g);
		const xs = g[0].points.map(p => p[0]);
		// 縦にも横にも、隣の列と 2 個以上つながっている
		let before: number[] | null = null;
		for (let x = Math.ceil(Math.min(...xs)); x <= Math.floor(Math.max(...xs)); x++) {
			const ys = Array.from({ length: 64 }, (_, y) => y).filter(y => inside(x, y));
			expect(ys.length, String(x)).toBeGreaterThan(0);
			if (before != null) expect(ys.some(y => before!.includes(y)), String(x)).toBe(true);
			before = ys;
		}
	});

	test('板の上は、流れの上になる', () => {
		const g = placeSketch([line(4, [100, 20], [140, 160])], 128, 64)!;
		expect(g[0].points[0][1]).toBeGreaterThan(g[0].points[1][1]);
	});

	test('条件: 動粘度はレイノルズ数から、計算の量は上限まで', () => {
		for (const grid of ['normal', 'fine'] as const) {
			for (const re of SKETCH_RES) {
				const p = planSketch({ kind: 'sketch', strokes: flowSample('circle'), re, grid });
				expect(p.U * p.L / p.nu).toBeCloseTo(re, 9);
				expect(p.steps * p.nx * p.ny).toBeLessThanOrEqual(6.4e8);
				expect(p.tEnd).toBeGreaterThan(24);
			}
		}
	});

	test('細い斜めの線から、流れが漏れる格子のすき間ができない', () => {
		for (const grid of ['normal', 'fine'] as const) {
			const s = prepareSketch({ kind: 'sketch', strokes: [line(4, [60, 10], [180, 170])], re: 100, grid })!;
			const { nx, ny, solid } = s.info;
			const rows = Array.from({ length: ny }, (_, y) => Array.from({ length: nx }, (__, x) => x).filter(x => solid[y * nx + x] === 1));
			const used = rows.flatMap((r, y) => r.length > 0 ? [y] : []);
			// 隣の行の固体と、斜めだけでなく辺でつながっている
			for (let i = 1; i < used.length; i++) {
				expect(used[i]).toBe(used[i - 1] + 1);
				expect(rows[used[i]].some(x => rows[used[i - 1]].includes(x))).toBe(true);
			}
		}
	});

	test('Worker に渡す形を確かめる', () => {
		const good = { kind: 'sketch', strokes: flowSample('star'), re: 100, grid: 'normal' };
		expect(validSketchFlow(good)).toEqual(good);
		for (const bad of [null, {}, { ...good, kind: 'cylinder' }, { ...good, re: 400 }, { ...good, grid: 'toString' }, { ...good, strokes: [] }, { ...good, strokes: [{ width: 3, points: [[1, 1]] }] }, { ...good, strokes: [{ width: 4, points: [[1, NaN]] }] }, { ...good, strokes: [{ width: 4, points: [[1, 181]] }] }]) {
			expect(validSketchFlow(bad)).toBeNull();
		}
	});
});

function runAll(run: CfdRun) {
	const end = run.advance(Infinity, () => 0);
	const snapshot = run.snapshot();
	return { end, snapshot, st: strouhal(appendHistory(emptyHistory(), snapshot.hist)) };
}

describe('風洞: 計算', () => {
	test('描いた円の渦の周期が、今の円柱の題材と合う（同じ大きさと位置。流速を半分にしても）', () => {
		const input = parseCfd('cylinder re=100 res=8 t=90')!;
		const p = planCfd(input);
		if (!p.ok) throw new Error(p.code);
		const base = runAll(createCfdRun(input)!);
		const info = createCfdRun(input)!.info;
		// 円柱の題材と同じ位置・大きさの円を、塗りつぶしの 48 角形で描く
		const shapes = [{ radius: 0, fill: true, points: ring(4 * 8, (p.plan.ny - 1) / 2 + 0.5, 4, 48) }];
		const inside = insideSketch(shapes);
		const { nx, ny } = p.plan;
		const solid = new Uint8Array(nx * ny);
		for (let k = 0; k < solid.length; k++) solid[k] = inside(k % nx, Math.floor(k / nx)) ? 1 : 0;
		const slow: CfdPlan = { ...p.plan, U: 0.05, nu: p.plan.nu / 2, tau: 3 * p.plan.nu / 2 + 0.5, stepsPerT: 2 * p.plan.stepsPerT, steps: 2 * p.plan.steps };
		const drawn = runAll(createFlowRun(slow, { ...infoOf(input, slow, { solid, outline: null, q: null }), kind: 'sketch', shapes }, wallFractions(nx, ny, solid, inside)));
		expect(base.end).toBe('end');
		expect(drawn.end).toBe('end');
		expect(info.solid.length).toBe(solid.length);
		expect(drawn.st!.st / base.st!.st).toBeGreaterThan(0.95);
		expect(drawn.st!.st / base.st!.st).toBeLessThan(1.05);
	}, 120_000);

	test.each([
		['文字', [line(4, [80, 150], [120, 30], [160, 150]), line(4, [95, 110], [145, 110])]],
		['カップ', [line(8, ...ring(120, 90, 60, 40, 40, 320))]],
		['走り書き', [line(4, [20, 150], [60, 40], [90, 150], [130, 30], [160, 150], [210, 50])]],
		['細い線', [line(4, [100, 10], [140, 170])]],
		['星', flowSample('star')],
	] as [string, Stroke[]][])('%s が、いちばん速い流れで最後まで壊れずに進む', (_, strokes) => {
		const r = runAll(createSketchRun({ kind: 'sketch', strokes, re: 200, grid: 'normal' })!);
		expect(r.end).toBe('end');
		expect(r.snapshot.ux.every(Number.isFinite)).toBe(true);
	}, 120_000);
});

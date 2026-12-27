/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の Gerber の読み取りの試験（Mech-Misskey 2026.12.0-mech.9）。面積は手計算と比べる

import { describe, expect, test } from 'vitest';
import type { GerberDrawing } from '@/utility/gerber.js';
import type { Contour } from '@/utility/gerber-shape.js';
import type { Stepper } from '@/utility/drawing-file.js';
import { fitTransform } from '@/utility/drawing-view.js';
import { ApertureError, combineLayers, contourArea, convexHull, evalMacroExpr, macroShape, parseMacro, polygonContour, standardShape, transformContour } from '@/utility/gerber-shape.js';
import { arcSweep, paintGerber, parseGerber } from '@/utility/gerber.js';

function run<T>(gen: Stepper<T>): T {
	for (;;) {
		const r = gen.next(false);
		if (r.done) return r.value;
	}
}

const HEAD = '%FSLAX36Y36*%\n%MOMM*%\n';
const read = (body: string, head = HEAD) => run(parseGerber(`${head}${body}`));
/** mm を、小数 6 桁の座標にする */
const c = (v: number) => String(Math.round(v * 1e6));
const at = (x: number, y: number, op: string) => `X${c(x)}Y${c(y)}${op}*\n`;

const area = (list: Contour[]) => list.reduce((s, k) => s + contourArea(k), 0);
const standard = (t: string, ...p: number[]) => area(standardShape(t, p, 1));
const macro = (body: string, ...p: number[]) => run(macroShape(parseMacro(body.split('*')), p, 1));

function contoursOf(d: GerberDrawing): Contour[] {
	return Array.from({ length: d.starts.length - 1 }, (_, i) => Array.from(d.points.slice(d.starts[i] * 5, d.starts[i + 1] * 5)));
}

/** 点 (x, y) が塗られているか。極性の順に、輪郭の巻き数と、線からの距離で決める（描く処理とは別の求め方） */
function painted(d: GerberDrawing): (x: number, y: number) => boolean {
	const polys = contoursOf(d).map((k) => {
		const pts: [number, number][] = [[k[0], k[1]]];
		for (let i = 5; i < k.length; i += 5) {
			const n = k[i + 4] === 0 ? 1 : 256;
			for (let j = 1; j <= n; j++) {
				if (j === n) {
					pts.push([k[i], k[i + 1]]);
					continue;
				}
				const a = Math.atan2(k[i - 4] - k[i + 3], k[i - 5] - k[i + 2]) + k[i + 4] * j / n;
				const r = Math.hypot(k[i - 5] - k[i + 2], k[i - 4] - k[i + 3]);
				pts.push([k[i + 2] + r * Math.cos(a), k[i + 3] + r * Math.sin(a)]);
			}
		}
		return pts;
	});
	return (gx, gy) => {
		const x = gx - d.origin[0];
		const y = gy - d.origin[1];
		let on = false;
		for (const r of d.runs) {
			let hit = false;
			for (let i = r.strokeFrom; i < r.strokeTo && !hit; i++) {
				const [w, x0, y0, x1, y1, cx, cy, s] = d.strokes.slice(i * 8, i * 8 + 8);
				let dist: number;
				if (s === 0) {
					const l2 = (x1 - x0) ** 2 + (y1 - y0) ** 2;
					const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / l2));
					dist = Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0));
				} else {
					const turn = Math.atan2(y - cy, x - cx) - Math.atan2(y0 - cy, x0 - cx);
					const u = ((Math.sign(s) * turn) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
					dist = u <= Math.abs(s) ? Math.abs(Math.hypot(x - cx, y - cy) - Math.hypot(x0 - cx, y0 - cy)) : Math.min(Math.hypot(x - x0, y - y0), Math.hypot(x - x1, y - y1));
				}
				hit = dist <= w / 2;
			}
			let winding = 0;
			for (let i = r.contourFrom; i < r.contourTo && !hit; i++) {
				const p = polys[i];
				for (let j = 0; j < p.length; j++) {
					const [ax, ay] = p[j];
					const [bx, by] = p[(j + 1) % p.length];
					if ((ay <= y) !== (by <= y)) {
						const xx = ax + (bx - ax) * (y - ay) / (by - ay);
						if (xx > x) winding += by > ay ? 1 : -1;
					}
				}
			}
			if (hit || winding !== 0) on = r.dark;
		}
		return on;
	};
}

/** 塗られた面積を、格子の点で見積もる */
function paintedArea(d: GerberDrawing, n = 240): number {
	const f = painted(d);
	const w = d.bounds.maxX - d.bounds.minX;
	const h = d.bounds.maxY - d.bounds.minY;
	let k = 0;
	for (let i = 0; i < n; i++) {
		for (let j = 0; j < n; j++) if (f(d.origin[0] + d.bounds.minX + w * (i + 0.5) / n, d.origin[1] + d.bounds.minY + h * (j + 0.5) / n)) k++;
	}
	return k / n / n * w * h;
}

const sizeOf = (d: GerberDrawing) => [d.bounds.maxX - d.bounds.minX, d.bounds.maxY - d.bounds.minY];

function shapeCode(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof ApertureError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('標準のアパーチャの面積', () => {
	test('円・長方形・長円・多角形', () => {
		expect(standard('C', 2)).toBeCloseTo(Math.PI, 12);
		expect(standard('R', 3, 2)).toBeCloseTo(6, 12);
		// 2 × 5 の長円 = 直径 2 の円 + 2 × 3 の長方形
		expect(standard('O', 2, 5)).toBeCloseTo(Math.PI + 6, 12);
		expect(standard('O', 5, 2)).toBeCloseTo(Math.PI + 6, 12);
		expect(standard('O', 2, 2)).toBeCloseTo(Math.PI, 12);
		// 外接円の直径 2 の正六角形 = 3√3/2
		expect(standard('P', 2, 6)).toBeCloseTo(3 * Math.sqrt(3) / 2, 12);
		expect(standard('P', 2, 4, 45)).toBeCloseTo(2, 12);
	});

	test('多角形は、回転 0 で +X の軸の上に頂点がある', () => {
		const p = standardShape('P', [2, 3], 1)[0];
		expect([p[0], p[1]]).toEqual([1, 0]);
		const q = standardShape('P', [2, 3, 90], 1)[0];
		expect(q[0]).toBeCloseTo(0, 12);
		expect(q[1]).toBeCloseTo(1, 12);
	});

	test('穴は引く。入らない穴は断る', () => {
		expect(standard('C', 2, 1)).toBeCloseTo(Math.PI * 3 / 4, 12);
		expect(standard('R', 3, 2, 1)).toBeCloseTo(6 - Math.PI / 4, 12);
		expect(standard('P', 2, 6, 0, 1)).toBeCloseTo(3 * Math.sqrt(3) / 2 - Math.PI / 4, 12);
		expect(standard('C', 2, 1, 0.5)).toBeCloseTo(Math.PI - 0.5, 12);
		expect(shapeCode(() => standard('C', 2, 2))).toBe('aperture');
		expect(shapeCode(() => standard('R', 3, 2, 2.5))).toBe('aperture');
		expect(shapeCode(() => standard('P', 2, 3, 0, 1.1))).toBe('aperture');
	});

	test('直径 0 は円だけ。負・大きすぎる・頂点の数の外は断る', () => {
		expect(standardShape('C', [0], 1)).toEqual([]);
		for (const [t, ...p] of [['R', 0, 1], ['O', 1, 0], ['P', 0, 4], ['P', 1, 2], ['P', 1, 13], ['P', 1, 3.5], ['C', -1], ['C', 1e9], ['C', NaN], ['R', 1]] as [string, ...number[]][]) {
			expect(shapeCode(() => standard(t, ...p))).toBe('aperture');
		}
	});

	test('裏返しても、輪郭の向き（外は左回り、穴は右回り）は変わらない', () => {
		for (const k of standardShape('O', [5, 2, 1], 1)) {
			const m = transformContour(k, [-2, 0, 0, 2, 7, 8]);
			expect(contourArea(m)).toBeCloseTo(contourArea(k) * 4, 10);
		}
	});
});

describe('マクロ', () => {
	test('図形の面積', () => {
		expect(area(macro('1,1,2,3,4'))).toBeCloseTo(Math.PI, 12);
		expect(area(macro('20,1,0.5,0,0,3,4,30'))).toBeCloseTo(2.5, 12);
		expect(area(macro('2,1,0.5,0,0,3,4,0'))).toBeCloseTo(2.5, 12);
		expect(area(macro('21,1,3,2,5,5,77'))).toBeCloseTo(6, 12);
		expect(area(macro('22,1,3,2,0,0,0'))).toBeCloseTo(6, 12);
		expect(area(macro('4,1,3,0,0,4,0,0,3,0,0,0'))).toBeCloseTo(6, 12);
		// 右回りに書いても同じ
		expect(area(macro('4,1,3,0,0,0,3,4,0,0,0,0'))).toBeCloseTo(6, 12);
		expect(area(macro('5,1,8,0,0,2,0'))).toBeCloseTo(2 * Math.SQRT2, 12);
	});

	test('回転は、図形の中心ではなくマクロの原点のまわり', () => {
		const k = macro('21,1,1,1,10,0,90')[0];
		const xs = k.filter((_, i) => i % 5 === 0);
		const ys = k.filter((_, i) => i % 5 === 1);
		expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(v => Math.round(v * 1e9) / 1e9)).toEqual([-0.5, 0.5, 9.5, 10.5]);
	});

	test('引く図形: 四角い穴と、はみ出した穴', () => {
		expect(area(macro('21,1,4,4,0,0,0*21,0,2,1,0,0,0'))).toBeCloseTo(14, 10);
		// 右半分だけが重なる
		expect(area(macro('21,1,4,4,0,0,0*21,0,2,1,2,0,0'))).toBeCloseTo(15, 10);
		// 斜め 45° の四角（1 辺 √2）
		expect(area(macro(`21,1,4,4,0,0,0*21,0,${Math.SQRT2},${Math.SQRT2},0,0,45`))).toBeCloseTo(14, 10);
		// 引いたあとに足したものは残る
		expect(area(macro('21,1,4,4,0,0,0*21,0,2,2,0,0,0*21,1,1,1,0,0,0'))).toBeCloseTo(13, 10);
		// 何も無いところからは引けない
		expect(area(macro('21,0,9,9,0,0,0*21,1,1,1,0,0,0'))).toBeCloseTo(1, 12);
		// 重なった 2 つから引く（二重に数えない）
		expect(area(macro('21,1,2,2,0,0,0*21,1,2,2,1,0,0*21,0,1,1,0.5,0,0'))).toBeCloseTo(6 - 1, 10);
	});

	test('円の輪: 128 角形で近似するので、面積の誤差は 0.05% より小さい', () => {
		const a = area(macro('1,1,2,0,0*1,0,1,0,0'));
		expect(Math.abs(a / (Math.PI * 3 / 4) - 1)).toBeLessThan(5e-4);
	});

	test('サーマル: 4 つの切り欠き', () => {
		// 外径 4・内径 2 の輪から、幅 0.4 の十字を引く。四半分ずつの面積を数値積分した値と比べる
		const g = 0.2;
		const strip = (r: number) => {
			// 第 1 象限の x > g, y > g の部分
			let s = 0;
			const n = 200000;
			const w = Math.sqrt(r * r - g * g) - g;
			for (let i = 0; i < n; i++) s += Math.sqrt(r * r - (g + w * (i + 0.5) / n) ** 2) - g;
			return s * w / n;
		};
		const exact = 4 * (strip(2) - strip(1));
		expect(Math.abs(area(macro('7,0,0,4,2,0.4,0')) / exact - 1)).toBeLessThan(1e-3);
		// 回しても、動かしても同じ
		expect(area(macro('7,3,1,4,2,0.4,30'))).toBeCloseTo(area(macro('7,0,0,4,2,0.4,0')), 9);
		expect(shapeCode(() => macro('7,0,0,4,2,3,0'))).toBe('macro');
		expect(shapeCode(() => macro('7,0,0,2,2,0.1,0'))).toBe('macro');
	});

	test('同心円と十字（廃止された図形）', () => {
		// 直径 4・太さ 0.5・間 0.5 の輪 2 本: π(4 − 2.25) + π(1 − 0.25)。十字は無し
		expect(area(macro('6,0,0,4,0.5,0.5,2,0,0,0'))).toBeCloseTo(Math.PI * 2.5, 10);
	});

	test('変数と式', () => {
		const vars = new Map([[1, 8], [2, 3]]);
		expect(evalMacroExpr('$1x$2-4/2', vars)).toBe(22);
		expect(evalMacroExpr('($1-$2)X2', vars)).toBe(10);
		expect(evalMacroExpr('8/4/2', vars)).toBe(1);
		expect(evalMacroExpr('-$2+-1', vars)).toBe(-4);
		expect(evalMacroExpr('$9+.5', vars)).toBe(0.5);
		for (const s of ['', '1+', '(1', '1)', '1 2', '$', 'a', '1/0', '2**3']) expect(shapeCode(() => evalMacroExpr(s, vars))).toBe('macro');
		expect(evalMacroExpr(`${'('.repeat(20)}1${')'.repeat(20)}`, vars)).toBe(1);
		expect(shapeCode(() => evalMacroExpr(`${'('.repeat(21)}1${')'.repeat(21)}`, vars))).toBe('macroDepth');
		expect(shapeCode(() => evalMacroExpr('('.repeat(1e6), vars))).toBe('macroDepth');
		// $3 = 2 · $1
		expect(area(macro('0 注釈*$3=$1x2*21,1,$3,$2,0,0,0', 2, 5))).toBeCloseTo(20, 12);
	});

	test('引数の数・頂点の数・知らない図形', () => {
		for (const s of ['1,1', '20,1,1,0,0', '21,1,1,1,0,0', '4,1,3,0,0,1,0,0,1', '4,1,6000,0,0', '5,1,2,0,0,1,0', '99,1', 'x', '1,1,-1,0,0']) {
			expect(shapeCode(() => macro(s))).toBe('macro');
		}
	});

	test('辺の多すぎる和と差は断る', () => {
		const many = `${'1,1,1,0,0*'.repeat(30)}1,0,0.5,0,0`;
		expect(shapeCode(() => macro(many))).toBe('macroHeavy');
	});

	test('乱数で作った四角の和と差が、格子の点での判定と合う', () => {
		let s = 7;
		const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
		for (let k = 0; k < 20; k++) {
			const list = Array.from({ length: 8 }, (_, i) => ({ on: i === 0 || r() < 0.6, x: r() * 6, y: r() * 6, w: 1 + r() * 4, h: 1 + r() * 4, a: r() * Math.PI }));
			const layers = list.map(b => ({ on: b.on, contours: [transformContour(polygonContour([[-b.w / 2, -b.h / 2], [b.w / 2, -b.h / 2], [b.w / 2, b.h / 2], [-b.w / 2, b.h / 2]]), [Math.cos(b.a), Math.sin(b.a), -Math.sin(b.a), Math.cos(b.a), b.x, b.y])] }));
			const got = area(run(combineLayers(layers)));
			let n = 0;
			const N = 400;
			for (let i = 0; i < N; i++) {
				for (let j = 0; j < N; j++) {
					const x = -4 + 14 * (i + 0.5) / N;
					const y = -4 + 14 * (j + 0.5) / N;
					let on = false;
					for (const b of list) {
						const u = (x - b.x) * Math.cos(b.a) + (y - b.y) * Math.sin(b.a);
						const v = -(x - b.x) * Math.sin(b.a) + (y - b.y) * Math.cos(b.a);
						if (Math.abs(u) < b.w / 2 && Math.abs(v) < b.h / 2) on = b.on;
					}
					if (on) n++;
				}
			}
			expect(Math.abs(got - n * (14 / N) ** 2)).toBeLessThan(0.15);
		}
	});
});

describe('線と円弧', () => {
	test('座標の形式と単位', () => {
		const body = 'D10*\nX0Y0D02*\nX100Y0D01*\nM02*';
		expect(sizeOf(read(`%ADD10C,0.01*%${body}`, '%FSLAX24Y24*%%MOIN*%'))[0]).toBeCloseTo((0.01 + 0.01) * 25.4, 12);
		// 後ろの 0 を省く形: 100 は 1000000 → 100.0000
		expect(sizeOf(read(`%ADD10C,0.01*%${body}`, '%FSTAX34Y34*%%MOMM*%'))[0]).toBeCloseTo(100.01, 9);
		// 差分の座標（廃止）
		const inc = read('%ADD10C,1*%D10*\nG91*\nX1000000D02*\nX1000000D01*\nX1000000D01*\nM02*');
		expect(sizeOf(inc)[0]).toBeCloseTo(3, 12);
		expect(inc.origin[0]).toBeCloseTo(2, 12);
	});

	test('回る角', () => {
		expect(arcSweep(1, 0, 0, 1, 0, 0, true)).toBeCloseTo(Math.PI / 2, 12);
		expect(arcSweep(1, 0, 0, 1, 0, 0, false)).toBeCloseTo(-Math.PI * 1.5, 12);
		expect(arcSweep(1, 0, 1, 0, 0, 0, true)).toBeCloseTo(Math.PI * 2, 12);
		expect(arcSweep(1, 0, 1, 0, 0, 0, false)).toBeCloseTo(-Math.PI * 2, 12);
	});

	test('太さのある直線と 1 周の円の面積', () => {
		const l = read(`%ADD10C,0.5*%D10*\nG01*\n${at(0, 0, 'D02')}${at(4, 0, 'D01')}M02*`);
		expect(paintedArea(l)).toBeCloseTo(4 * 0.5 + Math.PI / 16, 1);
		expect(sizeOf(l)[0]).toBeCloseTo(4.5, 12);
		// 中心線の半径 2、太さ 1 の輪
		const o = read(`%ADD10C,1*%D10*\nG75*\nG03*\n${at(2, 0, 'D02')}X2000000Y0I-2000000J0D01*\nM02*`);
		expect(sizeOf(o)).toEqual([expect.closeTo(5, 9), expect.closeTo(5, 9)]);
		expect(paintedArea(o) / (Math.PI * (2.5 ** 2 - 1.5 ** 2))).toBeCloseTo(1, 2);
	});

	test('右回りと左回りで、通る側が違う', () => {
		const arc = (g: string) => painted(read(`%ADD10C,0.2*%D10*\nG75*\n${g}*\n${at(1, 0, 'D02')}X-1000000Y0I-1000000J0D01*\nM02*`));
		expect([arc('G03')(0, 1), arc('G03')(0, -1)]).toEqual([true, false]);
		expect([arc('G02')(0, 1), arc('G02')(0, -1)]).toEqual([false, true]);
	});

	test('90° までの円弧（G74）は、符号の無い I・J から中心を選ぶ', () => {
		// (7, 10) へ、中心の候補は (3±4, 10±0)… 仕様の 2013 年版の例を mm で: (11, 6) から (7, 10) へ、I=4, J=0
		const d = read(`%ADD10C,0.2*%D10*\nG74*\nG03*\n${at(11, 6, 'D02')}X7000000Y10000000I4000000J0D01*\nM02*`);
		const s = d.strokes;
		expect([s[5] + d.origin[0], s[6] + d.origin[1], s[7]]).toEqual([expect.closeTo(7, 9), expect.closeTo(6, 9), expect.closeTo(Math.PI / 2, 9)]);
		// 始点と終点が同じなら 0°
		const z = read(`%ADD10C,0.2*%D10*\nG74*\nG03*\n${at(1, 0, 'D02')}X1000000Y0I1000000J0D01*\nM02*`);
		expect(z.strokes[7]).toBe(0);
	});

	test('長方形のアパーチャで引いた線は、動かした跡', () => {
		// 1 × 1 の正方形を (3, 4) だけ動かす: 1 + |3·1| + |4·1| = 8
		const d = read(`%ADD10R,1X1*%D10*\n${at(0, 0, 'D02')}${at(3, 4, 'D01')}M02*`);
		expect(area(contoursOf(d))).toBeCloseTo(8, 9);
		expect(convexHull([[0, 0], [2, 0], [1, 0.5], [2, 2], [0, 2], [1, 1]])).toHaveLength(4);
	});

	test('前置きの命令を同じ行に書く古い形', () => {
		const d = read('%ADD10C,1*%G54D10*\nG01X0Y0D02*\nG01X5000000Y0D01*\nX5000000Y5000000*\nG55X0Y5000000D03*\nM00*');
		expect(d.stop).toBeNull();
		expect(d.items).toBe(3);
		expect(d.incomplete).toBe(false);
	});
});

describe('領域と極性', () => {
	test('円弧の入った領域: 半円', () => {
		const d = read(`G36*\nG75*\nG01*\n${at(-2, 0, 'D02')}${at(2, 0, 'D01')}G03*\nX-2000000Y0I-2000000J0D01*\nG37*\nM02*`);
		expect(area(contoursOf(d))).toBeCloseTo(2 * Math.PI, 9);
		expect(sizeOf(d)).toEqual([expect.closeTo(4, 9), expect.closeTo(2, 9)]);
	});

	test('切り込みでつないだ穴は、穴のまま', () => {
		// 外 10 × 10、内 4 × 4 を、同じ線を往復してつなぐ
		const p: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 3], [3, 3], [3, 7], [7, 7], [7, 3], [3, 3], [0, 3], [0, 0]];
		const d = read(`G36*\nG01*\n${p.map(([x, y], i) => at(x, y, i === 0 ? 'D02' : 'D01')).join('')}G37*\nM02*`);
		expect(area(contoursOf(d))).toBeCloseTo(84, 9);
		expect(painted(d)(5, 5)).toBe(false);
		expect(painted(d)(1, 1)).toBe(true);
	});

	test('1 つの領域の中の輪郭 2 つは、向きが違っても和', () => {
		const sq = (x: number, p: [number, number][]) => p.map(([u, v], i) => at(x + u, v, i === 0 ? 'D02' : 'D01')).join('');
		const d = read(`G36*\nG01*\n${sq(0, [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]])}${sq(2, [[0, 0], [0, 4], [4, 4], [4, 0]])}G37*\nM02*`);
		expect(painted(d)(3, 2)).toBe(true);
		expect(paintedArea(d)).toBeCloseTo(24, 0);
	});

	test('消す極性は、その前に描いたものだけを消す', () => {
		const d = read(`%ADD10R,10X10*%%ADD11C,4*%%ADD12C,2*%\nD10*\n${at(0, 0, 'D03')}%LPC*%\nD11*\n${at(0, 0, 'D03')}%LPD*%\nD12*\n${at(0, 0, 'D03')}M02*`);
		expect(d.runs.map(r => r.dark)).toEqual([true, false, true]);
		expect(paintedArea(d) / (100 - 4 * Math.PI + Math.PI)).toBeCloseTo(1, 2);
	});

	test('消すだけのものは、外形に入れない', () => {
		const d = read(`%ADD10C,1*%%ADD11C,50*%\n%LPC*%\nD11*\n${at(0, 0, 'D03')}%LPD*%\nD10*\n${at(0, 0, 'D03')}%LPC*%\nD11*\n${at(90, 0, 'D03')}M02*`);
		expect(sizeOf(d)).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12)]);
	});
});

describe('変換とブロック', () => {
	const tri = '%AMT*4,1,3,0,0,4,0,0,1,0,0,0*%%ADD10T*%D10*\n';
	const box = (d: GerberDrawing) => [d.bounds.minX + d.origin[0], d.bounds.minY + d.origin[1], d.bounds.maxX + d.origin[0], d.bounds.maxY + d.origin[1]].map(v => Math.round(v * 1e9) / 1e9 + 0);

	test('裏返し → 回転 → 拡大', () => {
		const f = (cmd: string) => box(read(`${tri}${cmd}\n${at(0, 0, 'D03')}M02*`));
		expect(f('')).toEqual([0, 0, 4, 1]);
		expect(f('%LMX*%')).toEqual([-4, 0, 0, 1]);
		expect(f('%LMY*%')).toEqual([0, -1, 4, 0]);
		expect(f('%LR90*%')).toEqual([-1, 0, 0, 4]);
		// 先に X を裏返す（−4〜0, 0〜1）、次に 90° 回す（−1〜0, −4〜0）
		expect(f('%LMX*%%LR90*%')).toEqual([-1, -4, 0, 0]);
		expect(f('%LS2.5*%')).toEqual([0, 0, 10, 2.5]);
		expect(f('%LMX*%%LMN*%')).toEqual([0, 0, 4, 1]);
	});

	test('線の太さにも LS が掛かる', () => {
		expect(sizeOf(read(`%ADD10C,1*%D10*\n%LS3*%\n${at(0, 0, 'D02')}${at(5, 0, 'D01')}M02*`))).toEqual([expect.closeTo(8, 9), expect.closeTo(3, 9)]);
	});

	test('繰り返し（SR）', () => {
		const d = read(`%ADD10C,1*%D10*\n%SRX3Y2I5.0J4.0*%\n${at(0, 0, 'D03')}%SR*%\n${at(50, 0, 'D03')}M02*`);
		expect(d.items).toBe(7);
		expect(d.repeats).toBe(6);
		const f = painted(d);
		for (const [x, y] of [[0, 0], [5, 0], [10, 0], [0, 4], [10, 4], [50, 0]]) expect(f(x, y)).toBe(true);
		for (const [x, y] of [[15, 0], [0, 8], [2.5, 0], [55, 0]]) expect(f(x, y)).toBe(false);
	});

	test('繰り返しの中の消す極性は、前の繰り返しも消す', () => {
		// 間隔 1 で、直径 2 の円を描いてから中心 (−1, 0) を直径 1 で消す: 隣の円の真ん中が欠ける
		const d = read(`%ADD10C,2*%%ADD11C,1*%\n%SRX2Y1I1J0*%\n%LPD*%D10*\n${at(0, 0, 'D03')}%LPC*%D11*\n${at(-1, 0, 'D03')}%SR*%M02*`);
		const f = painted(d);
		expect([f(0, 0), f(1, 0), f(-1, 0)]).toEqual([false, true, false]);
	});

	test('ブロックのアパーチャ（AB）: 入れ子・変換・極性の反転', () => {
		const block = `%ADD10C,2*%%ADD11C,1*%\n%ABD20*%\nD10*\n${at(3, 0, 'D03')}%LPC*%D11*\n${at(3, 0, 'D03')}%LPD*%\n%AB*%\n%ABD21*%\nD20*\n${at(0, 0, 'D03')}${at(0, 5, 'D03')}%AB*%\n`;
		const d = read(`${block}D21*\n%LMX*%\n${at(0, 0, 'D03')}M02*`);
		expect(d.items).toBe(4);
		// D21 を 1 回と、その中の D20 を 2 回
		expect(d.repeats).toBe(3);
		const f = painted(d);
		expect([f(-3, 0), f(-3, 0.75), f(-3, 5.75), f(3, 0.75)]).toEqual([false, true, true, false]);
		// LPC で置くと、描く所と消す所が入れ替わる
		const g = painted(read(`${block}%ADD30R,20X20*%D30*\n${at(0, 0, 'D03')}D20*\n%LPC*%\n${at(0, 0, 'D03')}M02*`));
		expect([g(3, 0.75), g(3, 0), g(8, 8)]).toEqual([false, true, true]);
	});
});

describe('上限と止め方', () => {
	const pad = '%ADD10C,1*%D10*\n';
	const reason = (d: GerberDrawing) => d.stop && [d.stop.reason, d.stop.line];

	test('知らない命令は、行番号つきで止め、そこまでを描く', () => {
		const d = read(`${pad}${at(0, 0, 'D03')}G99*\n${at(9, 0, 'D03')}M02*`);
		expect(d.stop).toEqual({ reason: 'unsupported', line: 5, code: 'G99' });
		expect(d.items).toBe(1);
		expect(reason(read(`${pad}${at(0, 0, 'D03')}%IPNEG*%\nM02*`))).toEqual(['unsupported', 5]);
		expect(reason(read(`${pad}${at(0, 0, 'D03')}%XX1*%\nM02*`))).toEqual(['unsupported', 5]);
		expect(reason(read(`${pad}${at(0, 0, 'D03')}hello*\nM02*`))).toEqual(['syntax', 5]);
	});

	test('何もしない値の古い命令・属性・注釈は通す', () => {
		const d = read(`%TF.FileFunction,Copper,L1,Top*%\nG04 メモ, G99 ;*\n%IPPOS*%\n%OFA0B0*%\n%SFA1.0B1.0*%\n%MIA0B0*%\n%ASAXBY*%\n%IR0*%\n%LNtop*%\n${pad}${at(0, 0, 'D03')}%TO.N,GND*%\n%TD*%\nM02*`);
		expect(d.stop).toBeNull();
		expect(d.items).toBe(1);
	});

	test('形式・単位・アパーチャが無い', () => {
		expect(reason(read(`%ADD10C,1*%D10*\nX0Y0D03*\nM02*`, '%MOMM*%\n'))).toEqual(['format', 3]);
		expect(read('%ADD10C,1*%', '').stop?.reason).toBe('format');
		expect(read(`${at(0, 0, 'D03')}`).stop?.reason).toBe('aperture');
		expect(read('D11*').stop?.reason).toBe('aperture');
		expect(read('%ADD10NONE*%').stop?.reason).toBe('aperture');
	});

	test('途中で終わるファイル', () => {
		expect(read(`${pad}${at(0, 0, 'D03')}`).incomplete).toBe(true);
		expect(reason(read(`${pad}${at(0, 0, 'D03')}X100`))).toEqual(['syntax', 5]);
		expect(read(`${pad}${at(0, 0, 'D03')}%LPC`).stop?.reason).toBe('syntax');
	});

	test('描く数は 20 万まで（繰り返しを広げたあと）', () => {
		const row = Array.from({ length: 100 }, (_, i) => at(i, 0, 'D03')).join('');
		const d = read(`${pad}%SRX50Y40I100J1*%\n${row}%SR*%\nM02*`);
		expect([d.stop, d.items]).toEqual([null, 200000]);
		const e = read(`${pad}${at(500, 0, 'D03')}%SRX50Y40I100J1*%\n${row}%SR*%\nM02*`);
		expect(e.stop?.reason).toBe('items');
		// 並べられないので、中身を 1 回だけ描く
		expect(e.items).toBe(101);
	});

	test('マクロは、中の図形の数で数える', () => {
		const d = read(`%AMM*${'1,1,1,0,0*'.repeat(100)}%%ADD10M*%D10*\n${at(0, 0, 'D03')}${at(0, 0, 'D03')}M02*`);
		expect(d.items).toBe(200);
	});

	test('空の繰り返しも 1 万まで。入れ子は掛け算で数える', () => {
		expect(read(`${pad}%SRX100Y100I1J1*%\n%SR*%\n${at(0, 0, 'D03')}M02*`).stop).toBeNull();
		expect(read(`${pad}%SRX101Y100I1J1*%\n%SR*%\n${at(0, 0, 'D03')}M02*`).stop?.reason).toBe('repeats');
		let s = '%ABD20*%\n%AB*%\n';
		for (let i = 21; i < 30; i++) s += `%ABD${i}*%\nD${i - 1}*\n${at(0, 0, 'D03').repeat(10)}%AB*%\n`;
		expect(read(`${pad}${s}M02*`).stop?.reason).toBe('repeats');
		// 1 つずつの長い鎖
		let t = '%ABD20*%\n%AB*%\n';
		for (let i = 21; i < 3000; i++) t += `%ABD${i}*%\nD${i - 1}*\n${at(0, 0, 'D03')}%AB*%\n`;
		expect(read(`${pad}${t}M02*`).stop?.reason).toBe('depth');
	});

	test('大きすぎる座標', () => {
		expect(read(`${pad}X9999999999999999Y0D03*`).stop?.reason).toBe('coord');
		expect(read(`${pad}G91*\n${'X900000000000D02*'.repeat(3)}`).stop?.reason).toBe('coord');
		expect(read(`${pad}%SRX100Y1I99999J0*%`).stop?.reason).toBe('coord');
	});

	test('時間の上限を過ぎたら、そこまでを描く', () => {
		const gen = parseGerber(`${HEAD}${pad}${Array.from({ length: 5000 }, (_, i) => at(i, 0, 'D03')).join('')}M02*`);
		let r = gen.next(false);
		for (let i = 0; i < 3; i++) r = gen.next(false);
		while (!r.done) r = gen.next(true);
		expect(r.value.stop?.reason).toBe('timeout');
		expect(r.value.starts.length - 1).toBe(r.value.items);
		expect(r.value.items).toBeGreaterThan(200);
	});
});

/** 描く命令を記録するだけの canvas */
function recorder() {
	const calls: { name: string; args: number[] }[] = [];
	const target: Record<string, unknown> = {};
	const ctx = new Proxy(target, {
		get: (t, k: string) => k in t ? t[k] : (...args: unknown[]) => {
			calls.push({ name: k, args: args.filter(v => typeof v === 'number') });
		},
	}) as unknown as CanvasRenderingContext2D;
	return { ctx, calls };
}

function rng(seed: number): () => number {
	let s = seed;
	return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

describe('乱れた Gerber', () => {
	const src = `${HEAD}G04 test*
%AMTH*7,0,0,$1,$2,$3,45*%
%AMRR*21,1,$1,$2,0,0,$3*1,0,$2/4,0,0*$4=$1x(1+0.5)*20,1,0.2,0,0,$4,0,0*%
%ADD10C,0.5*%
%ADD11R,2X1X0.3*%
%ADD12O,2X1*%
%ADD13P,2X6X15*%
%ADD14TH,3X2X0.4*%
%ADD15RR,3X2X30*%
D10*
G01*
X0Y0D02*
X9000000Y0D01*
G75*
G03*
X9000000Y5000000I0J2500000D01*
D11*
X1000000Y1000000D03*
D12*
X2000000D03*
D13*
Y3000000D03*
D14*
X5000000D03*
%LMX*%
%LR30*%
D15*
X8000000D03*
%LPC*%
G36*
G01*
X0Y0D02*
X1000000Y0D01*
G02*
X0Y1000000I-1000000J0D01*
G01*
X0Y0D01*
G37*
%LPD*%
%SRX2Y3I4J5*%
D11*
X1000000Y1000000D03*
%SR*%
%ABD20*%
D10*
X0Y0D03*
%AB*%
D20*
X7000000Y7000000D03*
M02*
`;

	test('元のファイルは最後まで読める', () => {
		const d = run(parseGerber(src));
		expect(d.stop).toBeNull();
		expect(d.incomplete).toBe(false);
		expect(d.apertures).toBe(7);
	});

	test('1,000 個で、例外が出ず、描いても座標は有限', { timeout: 60000 }, () => {
		const r = rng(20261225);
		const bytes = new TextEncoder().encode(src);
		let clean = 0;
		const t0 = performance.now();
		for (let i = 0; i < 1000; i++) {
			const out = [...bytes];
			for (let k = 1 + Math.floor(r() * 3); k > 0; k--) {
				const p = Math.floor(r() * out.length);
				const kind = r();
				if (kind < 0.2) out[p] = Math.floor(r() * 256);
				else if (kind < 0.7) out[p] = '0123456789-.X*%YDG$'.charCodeAt(Math.floor(r() * 19));
				else if (kind < 0.8) out.splice(p, Math.floor(r() * 40));
				else if (kind < 0.9) out.splice(p, 0, ...out.slice(p, p + Math.floor(r() * 200)));
				else out.length = Math.max(1, p);
			}
			const d = run(parseGerber(new TextDecoder().decode(Uint8Array.from(out))));
			if (d.stop == null) clean++;
			for (const a of [d.strokes, d.points, d.boxes]) expect(a.every(Number.isFinite)).toBe(true);
			if (d.bounds.minX > d.bounds.maxX) continue;
			const { ctx, calls } = recorder();
			run(paintGerber(ctx, fitTransform(d.bounds, 400, 300), d, '#000'));
			expect(calls.every(k => k.args.every(Number.isFinite))).toBe(true);
		}
		expect(performance.now() - t0).toBeLessThan(30000);
		expect(clean).toBeGreaterThan(50);
		expect(1000 - clean).toBeGreaterThan(100);
	});
});

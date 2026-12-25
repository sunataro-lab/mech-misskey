/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックのファイル・文章の MFM・見本・画像の割り振りの試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test } from 'vitest';
import type { Notebook, NotebookCell, NotebookReadResult } from '@/utility/notebook-file.js';
import { NOTEBOOK_LIMITS, isBlankNotebook, isNotebookFile, notebookFileName, notebookProblem, parseNotebook, serializeNotebook, utf8Bytes } from '@/utility/notebook-file.js';
import { countNotebookMath, parseNotebookText } from '@/utility/notebook-mfm.js';
import { evaluateNotebook } from '@/utility/notebook-eval.js';
import { NOTEBOOK_SAMPLES, buildNotebookSample } from '@/utility/notebook-samples.js';
import { NOTEBOOK_MAX_IMAGES, encodePages, pageHeight, planImages } from '@/utility/notebook-image.js';
import { sliderRange } from '@/utility/notebook-view.js';

const L = NOTEBOOK_LIMITS;
const text = (t: string): NotebookCell => ({ kind: 'text', text: t });
const calc = (t: string): NotebookCell => ({ kind: 'calc', text: t });
const figure = (t: string): NotebookCell => ({ kind: 'figure', text: t });
const plot = (t: string): NotebookCell => ({ kind: 'plot', text: t, x: { name: 'x', unit: 'm', from: '0', to: 'L' }, y: { unit: '', from: '', to: '' } });
const book = (cells: NotebookCell[], title = 't'): Notebook => ({ type: 'mech-notebook', version: 1, title, cells });
const read = (v: unknown) => parseNotebook(typeof v === 'string' ? v : JSON.stringify(v));
const why = (r: NotebookReadResult) => r.ok ? 'ok' : r.reason === 'limit' ? r.problem.code : r.reason;

describe('名前', () => {
	test('添付の見分け', () => {
		for (const type of ['application/json', 'text/plain', 'application/octet-stream', '']) expect(isNotebookFile({ type, name: 'a.MechNote.json' })).toBe(true);
		expect(isNotebookFile({ type: 'image/png', name: 'a.mechnote.json' })).toBe(false);
		for (const name of ['a.json', 'a.mechcae.json', 'mechnote.json.txt', 'a.mechnote']) expect(isNotebookFile({ type: 'application/json', name })).toBe(false);
	});

	test('題名から作る名前', () => {
		expect(notebookFileName('はりの計算')).toBe('はりの計算.mechnote.json');
		expect(notebookFileName('a/b:c?')).toBe('a b c.mechnote.json');
		expect(notebookFileName('../..')).toBe('notebook.mechnote.json');
		expect(notebookFileName(' ')).toBe('notebook.mechnote.json');
		expect(isNotebookFile({ type: '', name: notebookFileName('x'.repeat(100)) })).toBe(true);
	});
});

describe('書いて読む', () => {
	test('同じものに戻り、知らない項目は捨てる', () => {
		const b = book([text('文\n**章**'), calc('L = 2 m # 長さ'), plot('x^2'), figure('$[naca 2412]')]);
		expect(read(serializeNotebook(b))).toEqual({ ok: true, book: b });
		const extra = { ...b, extra: 1, cells: b.cells.map(c => ({ ...c, more: { a: 1 } })) };
		expect(read(extra)).toEqual({ ok: true, book: b });
		expect(read(JSON.stringify(book([text('a\r\nb')])))).toEqual({ ok: true, book: book([text('a\nb')]) });
	});

	test('版と型', () => {
		expect(why(read({ ...book([]), version: 2 }))).toBe('newer');
		for (const version of [0, 1.5, '1', null, -1]) expect(why(read({ ...book([]), version }))).toBe('broken');
		for (const v of [{ ...book([]), type: 'mech-cae' }, [], null, 1, 'x', { type: 'mech-notebook' }, { ...book([]), title: 1 }, { ...book([]), cells: {} }]) expect(why(read(JSON.stringify(v)))).toBe('broken');
		// 知らない版は、中身が読めなくても「新しい版」と知らせる
		expect(why(read({ type: 'mech-notebook', version: 9, cells: 'x' }))).toBe('newer');
	});

	test('1 つでも読めないセルがあれば開かない', () => {
		for (const c of [{ kind: 'video', text: '' }, { kind: 'text' }, { kind: 'text', text: 1 }, null, [], 'x', { text: 'a' }, { kind: 'plot', text: 'x' }, { ...plot('x'), x: { name: 'x', unit: '', from: 0, to: '1' } }, { kind: 'constructor', text: '' }]) {
			expect(why(read({ ...book([]), cells: [text('a'), c] }))).toBe('broken');
		}
	});

	test('途中で切れた JSON・深い入れ子・空', () => {
		const s = serializeNotebook(buildNotebookSample('beam'));
		for (let i = 0; i < s.length; i += 7) expect(why(read(s.slice(0, i)))).toBe('broken');
		expect(why(read('['.repeat(60_000)))).toBe('broken');
		expect(why(read('{"type":"mech-notebook","version":1,"title":"","cells":' + '['.repeat(20_000) + ']'.repeat(20_000) + '}'))).toBe('broken');
	});

	test('1 文字ずつ乱数で変えても、読み取りも計算も投げない', () => {
		let seed = 1;
		const rnd = (n: number) => {
			seed = (seed * 1664525 + 1013904223) % 4294967296;
			return Math.floor(seed / 4294967296 * n);
		};
		const chars = [...'{}[]()":,\\#=*/^+-0123456789.eE→°µ×LmNk$@ \n'];
		const files = NOTEBOOK_SAMPLES.map(k => serializeNotebook(buildNotebookSample(k)));
		let opened = 0;
		for (let i = 0; i < 1000; i++) {
			let t = files[i % files.length];
			for (let k = 0; k <= i % 4; k++) {
				const at = rnd(t.length);
				t = t.slice(0, at) + chars[rnd(chars.length)] + t.slice(at + rnd(2));
			}
			const r = parseNotebook(t);
			if (!r.ok) continue;
			opened++;
			for (const c of evaluateNotebook(r.book).cells) if (c.kind === 'plot') c.draw?.();
		}
		expect(opened).toBeGreaterThan(300);
	});

	test('__proto__ などのキーは効かない', () => {
		expect(why(read('{"__proto__":{"type":"mech-notebook","version":1,"title":"","cells":[]}}'))).toBe('broken');
		expect(why(read('{"type":"mech-notebook","version":1,"title":"","cells":[{"__proto__":{"text":"a"},"kind":"text"}]}'))).toBe('broken');
		const r = read('{"type":"mech-notebook","version":1,"title":"","cells":[{"kind":"text","text":"a","__proto__":{"polluted":1},"constructor":1}]}');
		expect(r).toEqual({ ok: true, book: book([text('a')], '') });
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		if (r.ok) expect(Object.getPrototypeOf(r.book.cells[0])).toBe(Object.prototype);
	});
});

describe('上限ちょうどと 1 つ上', () => {
	const at = (cells: NotebookCell[], title?: string) => why(read(serializeNotebook(book(cells, title))));
	const lines = (n: number) => Array.from({ length: n }, () => '1').join('\n');
	const many = (n: number, c: NotebookCell) => Array.from({ length: n }, () => c);

	test('セル・題名・文字', () => {
		expect([at(many(L.cells, text(''))), at(many(L.cells + 1, text('')))]).toEqual(['ok', 'cells']);
		expect([at([], 'x'.repeat(L.title)), at([], 'x'.repeat(L.title + 1))]).toEqual(['ok', 'title']);
		expect([at([text('あ'.repeat(L.textLength))]), at([text('あ'.repeat(L.textLength + 1))])]).toEqual(['ok', 'textLength']);
		expect([at([figure('x'.repeat(L.figureLength))]), at([figure('x'.repeat(L.figureLength + 1))])]).toEqual(['ok', 'figureLength']);
	});

	test('計算の行は全体で数え、空の行は数えない', () => {
		expect([at([calc(lines(120)), calc(`${lines(80)}\n\n\n`)]), at([calc(lines(120)), calc(lines(81))])]).toEqual(['ok', 'calcLines']);
		expect([at([calc('1'.repeat(L.lineLength))]), at([calc('1'.repeat(L.lineLength + 1))])]).toEqual(['ok', 'lineLength']);
	});

	test('グラフ・図・軸・数式', () => {
		expect([at(many(L.plots, plot('x'))), at(many(L.plots + 1, plot('x')))]).toEqual(['ok', 'plots']);
		expect([at(many(L.figures, figure('x'))), at(many(L.figures + 1, figure('x')))]).toEqual(['ok', 'figures']);
		expect([at([plot(lines(L.plotExprs))]), at([plot(lines(L.plotExprs + 1))])]).toEqual(['ok', 'plotExprs']);
		const axis = (n: number): NotebookCell => ({ kind: 'plot', text: 'x', x: { name: 'x', unit: '', from: '0', to: '1'.repeat(n) }, y: { unit: '', from: '', to: '' } });
		expect([at([axis(L.axisField)]), at([axis(L.axisField + 1)])]).toEqual(['ok', 'axisField']);
		expect([at([text('$x$ '.repeat(40)), text('$x$ '.repeat(24))]), at([text('$x$ '.repeat(40)), text('$x$ '.repeat(25))])]).toEqual(['ok', 'math']);
	});

	test('ファイルは 64 KB（UTF-8 のバイト）まで', () => {
		const pad = (n: number) => {
			const s = serializeNotebook(book([]));
			return s + ' '.repeat(n - utf8Bytes(s));
		};
		expect([why(read(pad(L.fileBytes))), why(read(pad(L.fileBytes + 1)))]).toEqual(['ok', 'bytes']);
		// 日本語は 1 字 3 バイト。字の数では足りていても断る
		const cells = many(11, text('あ'.repeat(2000)));
		expect(serializeNotebook(book(cells)).length).toBeLessThan(L.fileBytes);
		expect(at(cells)).toBe('bytes');
	});

	test('何番目のセルかを知らせる', () => {
		expect(notebookProblem(book([text('a'), text('x'.repeat(2001))]))).toEqual({ code: 'textLength', n: 2001, max: 2000, cell: 1 });
		expect(notebookProblem(book([text('a')]))).toBeNull();
		expect([isBlankNotebook(book([text(' ')], '')), isBlankNotebook(book([text('a')], '')), isBlankNotebook(book([], 'a'))]).toEqual([true, false, false]);
	});
});

describe('文章の MFM', () => {
	const types = (t: string) => parseNotebookText(t).map(n => n.type);

	test('使える書き方だけを残し、ほかは書いた文字のまま', () => {
		expect(types('**a**')).toEqual(['bold']);
		expect(types('$x$')).toEqual(['mathInline']);
		expect(types('> a')).toEqual(['quote']);
		for (const t of ['@user@example.com', '#tag', ':smile:', '$[x2 a]', '$[beam a]', '<center>a</center>', 'a 検索']) {
			const nodes = parseNotebookText(t);
			expect(nodes.every(n => n.type === 'text')).toBe(true);
			expect(nodes.map(n => n.type === 'text' ? n.props.text : '').join('').replace(/\n/g, '')).toBe(t);
		}
		// 入れ子の中も同じ
		expect(JSON.stringify(parseNotebookText('**@user #tag**'))).not.toMatch(/mention|hashtag/);
	});

	test('数式の数え方', () => {
		expect(countNotebookMath('a $x$ **$y$** $$z$$ `$w$`')).toBe(3);
		expect(countNotebookMath('$[x2 $x$]')).toBe(0);
	});
});

describe('見本 4 冊', () => {
	const value = (key: typeof NOTEBOOK_SAMPLES[number], name: string) => {
		for (const c of evaluateNotebook(buildNotebookSample(key)).cells) {
			const r = c.kind === 'calc' ? c.rows.find(x => x.name === name) : null;
			if (r != null) return `${r.value} ${r.unit}`.trim();
		}
		return null;
	};

	test('エラーも紛らわしい単位も無く、保存して読める', () => {
		for (const key of NOTEBOOK_SAMPLES) {
			const b = buildNotebookSample(key);
			expect(read(serializeNotebook(b))).toEqual({ ok: true, book: b });
			for (const c of evaluateNotebook(b).cells) {
				if (c.kind === 'calc') expect(c.rows.filter(r => r.error != null || r.asUnit.length > 0)).toEqual([]);
				if (c.kind === 'plot') {
					expect([c.error, ...c.lines.map(l => l.error)].filter(e => e != null)).toEqual([]);
					expect(c.draw!().empty).toBe(false);
				}
				if (c.kind === 'figure') expect(c.error).toBeNull();
			}
		}
	});

	test('値は手計算と合う', () => {
		// I = 30·40³/12、Z = 30·40²/6、σ = 500 N·m/Z、δ = 500/(3·32000)
		expect([value('beam', 'I'), value('beam', 'sigma'), value('beam', 'delta')]).toEqual(['160000 mm⁴', '62.5 MPa', '5.208 mm']);
		// τ = 3200/(π·2.7×10⁻⁵)、θ = 100/(79×10⁹·7.952×10⁻⁸) rad
		expect([value('shaft', 'tau'), value('shaft', 'theta')]).toEqual(['37.73 MPa', '0.912 °']);
		// NTU = 0.75、C_r = 0.5、ε = (1 − e^−0.375)/(1 − 0.5·e^−0.375) = 0.4764、Q = ε·2·130
		expect([value('hx', 'eff'), value('hx', 'Q'), value('hx', 'Tho'), value('hx', 'Tco')]).toEqual(['0.4764', '123.9 kW', '88.06 °C', '50.97 °C']);
		// a = 2π/1.25、C_L = a·5π/180、L = 1531.25·16·C_L
		expect([value('wing', 'CL'), value('wing', 'L')]).toEqual(['0.4386', '10.75 kN']);
	});
});

describe('スライダーの範囲', () => {
	test('0 から、値の 2 倍ほどのきりのよい数まで', () => {
		expect(sliderRange(2)).toEqual({ min: 0, max: 5, step: 0.05 });
		expect(sliderRange(500)).toEqual({ min: 0, max: 1000, step: 10 });
		expect(sliderRange(-3)).toEqual({ min: -10, max: 0, step: 0.1 });
		expect(sliderRange(0)).toEqual({ min: -1, max: 1, step: 0.01 });
		for (const v of [1e-9, 0.3, 1, 7, 1.225, 99, 5e8]) {
			const r = sliderRange(v);
			expect(r.max).toBeGreaterThanOrEqual(2 * v * (1 - 1e-9));
			expect(r.max).toBeLessThanOrEqual(5.001 * v);
		}
	});
});

describe('結果の画像の割り振り', () => {
	const size = { maxHeight: 1024, gap: 12, padding: 12 };
	const plan = (heights: number[]) => planImages(heights, { ...size, tallest: 2048 }, NOTEBOOK_MAX_IMAGES);

	test('まとまりの間で切り、高さを超えない', () => {
		expect(plan([100, 200, 300])).toEqual({ pages: [[0, 1, 2]], omitted: [] });
		// 24 + 494 + 12 + 494 = 1024 でちょうど入る
		expect(plan([494, 494]).pages).toEqual([[0, 1]]);
		expect(plan([494, 495]).pages).toEqual([[0], [1]]);
		const heights = Array.from({ length: 30 }, (_, i) => 50 + (i * 37) % 200);
		for (const p of plan(heights).pages) expect(pageHeight(heights, p, size)).toBeLessThanOrEqual(1024);
	});

	test('4 枚を超えた分と、縮めても入らないものは数える', () => {
		expect(plan([900, 900, 900, 900, 900, 100])).toEqual({ pages: [[0], [1], [2], [3]], omitted: [4, 5] });
		expect(plan([100, 3000, 100])).toEqual({ pages: [[0, 2]], omitted: [1] });
		// 1 つで 1024 を超えるものは、それだけの画像
		expect(plan([100, 1500, 100]).pages).toEqual([[0], [1], [2]]);
		expect(plan([])).toEqual({ pages: [], omitted: [] });
	});

	/** まとまり 1 つの重さから、大きさの上限（500）を超えるかを返す偽の書き出し */
	const run = (heights: number[], weight: number[], log: string[] = []) => encodePages(plan(heights), heights, size, async (page, scale) => {
		log.push(`${page.join('+')}@${scale}`);
		return page.reduce((s, i) => s + weight[i], 0) * (scale / 2) ** 2 > 500 ? 'tooLarge' as const : { page, scale };
	}, NOTEBOOK_MAX_IMAGES);

	test('大きすぎたら 2 枚に分け、分けられなければ 1.5 倍に縮める', async () => {
		const log: string[] = [];
		expect(await run([100, 100, 100, 100], [200, 200, 200, 200], log)).toEqual({ images: [{ page: [0, 1], scale: 2 }, { page: [2, 3], scale: 2 }], omitted: [] });
		expect(log).toEqual(['0+1+2+3@2', '0+1@2', '2+3@2']);
		expect((await run([100], [800])).images).toEqual([{ page: [0], scale: 1.5 }]);
		expect(await run([100, 100], [2000, 100])).toEqual({ images: [{ page: [1], scale: 2 }], omitted: [0] });
	});

	test('分けても 4 枚は超えない', async () => {
		const heights = [500, 400, 500, 400, 500, 400, 500, 400];
		const r = await run(heights, heights.map(() => 300));
		expect(r.images).toHaveLength(4);
		expect(r.images.every(i => i.scale === 1.5)).toBe(true);
		expect(r.omitted).toEqual([]);
	});
});

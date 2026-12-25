/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { collectFigures } from '@/utility/mech-figure-list.js';
import { FIGURE_ALT_MAX, buildFigureAlt, drawnFigureSources, foldedFigureIds, isAltOf, parseFigureAlt } from '@/utility/mech-figure-alt.js';
import { attachableCount, isFigureAttached, noteFigures, planRedo } from '@/utility/mech-figure-attach.js';
import { createMechPostTools } from '@/utility/mech-post-tools.js';
import MkMediaList from '@/components/MkMediaList.vue';

const GEAR = '$[gear m2 z20 z40]';
const file = (id: string, comment: string | null, o: Partial<Misskey.entities.DriveFile> = {}) => ({ id, type: 'image/png', name: `${id}.png`, url: 'about:blank', thumbnailUrl: 'about:blank', size: 1, isSensitive: false, properties: {}, comment, ...o }) as Misskey.entities.DriveFile;

afterEach(() => cleanup());

describe('代替テキスト', () => {
	test('決まった書き出し・図の名前・元の MFM', () => {
		expect(buildFigureAlt('平歯車', GEAR, 'ja')).toBe('本文の図「平歯車」の画像です。元の MFM: $[gear m2 z20 z40]');
		expect(buildFigureAlt('Spur gears', GEAR, 'en')).toBe('Image of the figure “Spur gears” in this note. MFM source: $[gear m2 z20 z40]');
	});

	test('書いて読むと同じ。目録の見本も、改行のある MFM も', () => {
		for (const source of [...MFM_CATALOG.map(e => e.example), '$[csv a,b\n1,2\n3,4]']) {
			for (const lang of ['ja', 'en'] as const) {
				expect(parseFigureAlt(buildFigureAlt('名前「」', source, lang))).toEqual({ source, length: source.length });
			}
		}
	});

	test('512 字ちょうどまでは全部、超えたら途中までと長さを書く', () => {
		const head = buildFigureAlt('表', '', 'ja').length;
		const make = (n: number) => `$[csv ${'1'.repeat(n - 7)}]`;
		const fit = make(FIGURE_ALT_MAX - head);
		expect(buildFigureAlt('表', fit, 'ja')).toHaveLength(FIGURE_ALT_MAX);
		expect(parseFigureAlt(buildFigureAlt('表', fit, 'ja'))?.source).toBe(fit);
		for (const lang of ['ja', 'en'] as const) {
			for (const source of [make(FIGURE_ALT_MAX - head + 1), make(3000), `$[csv ${'😀'.repeat(600)}]`, `$[csv a${'😀'.repeat(600)}]`]) {
				const alt = buildFigureAlt('表', source, lang);
				expect(alt.length).toBeLessThanOrEqual(FIGURE_ALT_MAX);
				expect(alt.isWellFormed()).toBe(true);
				const read = parseFigureAlt(alt);
				expect(read?.length).toBe(source.length);
				expect(isAltOf(read!, source)).toBe(true);
				expect(isAltOf(read!, source.slice(0, -1) + '1]')).toBe(false);
				expect(isAltOf(read!, source.replace('csv ', 'csv 2').slice(0, source.length))).toBe(false);
			}
		}
	});

	test('ほかの代替テキストは読まない', () => {
		for (const s of [null, undefined, '', '歯車の写真', GEAR, '本文の図「a」の画像です。元の MFM: 秘密', `わたしの ${buildFigureAlt('a', GEAR, 'ja')}`]) expect(parseFigureAlt(s)).toBeNull();
	});
});

describe('帯にたたむ条件', () => {
	const alt = buildFigureAlt('平歯車', GEAR, 'ja');
	const folded = (text: string | null, f = file('a', alt), cw: string | null = null) => [...foldedFigureIds([f], { text, cw })];

	test('図の名前と数え方は、図を探す側と同じ', () => {
		const text = MFM_CATALOG.map(e => e.example).join('\n') + '\n`$[ra 1.6]` <plain>$[ra 1.6]</plain> $[x2 $[ra 0.4]] $[shake a]';
		expect(drawnFigureSources(text)).toEqual(collectFigures(text).map(f => f.source));
	});

	test('同じ形の図が本文か CW にあるときだけ', () => {
		expect(folded(`図 ${GEAR} です`)).toEqual(['a']);
		expect(folded('あ', undefined, `図 ${GEAR}`)).toEqual(['a']);
		expect(folded('図 $[gear m2 z20 z41]')).toEqual([]);
		expect(folded(`\`${GEAR}\``)).toEqual([]);
		expect(folded(`<plain>${GEAR}</plain>`)).toEqual([]);
		expect(folded(null)).toEqual([]);
		expect([...foldedFigureIds([file('a', alt)], undefined)]).toEqual([]);
	});

	test('独自の図でない MFM・閲覧注意・画像でないものは、たたまない', () => {
		expect(folded('$[shake a]', file('a', buildFigureAlt('x', '$[shake a]', 'ja')))).toEqual([]);
		expect(folded(GEAR, file('a', alt, { isSensitive: true }))).toEqual([]);
		expect(folded(GEAR, file('a', alt, { type: 'video/mp4' }))).toEqual([]);
	});

	test('添付の一覧。押すと画像が出る', async () => {
		const view = render(MkMediaList, {
			props: { mediaList: [file('a', alt), file('photo', '写真')], note: { text: GEAR, cw: null } },
			global: { components, directives },
		});
		const band = await vi.waitFor(() => {
			const found = view.container.querySelector<HTMLElement>('button[aria-expanded]');
			if (found == null) throw new Error('まだ読み込んでいない');
			return found;
		}, { timeout: 20_000 });
		expect(view.container.querySelectorAll('[title="a.png"]').length).toBe(0);
		expect(view.container.querySelectorAll('[title="photo.png"]').length).toBeGreaterThan(0);
		expect(band.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(band);
		expect(band.getAttribute('aria-expanded')).toBe('true');
		expect(view.container.querySelectorAll('[title="a.png"]').length).toBeGreaterThan(0);
	}, 30_000);

	test('note を渡さない所では、今までどおり出す', () => {
		const view = render(MkMediaList, { props: { mediaList: [file('a', alt)] }, global: { components, directives } });
		expect(view.container.querySelectorAll('[title="a.png"]').length).toBeGreaterThan(0);
	});
});

describe('添付の枚数と、作り直し', () => {
	test('1 回に 8 枚、合わせて 16 個まで', () => {
		expect([0, 8, 9, 15, 16, 20].map(attachableCount)).toEqual([8, 8, 7, 1, 0, 0]);
	});

	test('CW と本文の図を合わせ、同じ文は 1 つにする', () => {
		expect(noteFigures(`${GEAR} $[ra 1.6]`, '$[ra 1.6] $[cae plate-hole w=200 h=100 r=10 load=10kN]').map(f => f.name)).toEqual(['ra', 'cae', 'gear']);
	});

	test('同じ名前の図のうち、文の近いもので作り直す。消した図は外す', () => {
		const figures = collectFigures('$[gear m5 z10 z90] $[gear m2 z20 z60] $[ra 0.8] $[ra 1.6]');
		const plan = planRedo([
			{ file: 'g', name: 'gear', source: GEAR },
			{ file: 'r', name: 'ra', source: '$[ra 0.4]' },
			{ file: 'b', name: 'beam', source: '$[beam simple L=6]' },
		], figures, s => s === '$[ra 0.8]');
		expect(plan.redo.map(r => [r.file, r.figure.source])).toEqual([['g', '$[gear m2 z20 z60]'], ['r', '$[ra 1.6]']]);
		expect(plan.gone).toEqual(['b']);
	});

	test('もう付いている図は、代替テキストで分かる', () => {
		expect(isFigureAttached(GEAR, [file('a', buildFigureAlt('歯車', GEAR, 'en'))])).toBe(true);
		expect(isFigureAttached(GEAR, [file('a', null)])).toBe(false);
	});

	test('下書きから戻した添付には、古いかどうかを聞かない', async () => {
		const files = ref([file('a', buildFigureAlt('歯車', '$[gear m2 z20 z99]', 'ja'))]);
		const tools = createMechPostTools({ textarea: ref(null), text: ref(GEAR), cw: ref(null), useCw: ref(false), files, pending: () => 0 });
		await nextTick();
		expect(tools.stale.value).toEqual([]);
		expect(await tools.confirmPost()).toBe(true);
	});
});

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// アイコンの縮小、起動画面の色の置き換え、統計の精度、実験計画・管理図・工程能力・地上軌跡の表示

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import locales from 'i18n';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { instance } from '@/instance.js';
import { updateI18n } from '@/i18n.js';
import { url as localUrl } from '@@/js/config.js';
import MkMfmCpk from '@/components/MkMfmCpk.vue';
import MkMfmDoe from '@/components/MkMfmDoe.vue';
import MkMfmGroundtrack from '@/components/MkMfmGroundtrack.vue';
import MkMfmXbar from '@/components/MkMfmXbar.vue';
import MkRolePreview from '@/components/MkRolePreview.vue';
import WidgetInstanceInfo from '@/widgets/WidgetInstanceInfo.vue';
import { parseDoe, runDoe } from '@/utility/doe.js';
import { getInstanceIconUrl, getSmallIconUrl } from '@/utility/small-icon.js';
import { CONTROL_CHART_CONSTANTS, erfc, normalCdf } from '@/utility/stats.js';
import * as embed from '../../../frontend-embed/src/small-icon.js';

const src = (path: string) => readFileSync(resolve(import.meta.dirname, '../../', path), 'utf-8');
const global = { components, directives };
const mediaProxy = 'https://example.test/proxy';

function setLang(lang: 'ja-JP' | 'en-US'): void {
	updateI18n(structuredClone(locales[lang]) as never);
}

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
	setLang('ja-JP');
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	updateI18n(locales['en-US']);
});

describe('小さく出すアイコン', () => {
	const icon = 'https://example.test/files/icon.png';

	test('サーバー情報のウィジェットは、縮めたサーバーのアイコンを出す', () => {
		Object.assign(instance, { iconUrl: icon, mediaProxy });
		const { container } = render(WidgetInstanceInfo, { global, props: { widget: { id: 'a', data: {} } as never } });
		expect(container.querySelector('img')!.getAttribute('src')).toBe(getInstanceIconUrl());
		expect(getInstanceIconUrl()).toContain('avatar=1&small=1');
	});

	test('ロールの一覧は、縮めたアイコンを出す', () => {
		Object.assign(instance, { mediaProxy });
		const role = { id: 'r', name: 'A', iconUrl: icon, color: null, description: '' } as unknown as Misskey.entities.Role;
		const { container } = render(MkRolePreview, { global, props: { role, forModeration: false } });
		expect(container.querySelector('img')!.getAttribute('src')).toBe(getSmallIconUrl(icon, 'emoji'));
	});

	test.each([
		'src/pages/about.overview.vue', 'src/pages/admin/index.vue', 'src/widgets/WidgetInstanceInfo.vue',
		'src/components/MkNotification.vue', 'src/components/MkRolePreview.vue', 'src/pages/user/home.vue',
		'../frontend-embed/src/components/EmNoteHeader.vue', '../frontend-embed/src/components/EmNoteDetailed.vue',
		'../frontend-embed/src/pages/clip.vue', '../frontend-embed/src/pages/tag.vue', '../frontend-embed/src/pages/user-timeline.vue',
	])('%s は、元の大きさのアイコンを直に出さない', (path) => {
		const sources = [...src(path).matchAll(/:src="([^"]*)"/g)].map(m => m[1]);
		expect(sources.filter(x => /iconUrl/i.test(x) && !x.includes('getSmallIconUrl(') && !x.includes('getInstanceIconUrl('))).toEqual([]);
		expect(sources.some(x => /get(?:Small|Instance)IconUrl\(/.test(x))).toBe(true);
	});

	// 埋め込みの判定は写しなので、片方だけ変わったら気づけるようにする
	test.each([
		`${icon}?v=1`, '/files/icon.png', 'https://example.test/icon.svg?v=1', `${mediaProxy}/image.webp?url=x`,
		`${localUrl}/client-assets/about-icon.png`, `${localUrl}/files/a.png`, null,
	])('埋め込みの URL は、本体と同じ（%s）', (iconUrl) => {
		const meta = { iconUrl, mediaProxy } as Misskey.entities.MetaDetailed;
		Object.assign(instance, meta);
		expect(embed.getInstanceIconUrl(meta)).toBe(getInstanceIconUrl());
		if (iconUrl == null) return;
		for (const type of ['avatar', 'emoji'] as const) expect(embed.getSmallIconUrl(iconUrl, type, meta)).toBe(getSmallIconUrl(iconUrl, type));
	});
});

describe('起動画面', () => {
	test('色を置き換える設定でも、消してある元の輪を透明のままにする', () => {
		const rule = /\n#splash > #splashSpinner \{\n([^}]*)/.exec(src('public/loader/style.css'))![1];
		expect(rule).toContain('\tcolor: transparent;');
		expect(rule).toContain('\tforced-color-adjust: none;');
	});
});

describe('統計', () => {
	// erf のべき級数を 60 桁で足し、1 から引いた値
	test.each([
		[0.5, 4.79500122186953481318e-01], [1, 1.57299207050285133613e-01], [1.25, 7.70998717435417701971e-02], [1.4375, 4.20593939435399341575e-02],
		[1.5, 3.38948535246892737605e-02], [1.625, 2.15562667600163355985e-02], [1.75, 1.33283287808175568423e-02], [1.875, 8.00994232988003034002e-03],
		[1.9375, 6.14319360478680041859e-03], [2, 4.67773498104726622587e-03], [3, 2.20904969985854412171e-05],
	])('erfc(%d) の相対誤差は 1e-14 より小さい', (x, expected) => {
		expect(Math.abs(erfc(x) / expected - 1)).toBeLessThan(1e-14);
	});

	test('A2・D3・D4・d2 は、範囲の分布の定義の積分と、表の丸めの幅で合う', () => {
		const N = 480;
		const h = 16 / N;
		const F = Array.from({ length: N }, (_, i) => normalCdf(-8 + (i + 0.5) * h));
		for (let n = 2; n <= 10; n++) {
			// 範囲 W の平均 E[W] = ∫ (1 − Fⁿ − (1 − F)ⁿ) dx、E[W²] = 2∬_{x<y} (1 − F(y)ⁿ − (1 − F(x))ⁿ + (F(y) − F(x))ⁿ) dx dy
			let mean = 0;
			let square = 0;
			for (let i = 0; i < N; i++) {
				const low = (1 - F[i]) ** n;
				mean += (1 - F[i] ** n - low) * h;
				square += (1 - F[i] ** n - low) * h * h; // 対角の升は半分
				for (let j = i + 1; j < N; j++) square += 2 * (1 - F[j] ** n - low + (F[j] - F[i]) ** n) * h * h;
			}
			const spread = 3 * Math.sqrt(square - mean * mean) / mean;
			const c = CONTROL_CHART_CONSTANTS[n];
			for (const [table, exact] of [[c.d2, mean], [c.A2, 3 / (mean * Math.sqrt(n))], [c.D3, Math.max(0, 1 - spread)], [c.D4, 1 + spread]]) {
				expect(Math.abs(table - exact), `n = ${n}: ${table} と ${exact}`).toBeLessThan(6e-4);
			}
		}
	});
});

describe('doe: 小さすぎる値', () => {
	test.each([
		['larger', 'L4 sn=larger\n1e-160\n2e-160\n3e-160\n4e-160'],
		['smaller', 'L4 sn=smaller\n1e-170\n2e-170\n3e-170\n4e-170'],
		['nominal', 'L4 sn=nominal\n1e-170,2e-170\n2e-170,3e-170\n3e-170,5e-170\n4e-170,9e-170'],
		['値そのもの', 'L4\n-1e-170\n2e-170\n3e-170\n4e-170'],
	])('%s: 0 や同じ値の文ではなく、小さすぎると伝える', (_, source) => {
		expect(parseDoe(source)).toEqual({ code: 'small', min: 1e-100 });
	});

	test('下限ちょうどの値は解ける。0 は今までどおり', () => {
		for (const sn of ['', ' sn=larger', ' sn=smaller']) {
			const r = runDoe(`L4${sn}\n1e-100\n2e-100\n3e-100\n5e-100`);
			if ('code' in r) throw new Error(JSON.stringify(r));
			for (const f of r.anova.factors) expect(f.S > 0 && Number.isFinite(f.S)).toBe(true);
		}
		expect('code' in parseDoe('L4\n0\n1\n2\n3')).toBe(false);
	});
});

describe('表示', () => {
	const text = async (component: Component, source: string) => {
		const { container } = render(component, { global, props: { source } });
		await nextTick();
		await nextTick();
		return container.textContent!;
	};
	const DOE = 'L8 names=温度,圧力\n1\n2\n4\n3\n7\n5\n6\n9';
	// 23 群は範囲 1、最後の 2 群は範囲 5。R̄ = 33/25、UCL = 3.267 R̄ ≈ 4.31
	const XBAR = `\n${'10 11\n'.repeat(23)}8 13\n8 13`;

	test('doe: 因子と空き列の区切りは、言語に合わせる', async () => {
		const ja = await text(MkMfmDoe, DOE);
		expect(ja).toContain('因子 A: 温度、B: 圧力');
		expect(ja).toContain('空き列 3、4、5、6、7 の');
		cleanup();
		// 引数つきの文（tsx）は最初の言語のまま残るので、区切りだけを見る
		setLang('en-US');
		const en = await text(MkMfmDoe, DOE);
		expect(en).toContain('A: 温度, B: 圧力');
		expect(en).toContain('3, 4, 5, 6, 7');
	});

	test('doe: 小さすぎる値の文', async () => {
		expect(await text(MkMfmDoe, 'L4\n1e-160\n2e-160\n3e-160\n4e-160')).toContain('0 でない値の大きさは 1e-100 以上にしてください');
	});

	test('xbar: 群の番号の区切りと、係数の下付きの数字', async () => {
		const ja = await text(MkMfmXbar, XBAR);
		expect(ja).toContain('（群 24、25）');
		expect(ja).toContain('A₂ = 1.88、D₃ = 0、D₄ = 3.267、d₂ = 1.128');
		expect(ja).toContain('σ の推定 R̄/d₂');
		cleanup();
		setLang('en-US');
		expect(await text(MkMfmXbar, XBAR)).toContain('24, 25');
	});

	test('cpk: 標本の平均は x̄', async () => {
		const ja = await text(MkMfmCpk, 'lsl=9 usl=11\n10 10.2\n9.8 10');
		expect(ja).toContain('N = 4、x̄ = 10、s = ');
		expect(ja).not.toContain('μ');
		expect(ja).toContain('σ_w = R̄/d₂ = ');
	});

	test('groundtrack: UTC は 1 回だけ付く', async () => {
		expect(await text(MkMfmGroundtrack, 'alt=420 i=51.6 date=2026-12-20T12:00')).toContain('開始 2026-12-20 12:00 UTC、グリニッジ平均恒星時');
	});

	test('姿勢・地上軌跡・再突入の注', () => {
		const t = locales['ja-JP']._mech;
		expect(t._attitude.noteSlew).toContain('350° 回ります');
		expect(t._groundtrack.note).toContain('平均要素');
		expect(t._reentry.noteNumeric).toContain('近似');
	});
});

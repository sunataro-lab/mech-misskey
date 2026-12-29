/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE: 支えと熱の条件の数の上限、開けないファイルの保存、細長い管の細分化、ポアソン比の注記、ボタンのまとまり、テーマの変更

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkCaePanel from '@/components/MkCaePanel.vue';
import MkCaeView from '@/components/MkCaeView.vue';
import XMechCae from '@/pages/mech-cae.vue';
import { CAE_HANDOFF_KEY, CAE_LIMITS, CAE_MATERIALS, finalizeModel, tooSmallLengths, validateCaeModel, withPlane } from '@/utility/cae-model.js';
import type { CaeModel, CaeTarget, Vec2 } from '@/utility/cae-model.js';
import { canHeatBc, canSupport, setHeatBc, setSupport, supportOf } from '@/utility/cae-edit.js';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import { runCae } from '@/utility/cae-run.js';
import type { CaeProgress, CaeRequest, CaeResult, CaeStaticResult } from '@/utility/cae-run.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { themeManager } from '@/theme.js';
import { i18n } from '@/i18n.js';

const os = vi.hoisted(() => ({ alert: vi.fn(), post: vi.fn(), upload: vi.fn() }));
vi.mock('@/os.js', async original => ({ ...await original<object>(), alert: os.alert, post: os.post }));
vi.mock('@/i.js', async original => ({ ...await original<object>(), $i: { id: 'a', username: 'a', policies: { chatAvailability: 'available' } } }));
// ログインしていると、部品の読み込みで設定を取りに行く
vi.mock('@/utility/misskey-api.js', async original => ({ ...await original<object>(), misskeyApi: async (endpoint: string) => endpoint === 'i/registry/keys' ? [] : {} }));
vi.mock('@/utility/drive.js', () => ({ chooseDriveFile: vi.fn(), uploadFile: os.upload }));
// Worker の代わりに、その場で解く
vi.mock('@/utility/cae-client.js', () => ({
	startCae: (req: CaeRequest, progress?: (p: CaeProgress) => void) => ({ promise: Promise.resolve(runCae(JSON.parse(JSON.stringify(req)) as CaeRequest, progress)), cancel: () => {} }),
}));

const cae = i18n.ts._mech._cae;
const editor = i18n.ts._mech._caeEditor;
const edge = (i: number): CaeTarget => ({ kind: 'edge', i });
const vertex = (i: number): CaeTarget => ({ kind: 'vertex', i });
const flush = async () => { for (let i = 0; i < 6; i++) await nextTick(); };

function draw(component: Component, props: Record<string, unknown>) {
	const { container } = render(component, { global: { components, directives }, props });
	const find = (label: string) => [...container.querySelectorAll('button')].find(x => x.textContent.trim() === label);
	const button = (label: string) => {
		const b = find(label);
		if (b == null) throw new Error(`button not found: ${label}`);
		return b;
	};
	return { container, find, button };
}

beforeEach(() => {
	for (const f of Object.values(os)) f.mockReset();
	vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
	vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** 正 17 角形。辺 17 と頂点 17 で、条件を付けられる所が 34 ある */
function polygon(): CaeModel {
	const outline = Array.from({ length: 17 }, (_, i): Vec2 => [100 * Math.cos(2 * Math.PI * i / 17), 100 * Math.sin(2 * Math.PI * i / 17)]);
	return { ...parseCaeMfm('plate-hole')!.model, outline, holes: [], supports: [], loads: [] };
}

const places = Array.from({ length: 34 }, (_, i) => (i < 17 ? edge(i) : vertex(i - 17)));

describe('支えと熱の条件の上限', () => {
	test('上限まで付いていたら、新しい所には足せず、付いている所は替えられる', () => {
		let m = polygon();
		for (const t of places.slice(0, 32)) {
			expect(canSupport(m, t)).toBe(true);
			expect(canHeatBc(m, t)).toBe(true);
			m = setHeatBc(setSupport(m, t, 'xy'), t, { kind: 'temp', T: 1 });
		}
		expect(CAE_LIMITS.supports).toBe(32);
		expect(canSupport(m, places[32])).toBe(false);
		expect(canHeatBc(m, places[32])).toBe(false);
		expect(canSupport(m, places[0])).toBe(true);
		expect(canHeatBc(m, places[0])).toBe(true);
		m = setSupport(m, places[0], 'x');
		expect(supportOf(m, places[0])).toBe('x');
		expect(m.supports).toHaveLength(32);
	});

	test('編集ページでは、足せない理由を出す。別の所を選ぶと消える', async () => {
		let m = polygon();
		for (const t of places.slice(0, 32)) m = setHeatBc(setSupport(m, t, 'xy'), t, { kind: 'temp', T: 1 });
		window.sessionStorage.setItem(CAE_HANDOFF_KEY, JSON.stringify(m));
		const { container, button } = draw(XMechCae, { open: 'handoff' });
		// 絵を描いていないので、押した位置がそのまま形の座標になる
		const pick = (i: number) => fireEvent.pointerDown(container.querySelector('canvas')!, { clientX: m.outline[i][0], clientY: m.outline[i][1] });
		const alerts = () => [...container.querySelectorAll('[role="alert"]')].map(e => e.textContent);
		await pick(15);
		await fireEvent.click(button(editor.fix.x));
		expect(alerts()).toEqual([i18n.tsx._mech._caeEditor.supportLimit({ max: 32 })]);
		expect(button(editor.free).getAttribute('aria-pressed')).toBe('true');
		await pick(16);
		expect(alerts()).toEqual([]);
		// 付いている所を外すと、足せる
		await pick(14);
		await fireEvent.click(button(editor.free));
		await pick(15);
		await fireEvent.click(button(editor.fix.x));
		expect(alerts()).toEqual([]);
		expect(button(editor.fix.x).getAttribute('aria-pressed')).toBe('true');

		await fireEvent.click(button(cae.analysis.heat));
		await fireEvent.click(button(editor.heatKinds.temp));
		expect(alerts()).toEqual([i18n.tsx._mech._caeEditor.heatBcLimit({ max: 32 })]);
		await fireEvent.click(button(editor.heatKinds.none));
		expect(alerts()).toEqual([]);
	});
});

describe('保存しても開けないファイル', () => {
	test('小さすぎる欄の名前を出す', () => {
		const small = (src: string) => tooSmallLengths(parseCaeMfm(src)!.model);
		expect(small('plate-hole')).toEqual([]);
		expect(small('plate-hole t=0.001 r=0.001 mesh=0.001')).toEqual([]);
		expect(small('plate-hole t=0.0005')).toEqual(['thickness']);
		expect(small('plate-hole r=0.0005')).toEqual(['holeRadius']);
		expect(small('plate-hole mesh=0.0005')).toEqual(['meshSize']);
	});

	test.each(['t', 'r', 'mesh'] as const)('$[cae plate-hole %s=0.0005] は、保存と共有を理由を出して止める', async key => {
		const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
		const { button } = draw(XMechCae, { mfm: `plate-hole ${key}=0.0005` });
		await fireEvent.click(button(editor.save));
		await fireEvent.click(button(editor.share));
		expect(createObjectURL).not.toHaveBeenCalled();
		expect(os.upload).not.toHaveBeenCalled();
		const names = { t: editor.thickness, r: editor.holeRadius, mesh: editor.meshSize }[key];
		expect(os.alert.mock.calls.map(c => c[0].text)).toEqual(Array(2).fill(i18n.tsx._mech._caeEditor.saveTooSmall({ names, min: 0.001 })));
	});

	test('開ける値なら、保存も共有もでき、読み戻せる', async () => {
		const blobs: Blob[] = [];
		vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blobs.push(b as Blob); return 'blob:x'; });
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
		os.upload.mockImplementation((b: Blob) => { blobs.push(b); return { filePromise: Promise.resolve({ id: 'f' }) }; });
		const { button } = draw(XMechCae, { mfm: 'plate-hole t=0.001' });
		await fireEvent.click(button(editor.save));
		await fireEvent.click(button(editor.share));
		await flush();
		expect(os.alert).not.toHaveBeenCalled();
		expect(os.post).toHaveBeenCalledTimes(1);
		expect(blobs).toHaveLength(2);
		for (const b of blobs) expect(validateCaeModel(JSON.parse(await b.text()))?.thickness).toBe(0.001);
	});
});

test('目録の例は、降伏を超えない', () => {
	const example = MFM_CATALOG.find(e => e.name === 'cae')!.example;
	const p = parseCaeMfm(example.slice('$[cae '.length, -1))!;
	const r = runCae({ analysis: 'static', model: p.model });
	if (!r.ok || r.analysis !== 'static') throw new Error('static');
	// 応力集中係数は Heywood の式で 2 + (1 − 20/100)³ = 2.512（純断面）: 5 kN / 80 mm² × 2.512 = 157 MPa
	expect(Math.abs(r.field.maxMises / 157 - 1)).toBeLessThan(0.02);
	expect(r.field.maxMises).toBeLessThan(p.model.material.sy);
});

/** 内半径 ri・外半径 ro・長さ l の管。外面に 10 MPa */
function tube(ri: number, ro: number, l: number): CaeModel {
	return finalizeModel({ ...parseCaeMfm('cylinder')!.model, outline: [[ri, 0], [ro, 0], [ro, l], [ri, l]], pressures: [{ target: edge(1), p: 10 }], material: CAE_MATERIALS.steel });
}

describe('細長い管の細分化', () => {
	function refine(m: CaeModel) {
		const partials: CaeStaticResult[] = [];
		const r = runCae({ analysis: 'static', model: m, refine: true }, p => { if (p.partial != null) partials.push(p.partial); });
		const plain = runCae({ analysis: 'static', model: m });
		if (!r.ok || r.analysis !== 'static' || !plain.ok || plain.analysis !== 'static') throw new Error('static');
		return { r, plain, partials };
	}

	test('細分化しないときより悪くならない（ラメの式の内面の応力と比べる）', () => {
		for (const [ri, ro, l] of [[0.5, 2, 200], [1, 5, 500], [1, 10, 1000]] as const) {
			const { r, plain, partials } = refine(tube(ri, ro, l));
			const exact = 20 * ro * ro / (ro * ro - ri * ri);
			const err = (v: number) => Math.abs(v / exact - 1);
			expect(err(r.field.maxMises), `${ri}-${ro}, ${l}`).toBeLessThanOrEqual(err(plain.field.maxMises) + 1e-9);
			const { rounds } = r.adapt!;
			// 最後の回だけが、穴の面に節点を回したもの。誤差の目安は前の回より小さく、途中の結果としても渡る
			expect(rounds.map(q => q.bore === true)).toEqual(rounds.map((_, i) => i === rounds.length - 1));
			expect(rounds.at(-1)!.eta).toBeLessThan(rounds.at(-2)!.eta);
			expect(rounds.at(-1)!.nodes).toBeLessThanOrEqual(6000);
			expect(partials.at(-1)!.adapt).toEqual({ ...r.adapt!, stop: null });
		}
	}, 60_000);

	test('細分化のほうが良いとき、穴の面の節点を抑えていないとき、平面のときは足さない', () => {
		for (const m of [tube(0.5, 5, 300), tube(50, 100, 50), parseCaeMfm('cantilever')!.model]) {
			expect(refine(m).r.adapt!.rounds.some(q => q.bore)).toBe(false);
		}
	}, 60_000);

	test('画面の記録では、細分化の回と分けて出す', async () => {
		const { container, button } = draw(MkCaePanel, { model: tube(1, 5, 500), analysis: 'static' });
		await fireEvent.click(button(cae.solve));
		await flush();
		await fireEvent.click(button(cae.refine));
		await flush();
		const log = [...container.querySelectorAll('details > div')].map(e => e.textContent);
		expect(log).toHaveLength(4);
		expect(log[0]).toMatch(cae.adaptFirst);
		expect(log[2]).toMatch(i18n.tsx._mech._cae.adaptRound({ i: 2 }));
		expect(log[3]).toMatch(cae.adaptBore);
	}, 60_000);
});

describe('結果の画面', () => {
	async function solved(model: CaeModel, analysis: CaeRequest['analysis'] = 'static') {
		const p = draw(MkCaePanel, { model, analysis });
		expect(p.container.textContent).not.toContain(cae.poissonNote);
		await fireEvent.click(p.button(cae.solve));
		await flush();
		return p;
	}

	test('ポアソン比が 0.45 以上なら、平面ひずみと軸対称の応力にだけ注記を出す', async () => {
		const plate = parseCaeMfm('plate-hole load=5kN nu=0.45')!.model;
		for (const [model, analysis, shown] of [
			[parseCaeMfm('cylinder nu=0.49')!.model, 'static', true],
			[parseCaeMfm('cylinder nu=0.44')!.model, 'static', false],
			[withPlane(plate, 'strain'), 'static', true],
			[plate, 'static', false],
			[parseCaeMfm('cylinder nu=0.49 mode=heat')!.model, 'heat', false],
		] as const) {
			const { container } = await solved(model, analysis);
			expect(container.textContent.includes(cae.poissonNote)).toBe(shown);
			cleanup();
		}
	}, 60_000);

	test('量とモードの切り替えのボタンを 1 つのまとまりにし、細分化・再生のボタンは外に置く', async () => {
		for (const [src, first, outside] of [
			['plate-hole', cae.quantity.mises, cae.refine],
			['cantilever mode=modal', 'f1', cae.play],
			['column mode=buckling', 'λ1', cae.playBuckling],
			['plate-hole mode=heat time=10', cae.quantity.temp, cae.playHeat],
		] as const) {
			const p = parseCaeMfm(src)!;
			const { container, button } = await solved(p.model, p.analysis);
			const groups = [...container.querySelectorAll('[role="group"]')];
			expect(groups, src).toHaveLength(1);
			expect(groups[0].getAttribute('aria-label')).toBe(i18n.ts._mech._viewSwitch);
			expect(groups[0].contains(button(first))).toBe(true);
			expect([...groups[0].querySelectorAll('button')].every(b => b.hasAttribute('aria-pressed'))).toBe(true);
			expect(groups[0].contains(button(outside))).toBe(false);
			cleanup();
		}
	}, 60_000);

	test('テーマが替わったら図を塗り直し、外したあとは塗らない', async () => {
		const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
		const { unmount } = render(MkCaeView, { global: { components, directives }, props: { model: parseCaeMfm('plate-hole')!.model } });
		await flush();
		const before = getContext.mock.calls.length;
		expect(before).toBeGreaterThan(0);
		themeManager.emit('themeChanged');
		expect(getContext.mock.calls.length).toBe(before + 1);
		unmount();
		themeManager.emit('themeChanged');
		expect(getContext.mock.calls.length).toBe(before + 1);
	});
});

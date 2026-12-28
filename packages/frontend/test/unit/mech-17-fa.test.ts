/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の重い鎖・読み直せる形、サレン・キーの遮断周波数、CIF の結合と番号つきの対称操作（Mech-Misskey で追加）。
// 期待値は、手計算か、伝達関数を直に計算する別のコードから取る

import { describe, expect, test } from 'vitest';
import type { DynBody, DynDoc, Vec } from '@/utility/dyn-model.js';
import { addPolygon, setBodySize } from '@/utility/dyn-edit.js';
import { emptyDyn, exportDyn, isReadableShape, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import { DynSim, dynProblems } from '@/utility/dyn-solver.js';
import { circuitTf, solveCircuit } from '@/utility/circuit.js';
import type { CircuitInput } from '@/utility/circuit.js';
import { buildCrystal, readCif } from '@/utility/cif.js';
import { findElement, isNonmetal } from '@/utility/cif-elements.js';
import { FileSlicer } from '@/utility/preview-slicer.js';

/** 決まった順の乱数（0 以上 1 未満） */
function random(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 48271) % 2147483647;
		return s / 2147483647;
	};
}

const body = (id: string, o: Partial<DynBody> = {}): DynBody => ({ id, shape: { kind: 'circle', r: 0.02 }, x: 0, y: 0, c: 1, s: 0, vx: 0, vy: 0, w: 0, m: 1, fixed: false, mu: 0.5, e: 0, color: 0, ...o });
const ground = { body: null, x: 0, y: 0 };

/** 先におもりの付いた、棒の鎖。down なら真下に（わずかに横へずらして）つるし、そうでなければ水平から放す */
function rodChain(n: number, L: number, light: number, heavy: number, down: boolean): DynDoc {
	const at: Vec[] = Array.from({ length: n }, (_, i) => down ? [i === 0 ? 0.03 * L : 0, 0] : [(i + 1) * L, 0]);
	if (down) at.forEach((p, i) => {
		const [x, y] = i > 0 ? at[i - 1] : [0, 0];
		p[1] = y - Math.sqrt(L * L - (p[0] - x) ** 2);
	});
	return {
		...emptyDyn(),
		bodies: at.map(([x, y], i) => body(`b${i}`, { x, y, m: i === n - 1 ? heavy : light })),
		rods: at.map((_, i) => ({ id: `r${i}`, a: i > 0 ? { body: `b${i - 1}`, x: 0, y: 0 } : ground, b: { body: `b${i}`, x: 0, y: 0 }, L })),
	};
}

/** 板（長さ 0.2 m）をピンでつないだ鎖。水平から放す */
function pinChain(n: number, light: number, heavy: number): DynDoc {
	return {
		...emptyDyn(),
		bodies: Array.from({ length: n }, (_, i) => body(`b${i}`, { shape: { kind: 'box', w: 0.2, h: 0.04 }, x: 0.2 * i + 0.1, m: i === n - 1 ? heavy : light })),
		pins: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, a: i > 0 ? { body: `b${i - 1}`, x: 0.1, y: 0 } : ground, b: { body: `b${i}`, x: -0.1, y: 0 }, motor: null })),
	};
}

/** 棒の伸び（長さに対する割合）と、ピンのずれ [m] の最大 */
function gaps(d: DynDoc, sim: DynSim): [number, number] {
	const apart = (kind: 'rod' | 'pin', i: number) => {
		const j = sim.jointState(kind, i);
		return Math.hypot(j.bx - j.ax, j.by - j.ay);
	};
	return [Math.max(0, ...d.rods.map((r, i) => Math.abs(apart('rod', i) / r.L - 1))), Math.max(0, ...d.pins.map((_, i) => apart('pin', i)))];
}

function run(d: DynDoc, seconds: number): { sim: DynSim; rod: number; pin: number; rise: number } {
	expect(dynProblems(d)).toEqual([]);
	const sim = new DynSim(d);
	const start = sim.energy().total;
	let [rod, pin, rise] = [0, 0, 0];
	for (let i = 0; i < seconds * 60 && sim.status === 'ok'; i++) {
		sim.step();
		const [r, p] = gaps(d, sim);
		rod = Math.max(rod, r);
		pin = Math.max(pin, p);
		rise = Math.max(rise, sim.energy().total - start);
	}
	return { sim, rod, pin, rise };
}

describe('重い物を軽い鎖でつるす', () => {
	test.each([[5, 0.05, 0.01, 50], [8, 0.1, 0.01, 50], [4, 0.2, 0.01, 1000]])('%d 本 × %d m、%d kg の球と %d kg のおもり: 棒が伸びない', (n, L, light, heavy) => {
		const d = rodChain(n, L, light, heavy, true);
		const { sim, rod } = run(d, 10);
		expect(sim.status).toBe('ok');
		expect(rod).toBeLessThan(1e-3);
		// いちばん上の棒は、全部の重さを支える
		const load = 9.8 * (heavy + light * (n - 1));
		expect(Math.abs(sim.jointState('rod', 0).force / load - 1)).toBeLessThan(0.02);
	});

	test.each([[2, 1e5], [5, 1e4], [10, 1e4], [5, 1e5], [10, 1e5], [39, 1e5]])('横から放した棒の鎖（%d 本、質量比 %d）は、合っているか、ずれる前に止まる', (n, ratio) => {
		const { sim, rod, rise } = run(rodChain(n, 0.2, 0.01, 0.01 * ratio, false), 5);
		expect(['ok', 'strain']).toContain(sim.status);
		expect(rod).toBeLessThanOrEqual(0.05);
		expect(rise).toBeLessThan(1e-3 * 0.01 * ratio * 9.8 * 0.2 * n);
	});

	test.each([[5, 1e4], [38, 1000], [10, 1e5]])('横から放したピンの鎖（%d 枚、質量比 %d）', (n, ratio) => {
		const { sim, pin } = run(pinChain(n, 0.01, 0.01 * ratio), 5);
		expect(['ok', 'strain']).toContain(sim.status);
		// 板の外接円の半径 0.102 m の 2 割まで
		expect(pin).toBeLessThanOrEqual(0.0205);
	});

	test('止まったら、最後の正しい形のまま動かない', () => {
		const d = rodChain(10, 0.2, 0.01, 1000, false);
		const { sim, rod } = run(d, 5);
		expect(sim.status).toBe('strain');
		expect(rod).toBeLessThan(0.05);
		const before = JSON.stringify(d.bodies.map((_, i) => sim.body(i)));
		const t = sim.t;
		sim.step();
		expect(sim.t).toBe(t);
		expect(JSON.stringify(d.bodies.map((_, i) => sim.body(i)))).toBe(before);
	});

	test('両立しない速さで置いても、エネルギーは増えない', () => {
		// 同じ板 2 枚を 2 点のピンで固定し、片方だけ 20 rad/s で回す。一体で 10 rad/s になり、エネルギーは半分になる
		const plate = { shape: { kind: 'box' as const, w: 1, h: 0.1 } };
		const joint = (id: string, x: number) => ({ id, a: { body: 'a', x, y: 0 }, b: { body: 'b', x, y: 0 }, motor: null });
		const d: DynDoc = { ...emptyDyn(), g: [0, 0], bodies: [body('a', { ...plate, w: 20 }), body('b', plate)], pins: [joint('p', -0.4), joint('q', 0.4)] };
		const start = new DynSim(d).energy().total;
		const { sim, rise } = run(d, 1);
		expect(sim.status).toBe('ok');
		expect(rise).toBeLessThan(1e-9);
		expect(sim.body(0).w).toBeCloseTo(10, 3);
		expect(sim.body(1).w).toBeCloseTo(10, 3);
		expect(sim.energy().total / start).toBeCloseTo(0.5, 3);
	});
});

describe('力学の砂場の形とファイル', () => {
	test('置けた多角形は、必ず読み直せる', () => {
		const rnd = random(17);
		let placed = 0;
		for (let i = 0; i < 4000; i++) {
			const thin = 2 * 10 ** (-3 * rnd());
			// 楕円の上に順に置く（つぶれた形ほど薄い）
			const n = 3 + Math.floor(rnd() * 5);
			const pts = Array.from({ length: n }, (_, k): Vec => {
				const a = 2 * Math.PI * (k + 0.8 * rnd()) / n;
				return [Math.cos(a), thin * Math.sin(a)];
			});
			const r = addPolygon(emptyDyn(), pts, { m: 1, fixed: false });
			if (!r.ok) continue;
			placed++;
			expect(parseDyn(serializeDyn(r.doc)).ok, JSON.stringify(pts)).toBe(true);
		}
		expect(placed).toBeGreaterThan(1000);
	});

	test('薄すぎる形は置けない（面積は足りていても）', () => {
		// 1 m × 4 mm のくさび。厚みは 4 mm で、読むときの下限の 5 mm より薄い
		expect(addPolygon(emptyDyn(), [[0, 0], [1, 0], [1, 0.004]], { m: 1, fixed: false })).toEqual({ ok: false, reason: 'range' });
		expect(addPolygon(emptyDyn(), [[0, 0], [1, 0], [1, 0.008]], { m: 1, fixed: false }).ok).toBe(true);
		expect(isReadableShape({ kind: 'box', w: 0.01, h: 50 })).toBe(true);
		expect(isReadableShape({ kind: 'box', w: 0.009, h: 1 })).toBe(false);
		expect(isReadableShape({ kind: 'circle', r: Number.NaN })).toBe(false);
		expect(setBodySize({ ...emptyDyn(), bodies: [body('a')] }, 'a', 'r', 51).ok).toBe(false);
	});

	test('exportDyn は、読み直せるときだけ文字列を返す', () => {
		const d: DynDoc = { ...emptyDyn(), bodies: [body('a')] };
		expect(exportDyn(d)).toBe(serializeDyn(d));
		expect(exportDyn({ ...d, bodies: [body('a', { x: 101 })] })).toBeNull();
		expect(exportDyn({ ...d, title: 'あ'.repeat(101) })).toBeNull();
	});
});

describe('GBW を書いたサレン・キーの遮断周波数', () => {
	const gain = (input: CircuitInput, f: number): number => {
		const tf = circuitTf(input);
		const at = (p: readonly number[]) => {
			const w = 2 * Math.PI * f;
			let [re, im] = [0, 0];
			p.forEach((c, i) => {
				const v = c * w ** i * (i % 4 < 2 ? 1 : -1);
				if (i % 2 === 0) re += v;
				else im += v;
			});
			return Math.hypot(re, im);
		};
		return at(tf.num) / at(tf.den);
	};

	test('値が極端に離れていても見落とさない', () => {
		const r = solveCircuit({ kind: 'sk-low', parts: { R1: 178918884.98, R2: 29.251, C1: 0.0176, C2: 1e-13 }, gbw: 134.66 });
		expect(r?.cutoffs).toHaveLength(1);
	});

	test.each(['sk-low', 'sk-high'] as const)('%s: 値の範囲いっぱいの乱数で、細かく見て数えた数と合う', (kind) => {
		const rnd = random(5);
		const between = (lo: number, hi: number) => lo * (hi / lo) ** rnd();
		for (let i = 0; i < 400; i++) {
			const input: CircuitInput = { kind, parts: { R1: between(1e-3, 1e9), R2: between(1e-3, 1e9), C1: between(1e-13, 1), C2: between(1e-13, 1) }, gbw: between(1e2, 1e11) };
			const r = solveCircuit(input)!;
			let count = 0;
			let above = kind === 'sk-low';
			for (let k = -14 * 20; k <= 20 * 20; k++) {
				const now = gain(input, 10 ** (k / 20)) >= Math.SQRT1_2;
				if (now !== above) count++;
				above = now;
			}
			// 刻みより狭い山は、数えた側が見落とすことがある
			expect(r.cutoffs.length, JSON.stringify(input)).toBeGreaterThanOrEqual(count);
			for (const f of r.cutoffs) expect(gain(input, f)).toBeCloseTo(Math.SQRT1_2, 6);
			if (kind === 'sk-low') expect(r.cutoffs.length).toBeGreaterThan(0);
		}
	});
});

describe('CIF', () => {
	const slicer = () => new FileSlicer({ yieldFn: async () => {} });
	const read = (o: { a: number; atoms: string[]; ops?: string[]; group?: string; formula?: string }) => readCif(new TextEncoder().encode([
		'data_t', ...['a', 'b', 'c'].map(k => `_cell_length_${k} ${o.a}`), `_symmetry_space_group_name_H-M '${o.group ?? 'P 1'}'`,
		...(o.formula == null ? [] : [`_chemical_formula_sum '${o.formula}'`]),
		...(o.ops == null ? [] : ['loop_', '_symmetry_equiv_pos_as_xyz', ...o.ops]),
		'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', ...o.atoms, '',
	].join('\n')).buffer as ArrayBuffer, slicer());
	const pairs = async (o: Parameters<typeof read>[0]) => {
		const m = await buildCrystal(await read(o), 1, slicer());
		const out: Record<string, number> = {};
		for (let i = 0; i < m.bonds.length; i += 2) {
			const key = [m.bonds[i], m.bonds[i + 1]].map(k => m.elements[m.elementIndex[k]].symbol).sort().join('-');
			out[key] = (out[key] ?? 0) + 1;
		}
		return out;
	};

	test('非金属のある構造では、金属どうしを結ばない', async () => {
		// SrTiO3（a = 3.905 Å）: 単位胞の Ti（真ん中）から面の O へ 6 本、O から辺の両端の Sr へ 1 つの面に 4 本
		const perovskite = ['Sr1 0 0 0', 'Ti1 .5 .5 .5', 'O1 .5 .5 0', 'O2 .5 0 .5', 'O3 0 .5 .5'];
		expect(await pairs({ a: 3.905, atoms: perovskite })).toEqual({ 'O-Ti': 6, 'O-Sr': 24 });
		// 金属だけなら今までどおり。体心立方の鉄: 真ん中から角へ 8 本、角どうしの辺が 12 本
		expect(await pairs({ a: 2.866, atoms: ['Fe1 0 0 0', 'Fe2 .5 .5 .5'] })).toEqual({ 'Fe-Fe': 20 });
	});

	test('半金属は非金属の側', () => {
		for (const s of ['B', 'Si', 'Ge', 'As', 'Sb', 'Te', 'H', 'D', 'O', 'I']) expect(isNonmetal(findElement(s)!), s).toBe(true);
		for (const s of ['Li', 'Al', 'Ga', 'Sn', 'Fe', 'Pb', 'Bi', 'U']) expect(isNonmetal(findElement(s)!), s).toBe(false);
	});

	test('番号の付いた対称操作を読む', async () => {
		const plain = ['x,y,z', '-x,-y,z', 'y,x,-z', '-y,-x,-z+1/2'];
		const atoms = ['Fe1 .1 .2 .3'];
		const group = 'P 2';
		const want = (await read({ a: 8, atoms, group, ops: plain })).atoms.map(a => a.frac);
		expect(want).toHaveLength(4);
		const numbered = plain.map((s, i) => `${i + 1} ${s}`);
		expect((await read({ a: 8, atoms, group, ops: numbered })).atoms.map(a => a.frac)).toEqual(want);
		expect((await read({ a: 8, atoms, group, ops: numbered.map(s => `'${s}'`) })).atoms.map(a => a.frac)).toEqual(want);
		// 順に並んでいない数は番号とみなさず、断る
		await expect(read({ a: 8, atoms, group, ops: ['1 x,y,z', '3 -x,-y,z'] })).rejects.toMatchObject({ reason: 'symop' });
	});

	test('画面に出す文字は、長さを切る', async () => {
		const c = await read({ a: 5, atoms: ['Na1 0 0 0'], group: `P ${'  1'.repeat(200000)}`, formula: `Na ${'Cl '.repeat(200000)}` });
		expect(c.spaceGroup!.length).toBeLessThanOrEqual(101);
		expect(c.formula!.length).toBeLessThanOrEqual(201);
	});
});

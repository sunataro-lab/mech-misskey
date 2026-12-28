/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造（CIF）の読み取り・単位胞への展開・結合の試験。
// 例の CIF はここで手で書いたもの（格子定数は教科書の値）。原子の数は、ワイコフ位置の多重度から数えた

import { describe, expect, test } from 'vitest';
import type { CifCrystal, SymOp } from '@/utility/cif.js';
import { buildCrystal, parseCifNumber, parseSymOp, readCif } from '@/utility/cif.js';
import { elementOf, findElement } from '@/utility/cif-elements.js';
import { CIF_MAX_ATOMS, CIF_MAX_BONDS, CIF_MAX_BYTES, CIF_MAX_SITES, CIF_MAX_SYMOPS, CifError } from '@/utility/cif-limits.js';
import { FileSlicer, PreviewAbortError, PreviewTimeoutError } from '@/utility/preview-slicer.js';
import { ballRadius, crystalDetail, latticeLines } from '@/utility/crystal-viewer.js';

type Row = [label: string, x: number | string, y: number | string, z: number | string, occupancy?: number | string];
type Source = {
	cell: [number | string, number | string, number | string, number | string, number | string, number | string];
	group?: string;
	ops?: string[];
	atoms: Row[];
	extra?: string;
};

function cif(s: Source): string {
	const names = ['length_a', 'length_b', 'length_c', 'angle_alpha', 'angle_beta', 'angle_gamma'];
	const occupancy = s.atoms.some(a => a.length === 5);
	return [
		'data_test',
		...names.map((n, i) => `_cell_${n} ${s.cell[i]}`),
		...(s.group == null ? [] : [`_symmetry_space_group_name_H-M '${s.group}'`]),
		...(s.ops == null ? [] : ['loop_', '_symmetry_equiv_pos_as_xyz', ...s.ops.map(o => `'${o}'`)]),
		s.extra ?? '',
		'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', ...(occupancy ? ['_atom_site_occupancy'] : []),
		...s.atoms.map(a => (occupancy && a.length === 4 ? [...a, 1] : a).join(' ')),
		'',
	].join('\n');
}

const slicer = () => new FileSlicer({ yieldFn: async () => {} });
const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const read = (s: Source | string) => readCif(encode(typeof s === 'string' ? s : cif(s)), slicer());

async function errorOf(work: Promise<unknown>): Promise<string> {
	try {
		await work;
	} catch (err) {
		if (err instanceof CifError) return err.limit ?? err.reason;
		throw err;
	}
	return 'ok';
}

/** 恒等操作だけの体心・面心などの並進と、点群の操作の組み合わせ */
const withCentering = (ops: string[], shifts: [string, string, string][]) => ops.flatMap(op => shifts.map(s => op.split(',').map((t, i) => t + s[i]).join(',')));
const F: [string, string, string][] = [['', '', ''], ['', '+1/2', '+1/2'], ['+1/2', '', '+1/2'], ['+1/2', '+1/2', '']];
/** 立方晶の点群 23 の 12 個の操作 */
const T23 = ['x,y,z', '-x,-y,z', '-x,y,-z', 'x,-y,-z', 'z,x,y', 'z,-x,-y', '-z,-x,y', '-z,x,-y', 'y,z,x', '-y,z,-x', 'y,-z,-x', '-y,-z,x'];

const NACL: Source = { cell: ['5.6402(3)', '5.6402(3)', '5.6402(3)', 90, 90, 90], group: 'F m -3 m', ops: withCentering(T23, F), atoms: [['Na1', 0, 0, 0], ['Cl1', 0.5, 0.5, 0.5]] };
// F -4 3 m（閃亜鉛鉱の対称）の操作に、ダイヤモンドの (1/4, 1/4, 1/4) の反転を足したもののうち、並びを作るのに要る分
const DIAMOND: Source = { cell: [3.567, 3.567, 3.567, 90, 90, 90], group: 'F d -3 m', ops: withCentering([...T23, ...T23.map(op => op.split(',').map(t => `1/4${t.startsWith('-') ? t.replace('-', '+') : `-${t}`}`).join(','))], F), atoms: [['C1', 0, 0, 0]] };
/** α 石英（右手系の P 32 2 1） */
const QUARTZ: Source = {
	cell: [4.9134, 4.9134, 5.4052, 90, 90, 120], group: 'P 32 2 1',
	ops: ['x,y,z', '-y,x-y,z+2/3', '-x+y,-x,z+1/3', 'y,x,-z', 'x-y,-y,-z+1/3', '-x,-x+y,-z+2/3'],
	atoms: [['Si1', 0.4697, 0, 0.6667], ['O1', 0.4135, 0.2669, 0.7858]],
};
const RUTILE: Source = {
	cell: [4.5937, 4.5937, 2.9587, 90, 90, 90], group: 'P 42/m n m',
	ops: ['x,y,z', '-x,-y,z', '-y+1/2,x+1/2,z+1/2', 'y+1/2,-x+1/2,z+1/2', '-x+1/2,y+1/2,-z+1/2', 'x+1/2,-y+1/2,-z+1/2', 'y,x,-z', '-y,-x,-z',
		'-x,-y,-z', 'x,y,-z', 'y+1/2,-x+1/2,-z+1/2', '-y+1/2,x+1/2,-z+1/2', 'x+1/2,-y+1/2,z+1/2', '-x+1/2,y+1/2,z+1/2', '-y,-x,z', 'y,x,z'],
	atoms: [['Ti1', 0, 0, 0], ['O1', 0.3053, 0.3053, 0]],
};
/** マグネシウム（六方最密）。1/3 は 0.3333 と書く */
const MAGNESIUM: Source = {
	cell: [3.2094, 3.2094, 5.2108, 90, 90, 120], group: 'P 63/m m c',
	ops: ['x,y,z', '-y,x-y,z', '-x+y,-x,z', '-x,-y,z+1/2', 'y,-x+y,z+1/2', 'x-y,x,z+1/2', '-x,-y,-z', 'y,-x+y,-z', 'x-y,x,-z', 'x,y,-z+1/2', '-y,x-y,-z+1/2', '-x+y,-x,-z+1/2'],
	atoms: [['Mg1', 0.3333, 0.6667, 0.25]],
};
/** 単斜ジルコニア（P 21/c） */
const ZIRCONIA: Source = {
	cell: [5.1505, 5.2116, 5.3173, 90, 99.23, 90], group: 'P 1 21/c 1', ops: ['x,y,z', '-x,y+1/2,-z+1/2', '-x,-y,-z', 'x,-y+1/2,z+1/2'],
	atoms: [['Zr1', 0.2754, 0.0395, 0.2083], ['O1', 0.07, 0.3317, 0.3447], ['O2', 0.4496, 0.7569, 0.4792]],
};
/** ベンゼンの結晶（P b c a）。分子の真ん中が対称心にある */
const BENZENE: Source = {
	cell: [7.460, 9.666, 7.034, 90, 90, 90], group: 'P b c a',
	ops: ['x,y,z', '-x+1/2,-y,z+1/2', '-x,y+1/2,-z+1/2', 'x+1/2,-y+1/2,-z', '-x,-y,-z', 'x+1/2,y,-z+1/2', 'x,-y+1/2,z+1/2', '-x+1/2,y+1/2,z'],
	atoms: [['C1', -0.0569, 0.1387, -0.0054], ['C2', -0.1335, 0.0460, 0.1264], ['C3', 0.0774, 0.0925, -0.1295], ['H1', -0.0976, 0.2447, -0.0177], ['H2', -0.2409, 0.0794, 0.2218], ['H3', 0.1371, 0.1631, -0.2312]],
};

const cart = (c: CifCrystal, f: number[]) => [0, 1, 2].map(k => c.axes[0][k] * f[0] + c.axes[1][k] * f[1] + c.axes[2][k] * f[2]);

/** i 番の原子から見た近い順の距離（まわりの単位胞も入れる） */
function distances(c: CifCrystal, i: number): { d: number; symbol: string }[] {
	const out: { d: number; symbol: string }[] = [];
	for (const [j, other] of c.atoms.entries()) {
		for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let z = -2; z <= 2; z++) {
			if (i === j && x === 0 && y === 0 && z === 0) continue;
			const d = Math.hypot(...cart(c, [other.frac[0] + x - c.atoms[i].frac[0], other.frac[1] + y - c.atoms[i].frac[1], other.frac[2] + z - c.atoms[i].frac[2]]));
			out.push({ d, symbol: other.element.symbol });
		}
	}
	return out.sort((p, q) => p.d - q.d);
}

/** 近い順の、いちばん近いものと同じ距離（差 0.05 Å まで）の数 */
const nearest = (c: CifCrystal, i: number) => {
	const list = distances(c, i);
	return { d: list[0].d, n: list.filter(v => v.d < list[0].d + 0.05).length, symbol: list[0].symbol };
};

const counts = (c: CifCrystal) => Object.fromEntries(c.elements.map(e => [e.element.symbol, e.count]));

describe('単位胞の中の原子と最近接の距離', () => {
	test('食塩: 4 組、距離は a/2、配位数 6', async () => {
		const c = await read(NACL);
		expect(counts(c)).toEqual({ Na: 4, Cl: 4 });
		expect(c.symmetry).toBe('ok');
		for (let i = 0; i < 8; i++) {
			const near = nearest(c, i);
			expect(near.n).toBe(6);
			expect(near.d).toBeCloseTo(5.6402 / 2, 6);
			expect(near.symbol).not.toBe(c.atoms[i].element.symbol);
		}
	});

	test('ダイヤモンド: 8 個、距離は √3 a/4、配位数 4', async () => {
		const c = await read(DIAMOND);
		expect(counts(c)).toEqual({ C: 8 });
		for (let i = 0; i < 8; i++) {
			expect(nearest(c, i).n).toBe(4);
			expect(nearest(c, i).d).toBeCloseTo(Math.sqrt(3) * 3.567 / 4, 6);
		}
	});

	test('石英: SiO2 が 3 組。Si のまわりに O が 4 つ、O のまわりに Si が 2 つで、1.60〜1.62 Å', async () => {
		const c = await read(QUARTZ);
		expect(counts(c)).toEqual({ Si: 3, O: 6 });
		for (const [i, atom] of c.atoms.entries()) {
			const near = nearest(c, i);
			expect(near.n).toBe(atom.element.symbol === 'Si' ? 4 : 2);
			expect(near.d).toBeGreaterThan(1.595);
			expect(near.d).toBeLessThan(1.62);
		}
	});

	test('ルチル: TiO2 が 2 組。Ti のまわりの O は、手計算の 2 通りの距離に 4 つと 2 つ', async () => {
		const c = await read(RUTILE);
		expect(counts(c)).toEqual({ Ti: 2, O: 4 });
		const [a, z, u] = [4.5937, 2.9587, 0.3053];
		const equatorial = Math.hypot(Math.SQRT2 * (0.5 - u) * a, z / 2);
		const apical = Math.SQRT2 * u * a;
		const near = distances(c, c.atoms.findIndex(x => x.element.symbol === 'Ti')).slice(0, 6).map(v => v.d);
		for (const d of near.slice(0, 4)) expect(d).toBeCloseTo(equatorial, 5);
		for (const d of near.slice(4)) expect(d).toBeCloseTo(apical, 5);
	});

	test('六方最密のマグネシウム: 1/3 を 0.3333 と書いても 2 個。12 配位', async () => {
		const c = await read(MAGNESIUM);
		expect(c.atoms).toHaveLength(2);
		const near = distances(c, 0).slice(0, 12);
		expect(near[0].d).toBeCloseTo(Math.hypot(3.2094 / Math.sqrt(3), 5.2108 / 2), 3);
		expect(near[11].d).toBeCloseTo(3.2094, 6);
	});

	test('単斜ジルコニア: ZrO2 が 4 組。Zr は 7 配位で 2.05〜2.29 Å', async () => {
		const c = await read(ZIRCONIA);
		expect(counts(c)).toEqual({ Zr: 4, O: 8 });
		const near = distances(c, 0);
		expect(near.slice(0, 7).every(v => v.symbol === 'O' && v.d > 2.04 && v.d < 2.30)).toBe(true);
		expect(near[7].d).toBeGreaterThan(3);
	});

	test('ベンゼン: 分子が 4 つ。C のまわりは H が 1 つと C が 2 つ', async () => {
		const c = await read(BENZENE);
		expect(counts(c)).toEqual({ C: 24, H: 24 });
		for (const [i, atom] of c.atoms.entries()) {
			const near = distances(c, i).filter(v => v.d < 1.6).map(v => v.symbol).sort().join('');
			expect(near).toBe(atom.element.symbol === 'C' ? 'CCH' : 'C');
		}
	});

	test('a・b・c のベクトルの長さと角度は、書かれた値に戻る', async () => {
		const c = await read({ cell: [6.1, 7.3, 8.9, 78.5, 82.1, 69.4], ops: ['x,y,z'], atoms: [['Cu1', 0, 0, 0]] });
		const [a, b, z] = c.axes;
		const angle = (p: number[], q: number[]) => Math.acos((p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / Math.hypot(...p) / Math.hypot(...q)) * 180 / Math.PI;
		expect(Math.hypot(...a)).toBeCloseTo(6.1, 9);
		expect(Math.hypot(...b)).toBeCloseTo(7.3, 9);
		expect(Math.hypot(...z)).toBeCloseTo(8.9, 9);
		expect(angle(b, z)).toBeCloseTo(78.5, 9);
		expect(angle(a, z)).toBeCloseTo(82.1, 9);
		expect(angle(a, b)).toBeCloseTo(69.4, 9);
	});
});

describe('重なりの除き方', () => {
	const cell: Source['cell'] = [4, 4, 4, 90, 90, 90];

	test('別の行で同じ場所を分け合う元素は両方残し、占有率の高いほうを描く', async () => {
		const c = await read({ cell, ops: ['x,y,z', '-x,-y,-z'], atoms: [['Fe1', 0, 0, 0, 0.3], ['Ni1', 0, 0, 0, 0.7], ['O1', 0.5, 0.5, 0.5]] });
		expect(c.atoms.map(a => a.element.symbol)).toEqual(['Fe', 'Ni', 'O']);
		expect(c.drawn.map(i => c.atoms[i].element.symbol)).toEqual(['Ni', 'O']);
		expect(counts(c)).toEqual({ Fe: 1, Ni: 1, O: 1 });
		expect(c.partial).toBe(1);
	});

	test('周期の端をまたいで分け合う場所も 1 か所にまとめる（0 と 0.9999）', async () => {
		const c = await read({ cell, ops: ['x,y,z'], atoms: [['Fe1', 0.0001, 0.98, 0, 0.6], ['Ni1', 0.9999, 0.9801, 0, 0.4]] });
		expect(c.atoms).toHaveLength(2);
		expect(c.drawn).toHaveLength(1);
	});

	test('端のわずか内側と外側に分かれた 2 行も 1 か所にまとめる', async () => {
		// a = 4 Å なので、0.974 は端から 0.104 Å、0.976 は 0.096 Å
		const c = await read({ cell, ops: ['x,y,z'], atoms: [['Fe1', 0.974, 0, 0, 0.6], ['Ni1', 0.976, 0, 0, 0.4]] });
		expect(c.drawn).toHaveLength(1);
	});

	test('特別な位置から 0.02 ずれた原子（0.16 Å 離れる組）は、別の 2 つとして残す', async () => {
		const c = await read({ cell, ops: ['x,y,z', '-x,-y,-z'], atoms: [['O1', 0.02, 0, 0, 0.5]] });
		expect(c.atoms).toHaveLength(2);
	});

	test('違う乱れの組どうしは結合しない', async () => {
		const text = `data_a\n_cell_length_a 10\n_cell_length_b 10\n_cell_length_c 10\nloop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_disorder_group\n_atom_site_occupancy
C1 0.5 0.5 0.5 . 1\nO1A 0.62 0.5 0.5 1 0.5\nO1B 0.6 0.57 0.5 2 0.5\n`;
		const c = await read(text);
		const m = await buildCrystal(c, 1, slicer());
		expect([...m.bonds]).toEqual([0, 1, 0, 2]);
	});
});

describe('書き方', () => {
	const base = 'data_x\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 4\n';
	const atoms = 'loop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nNa1 0 0 0\nCl1 .5 .5 .5\n';

	test('誤差つきの数と、数でないもの', () => {
		expect(parseCifNumber('5.6402(3)')).toBe(5.6402);
		expect(parseCifNumber('-.25(12)')).toBe(-0.25);
		expect(parseCifNumber('1.5e-1')).toBe(0.15);
		expect(parseCifNumber('90.')).toBe(90);
		for (const bad of ['?', '.', '', '5.6402(3', '(3)', '1,5', '0x10', 'NaN', 'Infinity', '1e999', '1'.repeat(41)]) expect(parseCifNumber(bad)).toBeNull();
	});

	test('引用符・セミコロンの複数行・コメント・CRLF・古い名前と新しい名前・大文字', async () => {
		const c = await read([
			'#\\#CIF_1.1', '# data_fake はコメント', 'DATA_global', '_publ_author_name \'O\'Neill, H. St. C.\'', '_publ_section_comment', ';loop_', '_atom_site_label', ' data_no', ';',
			'data_I', '_CELL_LENGTH_A 5.64(1)', '_cell_length_b 5.64 # コメント', '_cell_length_c', ' 5.64', '_space_group_name_H-M_alt "F m -3 m"', '_space_group_IT_number 225',
			'_chemical_formula_sum', ';', 'Na Cl', ';',
			'LOOP_', '_space_group_symop_id', '_space_group_symop_operation_xyz', '1 x,y,z', '2 \'x, y+1/2, z+1/2\'', '3 "1/2+X, Y, 1/2+Z"', '4 x+.5,y+0.50,z',
			'loop_', '_atom_site_label', '_atom_site_type_symbol', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
			'M1 Na1+ 0.0000 0.0000 0.0000', 'M2 Cl1- 0.5000 0.5000 0.5000', '#END',
		].join('\r\n'));
		expect(counts(c)).toEqual({ Na: 4, Cl: 4 });
		expect(c.formula).toBe('Na Cl');
		expect(c.spaceGroup).toBe('F m -3 m');
		expect(c.spaceGroupNumber).toBe(225);
		expect(c.cellText).toEqual(['5.64(1)', '5.64', '5.64', '90', '90', '90']);
	});

	test('座標が ? の行は省いて数える', async () => {
		const c = await read(`${base}${atoms}H1 ? ? ?\n`);
		expect(c.atoms).toHaveLength(2);
		expect(c.skipped).toBe(1);
	});

	test('対称の分が足りない印', async () => {
		const at = (extra: string) => read(`${base}${extra}${atoms}`).then(c => c.symmetry);
		expect(await at('')).toBe('unknown');
		expect(await at('_symmetry_equiv_pos_as_xyz x,y,z\n')).toBe('ok');
		expect(await at('_symmetry_space_group_name_H-M \'P 1\'\n')).toBe('ok');
		expect(await at('_symmetry_Int_Tables_number 1\n')).toBe('ok');
		expect(await at('_symmetry_space_group_name_H-M \'P 1 21/c 1\'\n')).toBe('lacking');
		expect(await at('_space_group_IT_number 225\n')).toBe('lacking');
		expect(await at('_space_group_name_H-M_alt \'F m -3 m\'\n_space_group_symop_operation_xyz x,y,z\n')).toBe('lacking');
		expect(await at('_space_group_name_H-M_alt \'P -1\'\nloop_\n_space_group_symop_operation_xyz\nx,y,z\n-x,-y,-z\n')).toBe('ok');
	});

	test('元素の決め方', () => {
		const of = (text: string, formula = '') => elementOf(text, new Set(formula.toLowerCase().match(/[a-z]+/g) ?? [])).symbol;
		expect(['Na1+', 'O2-', 'Fe3+', 'Cl1', 'C12A', 'OW1', 'D1', 'Q5'].map(t => of(t))).toEqual(['Na', 'O', 'Fe', 'Cl', 'C', 'O', 'D', '?']);
		expect(of('CA1', 'C6 H12 O6')).toBe('C');
		expect(of('CA1', 'Ca C O3')).toBe('Ca');
		expect(of('NA1')).toBe('Na');
		expect(findElement('c')?.radius).toBe(0.76);
		expect(findElement('Cm')?.radius).toBe(1.69);
		expect(findElement('Bk')?.radius).toBeNull();
	});
});

describe('対称操作', () => {
	const flat = (op: SymOp) => [...op.r, ...op.t.map(v => Math.round(v * 1e6) / 1e6)];

	test('いろいろな書き方', () => {
		expect(flat(parseSymOp('x-y, x, z+1/3'))).toEqual([1, -1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.333333]);
		expect(flat(parseSymOp('1/2-X,.25+Y,-Z-0.5'))).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1, 0.5, 0.25, -0.5]);
		expect(flat(parseSymOp('+x,2*x-y,z+3/2'))).toEqual([1, 0, 0, 2, -1, 0, 0, 0, 1, 0, 0, 0.5]);
	});

	test('読まないもの', () => {
		for (const bad of [
			'', 'x,y', 'x,y,z,x', 'x,y,', 'x,x,z', '2x,y,z', 'x/2,2y,z', '3x,y,z', 'x y,z,z', 'xy,y,z', 'x+-y,y,z', 'x+,y,z', 'x,y,z+1/0', 'x,y,z+1/', 'x,y,w', 'a,b,c',
			'x,y,alert(1)', 'x,y,z;1', 'x**2,y,z', '1e5x,y,z', `x,y,z${'+1'.repeat(60)}`, 'constructor,y,z', '0x,y,z',
		]) expect(() => parseSymOp(bad), bad).toThrow(CifError);
	});
});

describe('断るもの', () => {
	const cell: Source['cell'] = [4, 4, 4, 90, 90, 90];
	const one: Row[] = [['Na1', 0, 0, 0]];

	test('CIF でない・原子が無い・分率座標が無い', async () => {
		expect(await errorOf(read(''))).toBe('notCif');
		expect(await errorOf(read('hello world'))).toBe('notCif');
		expect(await errorOf(read('data_a\0'))).toBe('notCif');
		expect(await errorOf(read('data_a\n_cell_length_a 5\n'))).toBe('noAtoms');
		expect(await errorOf(read('data_1ABC\n_cell.length_a 50\nloop_\n_atom_site.group_PDB\n_atom_site.type_symbol\n_atom_site.Cartn_x\nATOM N 27.3\n'))).toBe('noFract');
	});

	test('途中で切れたファイル', async () => {
		const text = cif(ZIRCONIA);
		expect(await errorOf(read(text.slice(0, text.indexOf('0.4792') - 1)))).toBe('broken');
		expect(await errorOf(read(text.slice(0, text.indexOf('x,-y+1/2') + 3)))).toBe('broken');
		expect(await errorOf(read('data_a\n_x\n;text\n more'))).toBe('broken');
		expect(await errorOf(read('data_a\n_x'))).toBe('broken');
	});

	test('格子定数の誤り', async () => {
		for (const bad of [
			['?', 4, 4, 90, 90, 90], [0, 4, 4, 90, 90, 90], [-4, 4, 4, 90, 90, 90], [1001, 4, 4, 90, 90, 90], [4, 4, 4, 0, 90, 90], [4, 4, 4, 90, 180, 90],
			[4, 4, 4, 120, 120, 120], [4, 4, 4, 30, 30, 90], [4, 4, 4, 90, 90, 1], ['abc', 4, 4, 90, 90, 90],
		] as Source['cell'][]) expect(await errorOf(read({ cell: bad, atoms: one })), bad.join()).toBe('cell');
	});

	test('上限ちょうどと 1 つ上', async () => {
		const grid = (n: number): Row[] => Array.from({ length: n }, (_, i) => ['He1', (i % 20) / 20, (Math.floor(i / 20) % 20) / 20, Math.floor(i / 400) / 20]);
		const wide: Source['cell'] = [60, 60, 60, 90, 90, 90];
		expect((await read({ cell: wide, atoms: grid(CIF_MAX_SITES) })).atoms).toHaveLength(CIF_MAX_SITES);
		expect(await errorOf(read({ cell: wide, atoms: grid(CIF_MAX_SITES + 1) }))).toBe('sites');
		const ops = (n: number) => Array.from({ length: n }, () => 'x,y,z');
		expect(await errorOf(read({ cell, ops: ops(CIF_MAX_SYMOPS), atoms: one }))).toBe('ok');
		expect(await errorOf(read({ cell, ops: ops(CIF_MAX_SYMOPS + 1), atoms: one }))).toBe('symops');
		// 2000 行 × 3 = 6000 個になる
		expect(await errorOf(read({ cell: wide, ops: ['x,y,z', 'x+1/60,y,z', 'x+1/30,y,z'], atoms: grid(2000) }))).toBe('atoms');
		expect(await errorOf(readCif(new ArrayBuffer(CIF_MAX_BYTES + 1), slicer()))).toBe('bytes');
	});

	test('閉じたときと、時間の上限', async () => {
		const abort = new AbortController();
		const data = encode(cif({ cell: [60, 60, 60, 90, 90, 90], ops: Array.from({ length: 200 }, (_, i) => `x,y,z+${i}/999`), atoms: Array.from({ length: 20 }, (_, i) => ['C1', i / 20, 0, 0] as Row) }));
		let t = 0;
		await expect(readCif(data, new FileSlicer({ signal: abort.signal, now: () => t += 40, yieldFn: async () => abort.abort() }))).rejects.toThrow(PreviewAbortError);
		t = 0;
		await expect(readCif(data, new FileSlicer({ now: () => t += 6000, yieldFn: async () => {} }))).rejects.toThrow(PreviewTimeoutError);
	});
});

describe('図の原子と結合', () => {
	test('食塩: 1×1×1 は端も描いて 27 個・結合 54 本、2×2×2 は 125 個・300 本', async () => {
		const c = await read(NACL);
		// 端も入れると、(2n + 1) 個ずつの格子点。隣どうしの辺は 3 × 2n × (2n + 1)²
		for (const n of [1, 2, 3]) {
			const m = await buildCrystal(c, n, slicer());
			expect([m.repeat, m.edges]).toEqual([n, true]);
			expect(m.elementIndex).toHaveLength((2 * n + 1) ** 3);
			expect(m.bonds).toHaveLength(2 * 3 * 2 * n * (2 * n + 1) ** 2);
			expect(m.positions).toHaveLength((2 * n + 1) ** 3 * 3);
			expect(Math.max(...m.positions)).toBeCloseTo(5.6402 * n, 4);
		}
	});

	test('ダイヤモンド: 端も描いて 18 個、結合 16 本', async () => {
		const m = await buildCrystal(await read(DIAMOND), 1, slicer());
		expect(m.elementIndex).toHaveLength(18);
		expect(m.bonds).toHaveLength(32);
	});

	test('原子が多いと繰り返しを減らし、1 つでも端の分で超えるときは端をやめる', async () => {
		const grid = (n: number, step: number): Row[] => Array.from({ length: n }, (_, i) => ['He1', (i % step) / step, (Math.floor(i / step) % step) / step, Math.floor(i / step / step) / step]);
		const cell: Source['cell'] = [60, 60, 60, 90, 90, 90];
		// 7³ = 343 個。2×2×2 は 15³ = 3375、3×3×3 は 22³ = 10648
		const seven = await buildCrystal(await read({ cell, atoms: grid(343, 7) }), 3, slicer());
		expect([seven.repeat, seven.edges, seven.elementIndex.length]).toEqual([2, true, 3375]);
		// 0 の面に集めて 2000 × 2 行ぶん = 4000 個。端も描くと 8000 個を超える
		const plane: Row[] = Array.from({ length: 2000 }, (_, i) => ['He1', 0, (i % 50) / 50 + 0.005, Math.floor(i / 50) / 80 + 0.005]);
		const flat = await read({ cell, ops: ['x,y,z', 'x,y,z+1/2'], atoms: plane });
		expect(flat.atoms).toHaveLength(4000);
		const m = await buildCrystal(flat, 1, slicer());
		expect([m.repeat, m.edges, m.elementIndex.length]).toEqual([1, false, 4000]);
	});

	test('結合が多すぎるものは断る。升に分けた探し方は、総当たりと同じ本数', async () => {
		const dense: Row[] = Array.from({ length: 2000 }, (_, i) => ['C1', (i % 13) / 13, (Math.floor(i / 13) % 13) / 13, Math.floor(i / 169) / 13]);
		const c = await read({ cell: [8, 8, 8, 90, 90, 90], atoms: dense });
		expect(await errorOf(buildCrystal(c, 1, slicer()))).toBe('bonds');

		const b = await read(BENZENE);
		const m = await buildCrystal(b, 2, slicer());
		let brute = 0;
		const n = m.elementIndex.length;
		const radius = [0.76, 0.31];
		for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
			const d = Math.hypot(...[0, 1, 2].map(k => m.positions[i * 3 + k] - m.positions[j * 3 + k]));
			if (d >= 0.4 && d <= radius[m.elementIndex[i]] + radius[m.elementIndex[j]] + 0.4) brute++;
		}
		expect(m.bonds.length / 2).toBe(brute);
		expect(brute).toBeLessThan(CIF_MAX_BONDS);
	});

	test('3D の部品の決まり', () => {
		expect(ballRadius(1.66, 'space')).toBe(1.66);
		expect(ballRadius(1.66, 'ball')).toBeCloseTo(0.664, 9);
		expect(ballRadius(0.31, 'ball')).toBe(0.2);
		expect(ballRadius(null, 'space')).toBe(1);
		const triangles = (atoms: number) => {
			const { sphere: [w, h] } = crystalDetail(atoms);
			return atoms * 2 * w * (h - 1);
		};
		for (const n of [400, 1500, CIF_MAX_ATOMS]) expect(triangles(n)).toBeLessThan(1_000_000);
		// 1 つの単位胞は 12 本、n × n × n では 3 (n + 1)² 本
		expect(latticeLines([[1, 0, 0], [0, 1, 0], [0, 0, 1]], 1)).toHaveLength(12 * 6);
		expect(latticeLines([[1, 0, 0], [0, 1, 0], [0, 0, 1]], 3)).toHaveLength(48 * 6);
	});
});

describe('乱れた入力', () => {
	/** 決まった乱数（線形合同法） */
	function random(seed: number) {
		let s = seed >>> 0;
		return (n: number) => {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			return Math.floor(s / 2 ** 32 * n);
		};
	}

	test('正しいファイルのバイトを変えた 1000 個で、決めた例外のほかは出ず、時間内に終わる', async () => {
		const sources = [NACL, QUARTZ, ZIRCONIA, BENZENE].map(s => new Uint8Array(encode(cif(s))));
		const rnd = random(20261228);
		const seen = new Map<string, number>();
		const started = performance.now();
		for (let k = 0; k < 1000; k++) {
			const data = [...sources[rnd(sources.length)]];
			for (let e = rnd(6) + 1; e > 0; e--) {
				const at = rnd(data.length);
				switch (rnd(5)) {
					case 0: data[at] = rnd(256); break;
					case 1: data.splice(at, rnd(30)); break;
					case 2: data.splice(at, 0, ...'0123456789.-+/,\'";#_?xyz \n'.split('').slice(rnd(20)).map(ch => ch.charCodeAt(0))); break;
					case 3: data.length = Math.max(1, at); break;
					default: data.splice(at, 0, ...data.slice(rnd(data.length), rnd(data.length)));
				}
			}
			let result = 'ok';
			try {
				const c = await readCif(new Uint8Array(data).buffer as ArrayBuffer, slicer());
				const m = await buildCrystal(c, 3, slicer());
				expect(m.positions.every(v => Number.isFinite(v))).toBe(true);
				expect(m.elementIndex.length).toBeLessThanOrEqual(CIF_MAX_ATOMS);
				expect(m.bonds.length).toBeLessThanOrEqual(CIF_MAX_BONDS * 2);
			} catch (err) {
				if (!(err instanceof CifError)) throw err;
				result = err.reason;
			}
			seen.set(result, (seen.get(result) ?? 0) + 1);
		}
		expect(performance.now() - started).toBeLessThan(60_000);
		// 読めたものと断ったものの両方がある
		expect(seen.get('ok')).toBeGreaterThan(50);
		expect(seen.size).toBeGreaterThan(4);
	}, 90_000);

	test('時間を食わせる 2 MB のファイルも、10 秒より早く終わる', async () => {
		const fill = (head: string, unit: string) => encode(head + unit.repeat(Math.floor((CIF_MAX_BYTES - head.length) / unit.length)));
		const head = 'data_a\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 4\n';
		for (const data of [
			fill(head, '\' '), fill(head, '_a 1 '), fill(head, ';\n'), fill(head, '#'), fill(`${head}loop_\n_x\n`, '1 '), fill(`${head}_x `, '1'),
			fill('', 'data_a '), fill(`${head}loop_\n_atom_site_fract_x\n`, '1'), fill(`${head}loop_ `, '_a '), fill(`${head}_x '`, 'a\''),
		]) {
			const started = performance.now();
			await errorOf(readCif(data, slicer()));
			expect(performance.now() - started).toBeLessThan(5000);
		}
	}, 60_000);
});

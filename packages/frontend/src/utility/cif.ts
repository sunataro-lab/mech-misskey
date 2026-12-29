/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造のファイル（CIF）を読み、単位胞の中に広げて結合を引く（Mech-Misskey で追加）。three.js は使わない。
// 書き方の出典: IUCr, "CIF Version 1.1 Working specification: File Syntax",
// https://www.iucr.org/resources/cif/spec/version1.1/cifsyntax

import type { CifElement } from '@/utility/cif-elements.js';
import type { FileSlicer } from '@/utility/preview-slicer.js';
import { elementOf, isNonmetal } from '@/utility/cif-elements.js';
import { CIF_MAX_ATOMS, CIF_MAX_BONDS, CIF_MAX_BYTES, CIF_MAX_SITES, CIF_MAX_SYMOPS, CifError, overCifLimit } from '@/utility/cif-limits.js';

type Vec3 = [number, number, number];

/**
 * 同じ場所とみなす距離 [Å]。1/3 を 0.3333 と書くとずれは a = 30 Å でも 0.01 Å より小さく、
 * 0.33 と書いても a = 8 Å くらいまでは 0.1 Å に収まる
 */
const SAME_PLACE = 0.1;
/** 共有結合半径の和に足す余裕 [Å] */
const BOND_SLACK = 0.4;
/** これより近いものは結合にしない [Å]（分け合う場所など） */
const BOND_MIN = 0.4;
/** 格子面の間隔の下限 [Å]。これより薄い単位胞は、同じ場所かどうかを決められない */
const MIN_SPACING = 0.5;
const MAX_LENGTH = 1000;
const MAX_COORD = 100;
/** 数や対称操作として読む文字の長さの上限 */
const MAX_NUMBER_TEXT = 40;
const MAX_SYMOP_TEXT = 100;
/** 画面に出す文字の長さの上限（空間群の名前・化学式） */
const MAX_GROUP_TEXT = 100;
const MAX_FORMULA_TEXT = 200;

export type CifAtom = {
	element: CifElement;
	label: string;
	occupancy: number;
	/** 乱れの組（0 は組なし）。違う組どうしは同時には居ないので、結合を引かない */
	disorder: number;
	/** 分率座標。0 以上 1 未満（1 に近いものは 0 の側に寄せるので、わずかに負になることがある） */
	frac: Vec3;
};

export type CifCrystal = {
	/** 化学式（書かれているまま。長いものは途中まで） */
	formula: string | null;
	/** 空間群の名前（書かれているまま。長いものは途中まで） */
	spaceGroup: string | null;
	spaceGroupNumber: number | null;
	/** a, b, c [Å]、α, β, γ [°]（書かれているまま） */
	cellText: string[];
	/** a・b・c のベクトル [Å]（a は x の向き、b は xy 面の中） */
	axes: [Vec3, Vec3, Vec3];
	/** 格子面 (100)・(010)・(001) の間隔 [Å] */
	spacing: Vec3;
	/** ok / lacking P1 でないのに対称操作が無い / unknown 対称操作も空間群も書かれていない */
	symmetry: 'ok' | 'lacking' | 'unknown';
	/** 単位胞の中の原子。同じ場所を分け合う元素も、それぞれ入っている */
	atoms: CifAtom[];
	/** 描く原子（atoms の番号）。同じ場所を分け合うものは、占有率のいちばん高いもの */
	drawn: number[];
	/** 占有率が 1 でないか、違う元素が分け合う場所の数 */
	partial: number;
	/** 単位胞の中の、元素ごとの場所の数 */
	elements: { element: CifElement; count: number }[];
	/** 座標が書かれていないので省いた行の数 */
	skipped: number;
};

export type CrystalModel = {
	/** 実際に繰り返した数。上限を超えるときは、頼んだ数より小さい */
	repeat: number;
	/** 0 の面にある原子を、反対の端の面にも描いたか */
	edges: boolean;
	axes: [Vec3, Vec3, Vec3];
	elements: CifElement[];
	/** 原子ごとの、elements の番号 */
	elementIndex: Uint8Array;
	/** 原子の座標 [Å]（x, y, z の順に 3 つずつ） */
	positions: Float32Array;
	/** 結合（原子の番号を 2 つずつ） */
	bonds: Uint16Array;
};

// ---- 字句 ----

const enum Token { End, Word, Quoted }

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x09;

class Lexer {
	public pos = 0;
	/** いま読んだ値（引用符や区切りのセミコロンは除いてある） */
	public value = '';

	/** 改行は \n にそろえてあること */
	constructor(private readonly text: string) {}

	next(): Token {
		const { text } = this;
		const end = text.length;
		let p = this.pos;
		for (;;) {
			while (p < end && isSpace(text.charCodeAt(p))) p++;
			if (p >= end) {
				this.pos = end;
				return Token.End;
			}
			if (text[p] !== '#') break;
			p = text.indexOf('\n', p);
			if (p < 0) p = end;
		}
		const c = text[p];
		if (c === ';' && (p === 0 || text[p - 1] === '\n')) {
			const close = text.indexOf('\n;', p);
			if (close < 0) throw new CifError('broken', 'unclosed text field');
			this.value = text.slice(p + 1, close);
			this.pos = close + 2;
			return Token.Quoted;
		}
		if (c === '\'' || c === '"') {
			// 引用符は、後ろが空白のものだけが閉じ（'a dog's life' は 1 つの値）
			let q = p + 1;
			while (q < end && text[q] !== '\n' && !(text[q] === c && (q + 1 === end || isSpace(text.charCodeAt(q + 1))))) q++;
			if (text[q] !== c) throw new CifError('broken', 'unclosed quote');
			this.value = text.slice(p + 1, q);
			this.pos = q + 1;
			return Token.Quoted;
		}
		let q = p + 1;
		while (q < end && !isSpace(text.charCodeAt(q))) q++;
		this.value = text.slice(p, q);
		this.pos = q;
		return Token.Word;
	}
}

// ---- 項目 ----

const CELL_TAGS = ['_cell_length_a', '_cell_length_b', '_cell_length_c', '_cell_angle_alpha', '_cell_angle_beta', '_cell_angle_gamma'];
const FRACT_TAGS = ['_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z'];
const SYMOP_TAGS = ['_space_group_symop_operation_xyz', '_symmetry_equiv_pos_as_xyz'];
const GROUP_NAME_TAGS = ['_space_group_name_h-m_alt', '_symmetry_space_group_name_h-m', '_space_group_name_h-m_full', '_space_group_name_h-m_ref'];
const HALL_TAGS = ['_space_group_name_hall', '_symmetry_space_group_name_hall'];
const GROUP_NUMBER_TAGS = ['_space_group_it_number', '_symmetry_int_tables_number'];
const OTHER_ATOM_TAGS = ['_atom_site_label', '_atom_site_type_symbol', '_atom_site_cartn_x'];
const WANTED = new Set([
	...CELL_TAGS, ...FRACT_TAGS, ...SYMOP_TAGS, ...GROUP_NAME_TAGS, ...HALL_TAGS, ...GROUP_NUMBER_TAGS, ...OTHER_ATOM_TAGS,
	'_atom_site_occupancy', '_atom_site_disorder_group', '_chemical_formula_sum',
]);

/** 使う項目の値。1 つだけの項目も、長さ 1 の列にする */
type Columns = Map<string, string[]>;

/** 大文字と小文字、`_cell_length_a` と `_cell.length_a` の違いをなくす */
const normalizeTag = (word: string) => word.length > 60 ? '' : word.toLowerCase().replaceAll('.', '_');

/** 原子のある最初のデータブロックの項目を返す */
async function readBlock(text: string, slicer: FileSlicer): Promise<Columns> {
	const lexer = new Lexer(text);
	let columns: Columns = new Map();
	let hasBlock = false;
	let noFract = false;
	/** いまのブロックを使うなら true */
	const usable = () => {
		if (FRACT_TAGS.some(tag => (columns.get(tag)?.length ?? 0) > 0)) return true;
		if (OTHER_ATOM_TAGS.some(tag => (columns.get(tag)?.length ?? 0) > 0)) noFract = true;
		return false;
	};
	const add = (tag: string): string[] | null => {
		if (!WANTED.has(tag)) return null;
		if (columns.has(tag)) throw new CifError('broken', `duplicate ${tag}`);
		const column: string[] = [];
		columns.set(tag, column);
		return column;
	};

	let count = 0;
	let token = lexer.next();
	const advance = async () => {
		if ((++count & 1023) === 0 && slicer.due()) await slicer.pause(lexer.pos / text.length * 0.5);
		token = lexer.next();
	};
	const reserved = () => /^(?:data_|save_|loop_$|global_$|stop_$)/i.test(lexer.value.slice(0, 8));
	const isValue = () => token === Token.Quoted || (token === Token.Word && lexer.value[0] !== '_' && !reserved());

	while (token !== Token.End) {
		const word = lexer.value;
		if (token === Token.Word && /^data_/i.test(word.slice(0, 5))) {
			if (usable()) return columns;
			columns = new Map();
			hasBlock = true;
			await advance();
		} else if (!hasBlock) {
			throw new CifError('notCif');
		} else if (token === Token.Word && word.toLowerCase() === 'loop_') {
			await advance();
			const loop: (string[] | null)[] = [];
			while (token === Token.Word && lexer.value[0] === '_') {
				loop.push(add(normalizeTag(lexer.value)));
				await advance();
			}
			let n = 0;
			for (; isValue(); n++) {
				loop[n % loop.length]?.push(lexer.value);
				await advance();
			}
			// 途中で切れたファイルや、項目と値の数が合わない表
			if (loop.length === 0 || n % loop.length !== 0) throw new CifError('broken', 'loop');
		} else if (token === Token.Word && word[0] === '_') {
			const column = add(normalizeTag(word));
			await advance();
			if (!isValue()) throw new CifError('broken', `no value for ${word.slice(0, 60)}`);
			column?.push(lexer.value);
			await advance();
		} else if (token === Token.Word && reserved()) {
			// save_ の枠（辞書のファイルにある）や stop_ は、中身を見ずに進む
			await advance();
		} else {
			throw new CifError('broken', 'a value without a name');
		}
	}
	if (usable()) return columns;
	if (!hasBlock) throw new CifError('notCif');
	throw new CifError(noFract ? 'noFract' : 'noAtoms');
}

// ---- 値 ----

const isBlank = (s: string) => s === '' || s === '?' || s === '.';

/** 画面に出す文字。空白をまとめる前に、決まった長さで切る */
const shorten = (s: string, max: number) => {
	const t = s.trim();
	return t.slice(0, max).replace(/\s+/g, ' ') + (t.length > max ? '…' : '');
};

/** 数を読む。5.6402(3) の括弧は最後の桁の誤差なので捨てる。数でなければ null */
export function parseCifNumber(text: string): number | null {
	if (text.length > MAX_NUMBER_TEXT) return null;
	const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?:\(\d+\))?$/.exec(text.trim());
	if (m == null) return null;
	const v = Number(m[1]);
	return Number.isFinite(v) ? v : null;
}

/** r は 3×3 を行ごとに並べたもの */
export type SymOp = { r: number[]; t: Vec3 };

/** 対称操作（x-y, x, z+1/3）を読む。係数は -2〜2 の整数、並進は分数か小数。体積を変えるものは読まない */
export function parseSymOp(source: string): SymOp {
	const fail = () => new CifError('symop', source.slice(0, 60));
	if (source.length > MAX_SYMOP_TEXT) throw fail();
	const rows = source.replace(/\s/g, '').toLowerCase().split(',');
	if (rows.length !== 3) throw fail();
	const r = [0, 0, 0, 0, 0, 0, 0, 0, 0];
	const t: Vec3 = [0, 0, 0];
	rows.forEach((row, i) => {
		const term = /([+-]?)(\d{1,6}(?:\.\d{0,20})?|\.\d{1,20})?(?:\/(\d{1,3}))?\*?([xyz])?/y;
		if (row === '') throw fail();
		while (term.lastIndex < row.length) {
			const first = term.lastIndex === 0;
			const m = term.exec(row);
			if (m == null) throw fail();
			const [, sign, number, divisor, axis] = m;
			if ((!first && sign === '') || (number == null && (axis == null || divisor != null))) throw fail();
			const value = (sign === '-' ? -1 : 1) * Number(number ?? 1) / Number(divisor ?? 1);
			if (!Number.isFinite(value)) throw fail();
			if (axis == null) t[i] += value;
			else r[i * 3 + 'xyz'.indexOf(axis)] += value;
		}
	});
	if (r.some(v => !Number.isInteger(v) || Math.abs(v) > 2)) throw fail();
	const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
	if (Math.abs(det) !== 1) throw fail();
	return { r, t: [t[0] % 1, t[1] % 1, t[2] % 1] };
}

function readCell(columns: Columns): Pick<CifCrystal, 'cellText' | 'axes' | 'spacing'> {
	// 角度は、書かれていなければ 90°（CIF の辞書の既定の値）
	const cellText = CELL_TAGS.map((tag, i) => columns.get(tag)?.[0]?.trim() ?? (i < 3 ? '' : '90'));
	const values = cellText.map(parseCifNumber);
	const ok = values.every((v, i): v is number => v != null && (i < 3 ? v > 0 && v <= MAX_LENGTH : v > 0 && v < 180));
	if (!ok) throw new CifError('cell');
	const [a, b, c, alpha, beta, gamma] = values as number[];
	const cos = [alpha, beta, gamma].map(v => v === 90 ? 0 : Math.cos(v * Math.PI / 180));
	const sinGamma = Math.sqrt(1 - cos[2] ** 2);
	const cy = (cos[0] - cos[1] * cos[2]) / sinGamma;
	const cz2 = 1 - cos[1] ** 2 - cy ** 2;
	// 3 つの角度が両立しない（単位胞がつぶれる）ときも、cz2 が 0 以下になる
	if (!(cz2 > 0)) throw new CifError('cell');
	const cz = Math.sqrt(cz2);
	const volume = a * b * c * sinGamma * cz;
	const spacing: Vec3 = [
		volume / (b * c * Math.sqrt(1 - cos[0] ** 2)),
		volume / (a * c * Math.sqrt(1 - cos[1] ** 2)),
		volume / (a * b * sinGamma),
	];
	if (!spacing.every(v => v >= MIN_SPACING)) throw new CifError('cell');
	return { cellText, axes: [[a, 0, 0], [b * cos[2], b * sinGamma, 0], [c * cos[1], c * cy, c * cz]], spacing };
}

/**
 * 古いファイルにある、番号の付いた対称操作（引用符なしの `1 x,y,z` は 2 つの値に分かれる）から番号を除く。
 * 番号が 0 か 1 から最後まで順に並んでいるときだけ除く（足した整数は並進として消えるので、番号でなかったとしても意味は変わらない）
 */
function dropNumbers(texts: string[]): string[] {
	const split = texts.length % 2 === 0 && texts.every((s, i) => i % 2 === 1 || /^\d{1,3}$/.test(s));
	const pairs = split
		? texts.flatMap((s, i) => i % 2 === 0 ? [[s, texts[i + 1]]] : [])
		: texts.map((s) => {
			const m = /^\s*(\d{1,3})\s+(?=[-+.\dxyz])/i.exec(s.slice(0, MAX_SYMOP_TEXT));
			return m == null ? ['', s] : [m[1], s.slice(m[0].length)];
		});
	const numbered = [0, 1].some(from => pairs.every(([n], i) => n === `${from + i}`));
	return numbered ? pairs.map(([, op]) => op) : texts;
}

function readSymmetry(columns: Columns): { ops: SymOp[] } & Pick<CifCrystal, 'spaceGroup' | 'spaceGroupNumber' | 'symmetry'> {
	const first = (tags: string[]) => {
		const text = tags.map(tag => shorten(columns.get(tag)?.[0] ?? '', MAX_GROUP_TEXT)).find(s => !isBlank(s));
		return text ?? null;
	};
	const spaceGroup = first(GROUP_NAME_TAGS) ?? first(HALL_TAGS);
	const number = parseCifNumber(first(GROUP_NUMBER_TAGS) ?? '');
	const spaceGroupNumber = number != null && Number.isInteger(number) && number >= 1 && number <= 230 ? number : null;

	const texts = dropNumbers((SYMOP_TAGS.map(tag => columns.get(tag)).find(c => c != null && c.length > 0) ?? []).filter(s => !isBlank(s)));
	if (texts.length > CIF_MAX_SYMOPS) throw overCifLimit('symops', CIF_MAX_SYMOPS);
	const ops = texts.map(parseSymOp);
	const isIdentity = (op: SymOp) => op.r.every((v, i) => v === (i % 4 === 0 ? 1 : 0)) && op.t.every(v => v === 0);
	// 恒等操作だけが書かれているのは、書かれていないのと同じ
	const written = ops.some(op => !isIdentity(op));
	if (!ops.some(isIdentity)) ops.unshift({ r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });

	const isP1 = spaceGroupNumber === 1 || (spaceGroup != null && /^P1$/i.test(spaceGroup.replace(/\s/g, '')));
	const unknown = spaceGroup == null && spaceGroupNumber == null;
	// 空間群の名前が無くても、恒等操作が書かれていれば P1 と読む
	const symmetry = written || isP1 || (unknown && texts.length > 0) ? 'ok' : unknown ? 'unknown' : 'lacking';
	return { ops, spaceGroup, spaceGroupNumber, symmetry };
}

type Site = CifAtom;

function readSites(columns: Columns, formula: string): { sites: Site[]; skipped: number } {
	const [xs, ys, zs] = FRACT_TAGS.map(tag => columns.get(tag) ?? []);
	const n = xs.length;
	const optional = ['_atom_site_label', '_atom_site_type_symbol', '_atom_site_occupancy', '_atom_site_disorder_group'].map(tag => columns.get(tag));
	if (ys.length !== n || zs.length !== n || optional.some(c => c != null && c.length !== n)) throw new CifError('broken', 'atom sites');
	if (n > CIF_MAX_SITES) throw overCifLimit('sites', CIF_MAX_SITES);
	const [labels, types, occupancies, groups] = optional;
	const inFormula = new Set(formula.slice(0, 1000).toLowerCase().match(/[a-z]+/g) ?? []);
	const sites: Site[] = [];
	let skipped = 0;
	for (let i = 0; i < n; i++) {
		const texts = [xs[i], ys[i], zs[i]];
		if (texts.some(isBlank)) {
			skipped++;
			continue;
		}
		const frac = texts.map(parseCifNumber);
		if (!frac.every((v): v is number => v != null && Math.abs(v) <= MAX_COORD)) throw new CifError('broken', 'coordinates');
		const label = (labels?.[i] ?? '').slice(0, 40);
		const type = types?.[i] ?? '';
		sites.push({
			element: elementOf(isBlank(type) ? label : type, inFormula),
			label,
			occupancy: Math.min(1, Math.max(0, parseCifNumber(occupancies?.[i] ?? '') ?? 1)),
			disorder: parseCifNumber(groups?.[i] ?? '') ?? 0,
			frac: frac as Vec3,
		});
	}
	if (sites.length === 0) throw new CifError('noAtoms');
	return { sites, skipped };
}

// ---- 単位胞 ----

/** 分率座標の差が、周期の端も見て、同じ場所とみなせる距離か */
function samePlace(p: Vec3, q: Vec3, axes: [Vec3, Vec3, Vec3]): boolean {
	const x = p[0] - q[0] - Math.round(p[0] - q[0]);
	const y = p[1] - q[1] - Math.round(p[1] - q[1]);
	const z = p[2] - q[2] - Math.round(p[2] - q[2]);
	const [a, b, c] = axes;
	return (a[0] * x + b[0] * y + c[0] * z) ** 2 + (b[1] * y + c[1] * z) ** 2 + (c[2] * z) ** 2 < SAME_PLACE ** 2;
}

/**
 * 対称操作で単位胞の中に広げる。重なりを除くのは、同じ行の原子から広げたものの中だけ
 * （別の行で同じ場所を分け合う元素を消さないため）
 */
async function expand(sites: Site[], ops: SymOp[], cell: Pick<CifCrystal, 'axes' | 'spacing'>, slicer: FileSlicer): Promise<CifAtom[]> {
	const atoms: CifAtom[] = [];
	for (const [i, site] of sites.entries()) {
		if (slicer.due()) await slicer.pause(0.5 + 0.4 * i / sites.length);
		const [x, y, z] = site.frac;
		const own: Vec3[] = [];
		for (const { r, t } of ops) {
			const p = [0, 1, 2].map((k) => {
				const v = r[k * 3] * x + r[k * 3 + 1] * y + r[k * 3 + 2] * z + t[k];
				const w = v - Math.floor(v);
				return (1 - w) * cell.spacing[k] < SAME_PLACE ? w - 1 : w;
			}) as Vec3;
			if (own.some(q => samePlace(p, q, cell.axes))) continue;
			own.push(p);
			if (atoms.length >= CIF_MAX_ATOMS) throw overCifLimit('atoms', CIF_MAX_ATOMS);
			atoms.push({ ...site, frac: p });
		}
	}
	return atoms;
}

/** 同じ場所を分け合う原子をまとめ、描くものを決める */
async function pickDrawn(atoms: CifAtom[], cell: Pick<CifCrystal, 'axes' | 'spacing'>, slicer: FileSlicer): Promise<Pick<CifCrystal, 'drawn' | 'partial' | 'elements'>> {
	const n = atoms.length;
	const byX = atoms.map((_, i) => i).sort((i, j) => atoms[i].frac[0] - atoms[j].frac[0]);
	const rank = new Array<number>(n);
	for (const [k, i] of byX.entries()) rank[i] = k;
	const width = SAME_PLACE / cell.spacing[0];
	const taken = new Uint8Array(n);
	const drawn: number[] = [];
	let partial = 0;
	const counts = new Map<CifElement, number>();
	for (const i of atoms.map((_, k) => k).sort((p, q) => atoms[q].occupancy - atoms[p].occupancy || p - q)) {
		if (taken[i]) continue;
		if (slicer.due()) await slicer.pause(0.9);
		taken[i] = 1;
		drawn.push(i);
		const here = new Set([atoms[i].element]);
		let full = atoms[i].occupancy >= 0.999;
		// x の順に並べた列を両側へ見ていく。端まで来たら反対の端に続ける
		for (const step of [1, n - 1]) {
			for (let s = 1, k = (rank[i] + step) % n; s < n; s++, k = (k + step) % n) {
				const j = byX[k];
				const dx = atoms[j].frac[0] - atoms[i].frac[0];
				if (Math.abs(dx - Math.round(dx)) > width) break;
				if (taken[j] || !samePlace(atoms[i].frac, atoms[j].frac, cell.axes)) continue;
				taken[j] = 1;
				here.add(atoms[j].element);
				if (atoms[j].occupancy < 0.999) full = false;
			}
		}
		if (!full || here.size > 1) partial++;
		for (const element of here) counts.set(element, (counts.get(element) ?? 0) + 1);
	}
	drawn.sort((p, q) => p - q);
	const order = [...new Set(atoms.map(atom => atom.element))];
	return { drawn, partial, elements: order.map(element => ({ element, count: counts.get(element) ?? 0 })) };
}

/** CIF を読み、単位胞の中の原子を決める */
export async function readCif(buffer: ArrayBuffer, slicer: FileSlicer): Promise<CifCrystal> {
	if (buffer.byteLength > CIF_MAX_BYTES) throw overCifLimit('bytes', CIF_MAX_BYTES);
	const text = new TextDecoder().decode(buffer).replace(/\r\n?/g, '\n');
	if (text.includes('\0')) throw new CifError('notCif');
	const columns = await readBlock(text, slicer);
	const cell = readCell(columns);
	const formulaText = columns.get('_chemical_formula_sum')?.[0] ?? '';
	const shown = shorten(formulaText, MAX_FORMULA_TEXT);
	const formula = isBlank(shown) ? null : shown;
	const { sites, skipped } = readSites(columns, formulaText);
	const { ops, ...group } = readSymmetry(columns);
	const atoms = await expand(sites, ops, cell, slicer);
	return { formula, ...group, ...cell, atoms, ...await pickDrawn(atoms, cell, slicer), skipped };
}

// ---- 繰り返しと結合 ----

/** 結合の上限を超えたら null。非金属のある構造では、金属どうしは結ばない（酸化物などで、大きい半径のために線が引かれてしまうため） */
async function findBonds(positions: Float64Array, elementIndex: Uint8Array, disorder: Float64Array, elements: CifElement[], slicer: FileSlicer): Promise<number[] | null> {
	const size = 2 * Math.max(0, ...elements.map(e => e.radius ?? 0)) + BOND_SLACK;
	const n = elementIndex.length;
	const nonmetal = elements.map(isNonmetal);
	const alloy = !nonmetal.includes(true);
	// 結合の最大の長さの升に分け、隣の升だけを見る
	const boxes = new Map<string, number[]>();
	const boxOf = (i: number, k: number) => Math.floor(positions[i * 3 + k] / size);
	const bonds: number[] = [];
	for (let i = 0; i < n; i++) {
		if ((i & 15) === 0 && slicer.due()) await slicer.pause();
		const ri = elements[elementIndex[i]].radius;
		if (ri == null) continue;
		const bx = boxOf(i, 0);
		const by = boxOf(i, 1);
		const bz = boxOf(i, 2);
		for (let x = bx - 1; x <= bx + 1; x++) {
			for (let y = by - 1; y <= by + 1; y++) {
				for (let z = bz - 1; z <= bz + 1; z++) {
					for (const j of boxes.get(`${x},${y},${z}`) ?? []) {
						const d2 = (positions[i * 3] - positions[j * 3]) ** 2 + (positions[i * 3 + 1] - positions[j * 3 + 1]) ** 2 + (positions[i * 3 + 2] - positions[j * 3 + 2]) ** 2;
						if (!alloy && !nonmetal[elementIndex[i]] && !nonmetal[elementIndex[j]]) continue;
						if (d2 < BOND_MIN ** 2 || d2 > (ri + elements[elementIndex[j]].radius! + BOND_SLACK) ** 2) continue;
						if (disorder[i] !== disorder[j] && disorder[i] !== 0 && disorder[j] !== 0) continue;
						if (bonds.length >= CIF_MAX_BONDS * 2) return null;
						bonds.push(j, i);
					}
				}
			}
		}
		const key = `${bx},${by},${bz}`;
		const box = boxes.get(key);
		if (box == null) boxes.set(key, [i]);
		else box.push(i);
	}
	return bonds;
}

/**
 * 単位胞を並べ、結合を引く。0 の面にある原子は反対の端の面にも描く（角や面の原子が欠けて見えないように）。
 * 外へ出る結合は引かない。上限を超えるときは繰り返しを減らし、1 つでも超えたら端に重ねる分をやめ、それでも超えたら断る
 */
export async function buildCrystal(crystal: CifCrystal, repeat: number, slicer: FileSlicer): Promise<CrystalModel> {
	const { axes, spacing } = crystal;
	const elements = crystal.elements.map(e => e.element);
	const atoms = crystal.drawn.map(i => crystal.atoms[i]);
	const onEdge = atoms.map(atom => atom.frac.map((v, k) => Math.abs(v) * spacing[k] < SAME_PLACE));
	const tries = Array.from({ length: repeat }, (_, k) => ({ n: repeat - k, edges: true }));
	for (const { n, edges } of [...tries, { n: 1, edges: false }]) {
		const spans = onEdge.map(on => on.map(v => v && edges ? n + 1 : n));
		const total = spans.reduce((sum, [x, y, z]) => sum + x * y * z, 0);
		if (total > CIF_MAX_ATOMS) continue;
		const positions = new Float64Array(total * 3);
		const elementIndex = new Uint8Array(total);
		const disorder = new Float64Array(total);
		let i = 0;
		for (const [k, atom] of atoms.entries()) {
			const index = elements.indexOf(atom.element);
			for (let x = 0; x < spans[k][0]; x++) {
				for (let y = 0; y < spans[k][1]; y++) {
					for (let z = 0; z < spans[k][2]; z++, i++) {
						for (let q = 0; q < 3; q++) positions[i * 3 + q] = axes[0][q] * (atom.frac[0] + x) + axes[1][q] * (atom.frac[1] + y) + axes[2][q] * (atom.frac[2] + z);
						elementIndex[i] = index;
						disorder[i] = atom.disorder;
					}
				}
			}
		}
		const bonds = await findBonds(positions, elementIndex, disorder, elements, slicer);
		if (bonds == null) continue;
		return { repeat: n, edges, axes, elements, elementIndex, positions: Float32Array.from(positions), bonds: Uint16Array.from(bonds) };
	}
	throw overCifLimit('bonds', CIF_MAX_BONDS);
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造（CIF）の表示で使う、元素の共有結合半径と色（Mech-Misskey で追加）。

export type CifElement = {
	/** 元素記号。分からないものは '?' */
	symbol: string;
	/** 共有結合半径 [Å]。表に無いものは null（結合を引かない） */
	radius: number | null;
	/** #rrggbb */
	color: string;
};

// 「記号 半径[pm] 色」。半径の 0 は、表に値が無いもの。
// 半径の出典: B. Cordero, V. Gómez, A. E. Platero-Prats, M. Revés, J. Echeverría, E. Cremades, F. Barragán, S. Alvarez,
// "Covalent radii revisited", Dalton Transactions, 2008, 2832–2838, DOI: 10.1039/b801115j（Cm まで。C は sp3、Mn・Fe・Co は低スピンの値）。
// 論文の本文は見ておらず、この論文を出典とする 2 つのライブラリ（ase 3.30 と periodictable）の表が 96 元素とも一致することを確かめた。
// 色の出典: three.js の examples/jsm/loaders/PDBLoader.js の CPK の表（Copyright © 2010-2026 three.js authors、MIT License）
const TABLE = [
	'H 31 ffffff,He 28 d9ffff,Li 128 cc80ff,Be 96 c2ff00,B 84 ffb5b5,C 76 909090,N 71 3050f8,O 66 ff0d0d',
	'F 57 90e050,Ne 58 b3e3f5,Na 166 ab5cf2,Mg 141 8aff00,Al 121 bfa6a6,Si 111 f0c8a0,P 107 ff8000,S 105 ffff30',
	'Cl 102 1ff01f,Ar 106 80d1e3,K 203 8f40d4,Ca 176 3dff00,Sc 170 e6e6e6,Ti 160 bfc2c7,V 153 a6a6ab,Cr 139 8a99c7',
	'Mn 139 9c7ac7,Fe 132 e06633,Co 126 f090a0,Ni 124 50d050,Cu 132 c88033,Zn 122 7d80b0,Ga 122 c28f8f,Ge 120 668f8f',
	'As 119 bd80e3,Se 120 ffa100,Br 120 a62929,Kr 116 5cb8d1,Rb 220 702eb0,Sr 195 00ff00,Y 190 94ffff,Zr 175 94e0e0',
	'Nb 164 73c2c9,Mo 154 54b5b5,Tc 147 3b9e9e,Ru 146 248f8f,Rh 142 0a7d8c,Pd 139 006985,Ag 145 c0c0c0,Cd 144 ffd98f',
	'In 142 a67573,Sn 139 668080,Sb 139 9e63b5,Te 138 d47a00,I 139 940094,Xe 140 429eb0,Cs 244 57178f,Ba 215 00c900',
	'La 207 70d4ff,Ce 204 ffffc7,Pr 203 d9ffc7,Nd 201 c7ffc7,Pm 199 a3ffc7,Sm 198 8fffc7,Eu 198 61ffc7,Gd 196 45ffc7',
	'Tb 194 30ffc7,Dy 192 1fffc7,Ho 192 00ff9c,Er 189 00e675,Tm 190 00d452,Yb 187 00bf38,Lu 187 00ab24,Hf 175 4dc2ff',
	'Ta 170 4da6ff,W 162 2194d6,Re 151 267dab,Os 144 266696,Ir 141 175487,Pt 136 d0d0e0,Au 136 ffd123,Hg 132 b8b8d0',
	'Tl 145 a6544d,Pb 146 575961,Bi 148 9e4fb5,Po 140 ab5c00,At 150 754f45,Rn 150 428296,Fr 260 420066,Ra 221 007d00',
	'Ac 215 70abfa,Th 206 00baff,Pa 200 00a1ff,U 196 008fff,Np 190 0080ff,Pu 187 006bff,Am 180 545cf2,Cm 169 785ce3',
	'Bk 0 8a4fe3,Cf 0 a136d4,Es 0 b31fd4,Fm 0 b31fba,Md 0 b30da6,No 0 bd0d87,Lr 0 c70066,Rf 0 cc0059',
	'Db 0 d1004f,Sg 0 d90045,Bh 0 e00038,Hs 0 e6002e,Mt 0 eb0026',
].join(',');

/** 記号（小文字）から引く */
const ELEMENTS: ReadonlyMap<string, CifElement> = new Map(TABLE.split(',').map((row) => {
	const [symbol, radius, color] = row.split(' ');
	return [symbol.toLowerCase(), { symbol, radius: radius === '0' ? null : Number(radius) / 100, color: `#${color}` }];
}));

// 半金属の B・Si・Ge・As・Sb・Te は非金属の側に入れる（SiC や GaAs の結合を金属どうしとして扱わないため）
const NONMETALS: ReadonlySet<string> = new Set('H D He B C N O F Ne Si P S Cl Ar Ge As Se Br Kr Sb Te I Xe At Rn'.split(' '));

/** 非金属（半金属を含む）か。分からない元素は false */
export function isNonmetal(element: CifElement): boolean {
	return NONMETALS.has(element.symbol);
}

/** 重水素。半径と色は水素と同じ */
const DEUTERIUM: CifElement = { ...ELEMENTS.get('h')!, symbol: 'D' };

export const UNKNOWN_ELEMENT: CifElement = { symbol: '?', radius: null, color: '#b0b0b0' };

export function findElement(symbol: string): CifElement | null {
	const key = symbol.toLowerCase();
	return key === 'd' ? DEUTERIUM : ELEMENTS.get(key) ?? null;
}

/**
 * CIF に書かれた種類（Na1+・O2-・Fe）や原子の名前（Na1・C12A・NA2）の頭の文字から元素を決める。
 * 2 文字目が大文字だと 1 文字の元素とも読める（CA1 は Ca か C）ので、化学式にある元素（formula、小文字）のほうを取る
 */
export function elementOf(text: string, formula: ReadonlySet<string>): CifElement {
	const letters = /^[A-Za-z]{1,2}/.exec(text.trim())?.[0] ?? '';
	const two = letters.length === 2 ? findElement(letters) : null;
	const one = letters === '' ? null : findElement(letters[0]);
	if (two != null && one != null && /[A-Z]/.test(letters[1]) && !formula.has(letters.toLowerCase()) && formula.has(letters[0].toLowerCase())) return one;
	return two ?? one ?? UNKNOWN_ELEMENT;
}

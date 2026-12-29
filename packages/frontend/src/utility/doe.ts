/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[doe L8 k=3 names=温度,圧力,時間 sn=larger\n12.1,12.5\n…]: 直交表による実験計画（Mech-Misskey で追加。mech.14）。
// 直交表は田口の標準の形（水準は 1 から）。R. N. Kacker, E. S. Lagergren, J. J. Filliben,
// "Taguchi's Orthogonal Arrays Are Classical Designs of Experiments", J. Res. NIST 96(5), 577–591 (1991) の表と照らした。
// 主効果は水準ごとの平均、分散分析は列ごとの変動（修正項 CT = (Σy)²/N を引く形）と、誤差（空き列 + 繰り返しのばらつき）。
// 変動は数値の桁落ちを避けるため、平均からの偏差で計算する（S = Σ_水準 N_水準 (平均_水準 − 総平均)² は Σ T²/N_水準 − CT と同じ）。

import { readGroups } from '@/utility/stats.js';
import { fTail } from '@/utility/fdist.js';

export type DoeTableName = 'L4' | 'L8' | 'L9';
export type DoeSn = 'larger' | 'smaller' | 'nominal';

export type DoeTable = {
	levels: number;
	/** 行 × 列。水準は 1 から */
	rows: readonly (readonly number[])[];
};

function table(levels: number, rows: string[]): DoeTable {
	return { levels, rows: rows.map(r => [...r].map(Number)) };
}

/** 直交表 L4(2³)・L8(2⁷)・L9(3⁴) */
export const DOE_TABLES: Readonly<Record<DoeTableName, DoeTable>> = {
	L4: table(2, ['111', '122', '212', '221']),
	L8: table(2, ['1111111', '1112222', '1221122', '1222211', '2121212', '2122121', '2211221', '2212112']),
	L9: table(3, ['1111', '1222', '1333', '2123', '2231', '2312', '3132', '3213', '3321']),
};

export const DOE_MAX_LENGTH = 2000;
export const DOE_REP_MIN = 1;
export const DOE_REP_MAX = 10;
export const DOE_NAME_MAX = 20;
/** 値の大きさの上限（2 乗の和があふれないように） */
export const DOE_VALUE_MAX = 1e12;
/** 0 でない値の大きさの下限（SN 比と変動で使う 2 乗が 0 にならないように） */
export const DOE_VALUE_MIN = 1e-100;

export type DoeError =
	| { code: 'tooLong'; max: number }
	| { code: 'empty' }
	| { code: 'table' }
	| { code: 'option'; name: string }
	| { code: 'k'; max: number }
	| { code: 'names'; k: number }
	| { code: 'nameLong'; max: number }
	| { code: 'sn' }
	| { code: 'data' }
	| { code: 'big'; max: number }
	| { code: 'small'; min: number }
	| { code: 'rows'; expected: number; got: number }
	| { code: 'reps'; row: number; expected: number; got: number }
	| { code: 'repRange'; max: number }
	| { code: 'snZero'; row: number }
	| { code: 'snReps' }
	| { code: 'snSpread'; row: number }
	| { code: 'snMean'; row: number }
	| { code: 'constant' };

export type DoeInput = {
	table: DoeTableName;
	/** 割り付ける因子の数（左の列から順に） */
	k: number;
	names: string[];
	sn: DoeSn | null;
	/** 行（直交表の行の順）× 繰り返し */
	data: number[][];
};

export type DoeAnovaFactor = {
	name: string;
	/** 0 から数えた列の番号 */
	column: number;
	S: number;
	dof: number;
	V: number;
	/** 誤差の自由度が 0 か、誤差の分散が 0 のときは null */
	F: number | null;
	p: number | null;
	/** S / ST（単純な寄与率。0〜1） */
	contrib: number;
};

export type DoeResult = {
	input: DoeInput;
	levels: number;
	columns: number;
	reps: number;
	/** 解析した値が SN 比か値そのものか */
	analyzed: 'sn' | 'value';
	rowMeans: number[];
	/** 行ごとの SN 比（dB）。sn を書いたときだけ */
	snValues: number[] | null;
	/** 解析した値の総平均 */
	grandMean: number;
	/** 因子ごとの水準の平均と、選んだ水準（0 から） */
	effects: { name: string; column: number; means: number[]; pick: number }[];
	/** pick の決め方: SN 比が最大の水準（最適水準）か、平均が最大の水準（向きが分からないので大きいほうを示すだけ） */
	pickKind: 'snMax' | 'valueMax';
	anova: {
		factors: DoeAnovaFactor[];
		error: { S: number; dof: number; V: number | null; contrib: number; columns: number[]; pureDof: number };
		total: { S: number; dof: number };
	};
	/** F と p を出せたか（noErrorDof: 誤差の自由度が 0、zeroError: 誤差の分散が 0） */
	fState: 'ok' | 'noErrorDof' | 'zeroError';
};

const NUMBER_RE = /^(?:\d+)$/;

/** $[doe …] の原文を読む（計算はしない） */
export function parseDoe(src: string): DoeInput | DoeError {
	if (src.length > DOE_MAX_LENGTH) return { code: 'tooLong', max: DOE_MAX_LENGTH };
	const lines = src.split('\n');
	let first = 0;
	while (first < lines.length && lines[first].trim() === '') first++;
	if (first >= lines.length) return { code: 'empty' };
	const tokens = lines[first].trim().split(/\s+/).filter(t => t !== '');
	const name = tokens[0].toUpperCase();
	if (name !== 'L4' && name !== 'L8' && name !== 'L9') return { code: 'table' };
	const tbl = DOE_TABLES[name];
	const columns = tbl.rows[0].length;

	let k: number | null = null;
	let names: string[] | null = null;
	let sn: DoeSn | null = null;
	const seen = new Set<string>();
	for (const t of tokens.slice(1)) {
		const m = /^([A-Za-z]+)=(.*)$/.exec(t);
		if (m == null) return { code: 'option', name: t.slice(0, 20) };
		const key = m[1].toLowerCase();
		const value = m[2];
		if (seen.has(key)) return { code: 'option', name: key };
		seen.add(key);
		if (key === 'k') {
			const v = NUMBER_RE.test(value) ? Number(value) : NaN;
			if (!(Number.isInteger(v) && v >= 1 && v <= columns)) return { code: 'k', max: columns };
			k = v;
		} else if (key === 'names') {
			const list = value.split(/[,、]/).map(s => s.trim());
			if (list.some(s => s === '') || list.length > columns) return { code: 'names', k: k ?? columns };
			if (list.some(s => [...s].length > DOE_NAME_MAX)) return { code: 'nameLong', max: DOE_NAME_MAX };
			names = list;
		} else if (key === 'sn') {
			const v = value.toLowerCase();
			if (v !== 'larger' && v !== 'smaller' && v !== 'nominal') return { code: 'sn' };
			sn = v;
		} else {
			return { code: 'option', name: key };
		}
	}
	// k を省いて names を書いたときは、names の数を k にする
	if (k == null) k = names != null ? names.length : columns;
	if (names == null) {
		names = Array.from({ length: k }, (_, i) => String.fromCharCode(65 + i));
	} else if (names.length !== k) {
		return { code: 'names', k };
	}

	const body = lines.slice(first + 1).join('\n');
	const groups = readGroups(body);
	if (groups == null) return { code: 'data' };
	if (groups.length === 0) return { code: 'empty' };
	if (groups.some(g => g.some(v => Math.abs(v) > DOE_VALUE_MAX))) return { code: 'big', max: DOE_VALUE_MAX };
	if (groups.some(g => g.some(v => v !== 0 && Math.abs(v) < DOE_VALUE_MIN))) return { code: 'small', min: DOE_VALUE_MIN };
	if (groups.length !== tbl.rows.length) return { code: 'rows', expected: tbl.rows.length, got: groups.length };
	const reps = groups[0].length;
	if (reps < DOE_REP_MIN || reps > DOE_REP_MAX) return { code: 'repRange', max: DOE_REP_MAX };
	for (let i = 1; i < groups.length; i++) {
		if (groups[i].length !== reps) return { code: 'reps', row: i + 1, expected: reps, got: groups[i].length };
	}
	return { table: name, k, names, sn, data: groups };
}

function avg(xs: readonly number[]): number {
	let s = 0;
	for (const x of xs) s += x;
	return s / xs.length;
}

/** 1 行の SN 比（dB）。解けないときは DoeError */
export function snRatio(ys: readonly number[], kind: DoeSn, row: number): number | DoeError {
	const n = ys.length;
	if (kind === 'larger') {
		let s = 0;
		for (const y of ys) {
			if (y === 0) return { code: 'snZero', row };
			s += 1 / (y * y);
		}
		return -10 * Math.log10(s / n);
	}
	if (kind === 'smaller') {
		let s = 0;
		for (const y of ys) s += y * y;
		if (s === 0) return { code: 'snZero', row };
		return -10 * Math.log10(s / n);
	}
	// 望目: 10 log10(ȳ²/s²)、s は n − 1 で割る
	if (n < 2) return { code: 'snReps' };
	const m = avg(ys);
	let ss = 0;
	for (const y of ys) ss += (y - m) * (y - m);
	const v = ss / (n - 1);
	if (m === 0) return { code: 'snMean', row };
	if (!(v > m * m * 1e-24)) return { code: 'snSpread', row };
	return 10 * Math.log10((m * m) / v);
}

function isError<T>(x: T | DoeError): x is DoeError {
	return typeof x === 'object' && x != null && 'code' in x;
}

/** 読んだ原文を解析する（主効果と分散分析） */
export function analyzeDoe(input: DoeInput): DoeResult | DoeError {
	const tbl = DOE_TABLES[input.table];
	const columns = tbl.rows[0].length;
	const levels = tbl.levels;
	const nRows = tbl.rows.length;
	const reps = input.data[0].length;
	const rowMeans = input.data.map(avg);

	let snValues: number[] | null = null;
	if (input.sn != null) {
		snValues = [];
		for (let i = 0; i < nRows; i++) {
			const r = snRatio(input.data[i], input.sn, i + 1);
			if (isError(r)) return r;
			snValues.push(r);
		}
	}

	// 解析する値: SN 比なら 1 行 1 つ、値そのものなら 1 行に繰り返しの数だけ
	const obs: { row: number; y: number }[] = [];
	if (snValues != null) {
		for (let i = 0; i < nRows; i++) obs.push({ row: i, y: snValues[i] });
	} else {
		for (let i = 0; i < nRows; i++) for (const y of input.data[i]) obs.push({ row: i, y });
	}
	const N = obs.length;
	const grand = avg(obs.map(o => o.y));
	let ST = 0;
	let sumSq = 0;
	for (const o of obs) {
		ST += (o.y - grand) ** 2;
		sumSq += o.y * o.y;
	}
	if (!(ST > sumSq * 1e-20) || !Number.isFinite(ST)) return { code: 'constant' };

	// 列ごとの水準の平均と変動
	const colMeans: number[][] = [];
	const colS: number[] = [];
	for (let c = 0; c < columns; c++) {
		const sums = new Array<number>(levels).fill(0);
		const counts = new Array<number>(levels).fill(0);
		for (const o of obs) {
			const l = tbl.rows[o.row][c] - 1;
			sums[l] += o.y;
			counts[l]++;
		}
		const means = sums.map((s, l) => s / counts[l]);
		let S = 0;
		for (let l = 0; l < levels; l++) S += counts[l] * (means[l] - grand) ** 2;
		colMeans.push(means);
		colS.push(S);
	}

	// 誤差: 空き列 + 行の中のばらつき（値そのもので繰り返しが 2 個以上のとき）
	const errColumns: number[] = [];
	let Se = 0;
	let dofE = 0;
	for (let c = input.k; c < columns; c++) {
		errColumns.push(c);
		Se += colS[c];
		dofE += levels - 1;
	}
	let pureDof = 0;
	if (snValues == null && reps >= 2) {
		for (let i = 0; i < nRows; i++) {
			for (const y of input.data[i]) Se += (y - rowMeans[i]) ** 2;
		}
		pureDof = nRows * (reps - 1);
		dofE += pureDof;
	}
	const Ve = dofE > 0 ? Se / dofE : null;
	let fState: DoeResult['fState'] = 'ok';
	if (Ve == null) fState = 'noErrorDof';
	else if (!(Ve > (ST / (N - 1)) * 1e-12)) fState = 'zeroError';

	const factors: DoeAnovaFactor[] = [];
	const effects: DoeResult['effects'] = [];
	for (let c = 0; c < input.k; c++) {
		const dof = levels - 1;
		const V = colS[c] / dof;
		const F = fState === 'ok' && Ve != null ? V / Ve : null;
		const p = F != null ? fTail(F, dof, dofE) : null;
		factors.push({ name: input.names[c], column: c, S: colS[c], dof, V, F, p: p != null && Number.isFinite(p) ? p : null, contrib: colS[c] / ST });
		const means = colMeans[c];
		let pick = 0;
		for (let l = 1; l < levels; l++) if (means[l] > means[pick]) pick = l;
		effects.push({ name: input.names[c], column: c, means, pick });
	}

	return {
		input,
		levels,
		columns,
		reps,
		analyzed: snValues != null ? 'sn' : 'value',
		rowMeans,
		snValues,
		grandMean: grand,
		effects,
		pickKind: snValues != null ? 'snMax' : 'valueMax',
		anova: {
			factors,
			error: { S: Se, dof: dofE, V: Ve, contrib: Se / ST, columns: errColumns, pureDof },
			total: { S: ST, dof: N - 1 },
		},
		fState,
	};
}

/** 読んで解析する */
export function runDoe(src: string): DoeResult | DoeError {
	const input = parseDoe(src);
	if ('code' in input) return input;
	return analyzeDoe(input);
}

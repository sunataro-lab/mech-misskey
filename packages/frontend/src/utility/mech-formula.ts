/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 数式の入力パレット（MkMechFormulaDialog.vue）の芯（Mech-Misskey で追加。2026.12.0-mech.9）

import * as mfm from 'mfm-js';
import { MATH_PER_NOTE } from '@@/js/mfm-renderer.js';

/** 1 つの式の長さの上限（MkMath.vue と同じ） */
export const FORMULA_MAX = 2000;
export { MATH_PER_NOTE };

/** 埋める場所の印 */
export const HOLE = '□';

export type FormulaGroupKey = 'shape' | 'calculus' | 'matrix' | 'greek' | 'symbol' | 'unit';
export type FormulaPiece = {
	tex: string;
	/** ボタンに出す式。省略すると tex */
	label?: string;
	/** 読み上げと吹き出しに使う名前の鍵。省略すると tex を読む */
	name?: 'frac' | 'sqrt' | 'root' | 'sup' | 'sub' | 'subsup' | 'paren' | 'abs' | 'vector' | 'bar' | 'dot' | 'hat' | 'sum' | 'integral' | 'derivative' | 'partial' | 'partial2' | 'limit' | 'nabla' | 'matrix2' | 'matrix3' | 'column' | 'cases' | 'aligned';
};

const greek = (names: string): FormulaPiece[] => names.split(' ').map(n => ({ tex: `\\${n}` }));
const symbols = (names: string): FormulaPiece[] => names.split(' ').map(n => ({ tex: n }));
const units = (names: string): FormulaPiece[] => names.split(' ').map(n => ({ tex: `\\,\\mathrm{${n}}`, label: `\\mathrm{${n}}` }));

export const FORMULA_GROUPS: readonly { key: FormulaGroupKey; pieces: readonly FormulaPiece[] }[] = [{
	key: 'shape',
	pieces: [
		{ name: 'frac', tex: '\\frac{□}{□}' },
		{ name: 'sup', tex: '^{□}', label: 'x^{□}' },
		{ name: 'sub', tex: '_{□}', label: 'x_{□}' },
		{ name: 'subsup', tex: '_{□}^{□}', label: 'x_{□}^{□}' },
		{ name: 'sqrt', tex: '\\sqrt{□}' },
		{ name: 'root', tex: '\\sqrt[□]{□}' },
		{ name: 'paren', tex: '\\left( □ \\right)' },
		{ name: 'abs', tex: '\\left| □ \\right|' },
		{ name: 'vector', tex: '\\boldsymbol{□}', label: '\\boldsymbol{v}' },
		{ name: 'bar', tex: '\\bar{□}', label: '\\bar{x}' },
		{ name: 'dot', tex: '\\dot{□}', label: '\\dot{x}' },
		{ name: 'hat', tex: '\\hat{□}', label: '\\hat{x}' },
	],
}, {
	key: 'calculus',
	pieces: [
		{ name: 'sum', tex: '\\sum_{□}^{□} □' },
		{ name: 'integral', tex: '\\int_{□}^{□} □ \\,\\mathrm{d}□' },
		{ name: 'derivative', tex: '\\frac{\\mathrm{d}□}{\\mathrm{d}□}' },
		{ name: 'partial', tex: '\\frac{\\partial □}{\\partial □}' },
		{ name: 'partial2', tex: '\\frac{\\partial^2 □}{\\partial □^2}' },
		{ name: 'limit', tex: '\\lim_{□ \\to □} □' },
		{ name: 'nabla', tex: '\\nabla' },
	],
}, {
	key: 'matrix',
	pieces: [
		{ name: 'matrix2', tex: '\\begin{pmatrix} □ & □ \\\\ □ & □ \\end{pmatrix}' },
		{ name: 'matrix3', tex: '\\begin{pmatrix} □ & □ & □ \\\\ □ & □ & □ \\\\ □ & □ & □ \\end{pmatrix}' },
		{ name: 'column', tex: '\\begin{pmatrix} □ \\\\ □ \\\\ □ \\end{pmatrix}' },
		{ name: 'cases', tex: '\\begin{cases} □ & (□) \\\\ □ & (□) \\end{cases}' },
		{ name: 'aligned', tex: '\\begin{aligned} □ &= □ \\\\ &= □ \\end{aligned}' },
	],
}, {
	key: 'greek',
	pieces: greek('alpha beta gamma delta varepsilon zeta eta theta kappa lambda mu nu xi pi rho sigma tau phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'),
}, {
	key: 'symbol',
	pieces: symbols('= \\neq \\approx \\equiv < > \\leq \\geq \\ll \\gg + - \\pm \\times \\cdot \\div \\propto \\infty \\partial \\to \\Rightarrow \\therefore \\circ \\ldots \\cdots'),
}, {
	key: 'unit',
	pieces: units('m mm kg s N kN N{\\cdot}m Pa MPa GPa J W kW K {}^{\\circ}C m/s m/s^2 rad rad/s Hz V A \\Omega'),
}];

export type TexEdit = { value: string; start: number; end: number };

/** □ を選んだ範囲。from から後ろを先に見て、無ければ頭から探す */
export function findHole(value: string, from: number): { start: number; end: number } | null {
	const i = value.indexOf(HOLE, from);
	const at = i >= 0 ? i : value.indexOf(HOLE);
	return at < 0 ? null : { start: at, end: at + HOLE.length };
}

/** TeX の欄に形を入れる。選んでいた文は 1 つ目の □ に入れ、次の □ を選ぶ */
export function insertPiece(value: string, start: number, end: number, tex: string): TexEdit {
	const picked = value.slice(start, end);
	let body = tex;
	let from = 0;
	const hole = tex.indexOf(HOLE);
	if (picked !== '' && picked !== HOLE && hole >= 0) {
		body = tex.slice(0, hole) + picked + tex.slice(hole + HOLE.length);
		from = hole + picked.length;
	}
	// \alpha のすぐ後ろに文字が来ると、別の命令になる
	if (/\\[a-zA-Z]+$/.test(body)) body += ' ';
	const next = value.slice(0, start) + body + value.slice(end);
	const target = body.indexOf(HOLE, from);
	const caret = start + (target >= 0 ? target : body.length);
	return { value: next, start: caret, end: target >= 0 ? caret + HOLE.length : caret };
}

type MathNode = mfm.MfmMathInline | mfm.MfmMathBlock;

function mathNodes(text: string): MathNode[] {
	const found: MathNode[] = [];
	const visit = (nodes: readonly mfm.MfmNode[]) => {
		for (const node of nodes) {
			if (node.type === 'mathInline' || node.type === 'mathBlock') found.push(node);
			if (node.children != null) visit(node.children);
		}
	};
	visit(mfm.parse(text));
	return found;
}

/** 本文の数式の数 */
export function countMath(text: string): number {
	return /[$\\]/.test(text) ? mathNodes(text).length : 0;
}

export type FormulaRange = {
	start: number;
	end: number;
	tex: string;
	display: boolean;
	/** 元の書き方。直したあとも、使えるなら同じ書き方にする */
	open: string;
};

const MATH_SPAN = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([^\n]+?\\\)|\\begin\{([a-zA-Z]+\*?)\}[\s\S]+?\\end\{\1\}|\$(?![\s$])(?:\\.|[^\\$\n])*?(?:\\.|[^\\$\s])\$(?!\d)/g;

function readFormula(text: string, start: number, end: number): FormulaRange | null {
	const span = text.slice(start, end);
	const nodes = mfm.parse(span);
	if (nodes.length !== 1) return null;
	const node = nodes[0];
	if (node.type !== 'mathInline' && node.type !== 'mathBlock') return null;
	const open = ['$$', '\\[', '\\(', '\\begin'].find(o => span.startsWith(o)) ?? '$';
	return { start, end, tex: node.props.formula.trim(), display: open !== '$' && open !== '\\(', open };
}

/** カーソルか選択範囲のある数式。選択範囲が数式そのものか、数式の中にあるとき */
export function findFormula(text: string, start: number, end: number): FormulaRange | null {
	if (end > start) {
		const picked = text.slice(start, end);
		const s = start + (picked.length - picked.trimStart().length);
		const exact = readFormula(text, s, s + picked.trim().length);
		if (exact != null) return exact;
	}
	for (const m of text.matchAll(MATH_SPAN)) {
		if (m.index >= start) break;
		if (m.index + m[0].length <= end) continue;
		const found = readFormula(text, m.index, m.index + m[0].length);
		// 値段の $ どうしや、コードの中の $ は、本文では数式になっていない
		if (found != null && mathNodes(text).some(n => n.props.formula.trim() === found.tex)) return found;
	}
	return null;
}

/** 本文に入れられない理由。dollar: 文中の式に $ がある、newline: 文中の式に改行がある、place: そこには書けない */
export type FormulaProblem = 'empty' | 'tooLong' | 'tooMany' | 'dollar' | 'newline' | 'place';

export type FormulaWrite = {
	/** 本文に入れる文字（区切りと、別行立ての前後の改行も入る） */
	text: string;
	/** 入れたあとに選ぶ範囲（本文の頭から数える） */
	start: number;
	end: number;
};

/**
 * 式を、本文の before と after のあいだに入れる形にする。
 * 入れた本文を MFM として読み直し、その式が数式になる書き方だけを使う
 */
export function writeFormula(tex: string, display: boolean, before: string, after: string, open?: string): FormulaWrite | { problem: FormulaProblem } {
	const formula = tex.trim();
	if (formula === '') return { problem: 'empty' };
	if (formula.length > FORMULA_MAX) return { problem: 'tooLong' };
	let forms: [string, string][];
	if (display) {
		const head = before === '' || before.endsWith('\n') ? '' : '\n';
		const tail = after === '' || after.startsWith('\n') ? '' : '\n';
		forms = [[`${head}$$\n`, `\n$$${tail}`], [`${head}\\[\n`, `\n\\]${tail}`]];
		if (open === '\\begin' && /^\\begin\{[\s\S]+\\end\{[^{}]+\}$/.test(formula)) forms.unshift([head, tail]);
	} else {
		if (/[\r\n]/.test(formula)) return { problem: 'newline' };
		if (/\$/.test(formula.replace(/\\./g, ''))) return { problem: 'dollar' };
		forms = [['$', '$'], ['\\(', '\\)']];
	}
	if (open === '\\(' || open === '\\[') forms.reverse();

	const same = (nodes: MathNode[]) => nodes.filter(n => n.props.formula.trim() === formula).length;
	const already = same(mathNodes(`${before}\n${after}`));
	for (const [head, tail] of forms) {
		const nodes = mathNodes(before + head + formula + tail + after);
		if (same(nodes) <= already) continue;
		if (nodes.length > MATH_PER_NOTE) return { problem: 'tooMany' };
		const at = before.length + head.length;
		const hole = formula.indexOf(HOLE);
		const text = head + formula + tail;
		return hole >= 0
			? { text, start: at + hole, end: at + hole + HOLE.length }
			: { text, start: before.length + text.length, end: before.length + text.length };
	}
	return { problem: 'place' };
}

/** TeX の誤りの文（KaTeX の英語の文）。誤りが無ければ null */
export async function texError(tex: string, display: boolean): Promise<string | null> {
	const { default: katex } = await import('katex');
	try {
		// MkMath.core.vue と同じ範囲で読む
		katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxSize: 10, maxExpand: 1000, macros: {} });
		return null;
	} catch (err) {
		return (err instanceof Error ? err.message : String(err)).replace(/^KaTeX parse error: /, '');
	}
}

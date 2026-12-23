/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[unit 9.81 m/s^2] の、単位の読み取りと換算（Mech-Misskey で追加）。
// 単位は SI の基本の量の指数（次元）と、SI に直す倍率で表す。温度だけは零点のずれ（offset）も持つ。

/** 次元: [長さ, 質量, 時間, 電流, 温度, 角度] の指数。角度も 1 つの次元として扱う（rpm と Hz と rad/s を換算できるように） */
export type Dim = [number, number, number, number, number, number];

type UnitDef = {
	/** SI（m・kg・s・A・K・rad の組み合わせ）に直す倍率 */
	scale: number;
	dim: Dim;
	/** SI の接頭語（k・m・µ など）を付けられるか */
	prefix?: boolean;
	/** 温度の零点のずれ [K]（K = 値 × scale + offset）。単独で書いたときだけ使い、組み合わせの中では温度差として扱う */
	offset?: number;
	/** 力の単位（N·m をエネルギーでなくトルクとして並べるため） */
	force?: boolean;
};

const D = (l = 0, m = 0, t = 0, i = 0, k = 0, a = 0): Dim => [l, m, t, i, k, a];
const G0 = 9.80665;

const UNITS: Record<string, UnitDef> = {
	// 長さ
	m: { scale: 1, dim: D(1), prefix: true },
	in: { scale: 0.0254, dim: D(1) },
	ft: { scale: 0.3048, dim: D(1) },
	yd: { scale: 0.9144, dim: D(1) },
	mi: { scale: 1609.344, dim: D(1) },
	// 質量
	g: { scale: 1e-3, dim: D(0, 1), prefix: true },
	t: { scale: 1000, dim: D(0, 1) },
	lb: { scale: 0.45359237, dim: D(0, 1) },
	oz: { scale: 0.028349523125, dim: D(0, 1) },
	// 時間
	s: { scale: 1, dim: D(0, 0, 1), prefix: true },
	min: { scale: 60, dim: D(0, 0, 1) },
	h: { scale: 3600, dim: D(0, 0, 1) },
	// 電流・電圧
	A: { scale: 1, dim: D(0, 0, 0, 1), prefix: true },
	V: { scale: 1, dim: D(2, 1, -3, -1), prefix: true },
	// 電気量（電池の容量。mAh と書く。mech.12）
	Ah: { scale: 3600, dim: D(0, 0, 1, 1), prefix: true },
	// 温度
	K: { scale: 1, dim: D(0, 0, 0, 0, 1), prefix: true, offset: 0 },
	'°C': { scale: 1, dim: D(0, 0, 0, 0, 1), offset: 273.15 },
	'℃': { scale: 1, dim: D(0, 0, 0, 0, 1), offset: 273.15 },
	degC: { scale: 1, dim: D(0, 0, 0, 0, 1), offset: 273.15 },
	'°F': { scale: 5 / 9, dim: D(0, 0, 0, 0, 1), offset: 459.67 * 5 / 9 },
	'℉': { scale: 5 / 9, dim: D(0, 0, 0, 0, 1), offset: 459.67 * 5 / 9 },
	degF: { scale: 5 / 9, dim: D(0, 0, 0, 0, 1), offset: 459.67 * 5 / 9 },
	// 角度・回転
	rad: { scale: 1, dim: D(0, 0, 0, 0, 0, 1), prefix: true },
	deg: { scale: Math.PI / 180, dim: D(0, 0, 0, 0, 0, 1) },
	'°': { scale: Math.PI / 180, dim: D(0, 0, 0, 0, 0, 1) },
	rev: { scale: 2 * Math.PI, dim: D(0, 0, 0, 0, 0, 1) },
	rpm: { scale: 2 * Math.PI / 60, dim: D(0, 0, -1, 0, 0, 1) },
	// 周波数は 1 秒あたりの回転（サイクル）として扱う（1 Hz = 2π rad/s = 60 rpm）
	Hz: { scale: 2 * Math.PI, dim: D(0, 0, -1, 0, 0, 1), prefix: true },
	// 力
	N: { scale: 1, dim: D(1, 1, -2), prefix: true, force: true },
	kgf: { scale: G0, dim: D(1, 1, -2), force: true },
	gf: { scale: G0 * 1e-3, dim: D(1, 1, -2), force: true },
	lbf: { scale: 4.4482216152605, dim: D(1, 1, -2), force: true },
	// トルク（N·m と書くことが多いが、Nm も受ける。nm はナノメートル）
	Nm: { scale: 1, dim: D(2, 1, -2), prefix: true, force: true },
	// 圧力・応力
	Pa: { scale: 1, dim: D(-1, 1, -2), prefix: true },
	bar: { scale: 1e5, dim: D(-1, 1, -2), prefix: true },
	atm: { scale: 101325, dim: D(-1, 1, -2) },
	psi: { scale: 6894.757293168361, dim: D(-1, 1, -2) },
	ksi: { scale: 6894757.293168361, dim: D(-1, 1, -2) },
	mmHg: { scale: 133.322387415, dim: D(-1, 1, -2) },
	// エネルギー・仕事率
	J: { scale: 1, dim: D(2, 1, -2), prefix: true },
	Wh: { scale: 3600, dim: D(2, 1, -2), prefix: true },
	cal: { scale: 4.184, dim: D(2, 1, -2), prefix: true },
	BTU: { scale: 1055.05585262, dim: D(2, 1, -2) },
	W: { scale: 1, dim: D(2, 1, -3), prefix: true },
	PS: { scale: 735.49875, dim: D(2, 1, -3) },
	hp: { scale: 745.6998715822702, dim: D(2, 1, -3) },
	// 体積・速さ・加速度
	L: { scale: 1e-3, dim: D(3), prefix: true },
	l: { scale: 1e-3, dim: D(3), prefix: true },
	kn: { scale: 1852 / 3600, dim: D(1, 0, -1) },
	mph: { scale: 0.44704, dim: D(1, 0, -1) },
	G: { scale: G0, dim: D(1, 0, -2) },
};

const PREFIXES: Record<string, number> = {
	n: 1e-9,
	µ: 1e-6, // U+00B5
	μ: 1e-6, // U+03BC
	u: 1e-6,
	m: 1e-3,
	c: 1e-2,
	d: 1e-1,
	h: 1e2,
	k: 1e3,
	M: 1e6,
	G: 1e9,
	T: 1e12,
};

/** 単位の式を読んだ結果 */
export type ParsedUnit = {
	scale: number;
	dim: Dim;
	/** 温度の単位を 1 つだけ書いたとき、その零点のずれ（それ以外は null で、温度は温度差として扱う） */
	offset: number | null;
	/** 力の単位を含むか（エネルギーの次元のとき、トルクとして並べる） */
	hasForce: boolean;
};

/** range は結果が有限の値にならないとき、angleMismatch は角度（回転）の有無だけが違うとき（Hz と 1/s など） */
export type UnitErrorCode = 'syntax' | 'unknownUnit' | 'mismatch' | 'noUnit' | 'range' | 'angleMismatch';

export class UnitError extends Error {
	constructor(public code: UnitErrorCode, public detail = '') {
		super(`${code}${detail !== '' ? `: ${detail}` : ''}`);
	}
}

const MAX_EXPONENT = 6;
const SUPERSCRIPT: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
const MUL = new Set(['*', '·', '⋅', '•', '.', '×']);
const NAME_CHAR = /[A-Za-zµμ°℃℉]/;

type Token = { kind: 'name'; text: string } | { kind: 'one' } | { kind: 'mul' } | { kind: 'div' } | { kind: 'open' } | { kind: 'close' } | { kind: 'pow'; n: number };

function tokenize(src: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (c === ' ') { i++; continue; }
		if (MUL.has(c)) { tokens.push({ kind: 'mul' }); i++; continue; }
		if (c === '/') { tokens.push({ kind: 'div' }); i++; continue; }
		if (c === '(') { tokens.push({ kind: 'open' }); i++; continue; }
		if (c === ')') { tokens.push({ kind: 'close' }); i++; continue; }
		if (c === '^') {
			const m = /^\^(-?[0-9]{1,2})/.exec(src.slice(i));
			if (m == null) throw new UnitError('syntax');
			tokens.push({ kind: 'pow', n: Number(m[1]) });
			i += m[0].length;
			continue;
		}
		if (c in SUPERSCRIPT) {
			let s = '';
			while (i < src.length && src[i] in SUPERSCRIPT) s += SUPERSCRIPT[src[i++]];
			if (!/^-?[0-9]{1,2}$/.test(s)) throw new UnitError('syntax');
			tokens.push({ kind: 'pow', n: Number(s) });
			continue;
		}
		if (c === '1' && !/[0-9]/.test(src[i + 1] ?? '')) { tokens.push({ kind: 'one' }); i++; continue; }
		if (NAME_CHAR.test(c)) {
			let s = '';
			while (i < src.length && NAME_CHAR.test(src[i])) s += src[i++];
			tokens.push({ kind: 'name', text: s });
			continue;
		}
		throw new UnitError('syntax');
	}
	return tokens;
}

function lookup(name: string): UnitDef | null {
	// constructor・toString などを単位として引かないよう、自分の持つ名前だけを見る
	if (Object.hasOwn(UNITS, name)) return UNITS[name];
	const head = name[0];
	const baseName = name.slice(1);
	if (head == null || !Object.hasOwn(PREFIXES, head) || !Object.hasOwn(UNITS, baseName)) return null;
	const p = PREFIXES[head];
	const base = UNITS[baseName];
	if (base.prefix === true) {
		return { ...base, scale: base.scale * p, offset: base.offset != null ? 0 : undefined };
	}
	return null;
}

type Partial = { scale: number; dim: Dim; hasForce: boolean };

function powUnit(u: Partial, n: number): Partial {
	return { scale: u.scale ** n, dim: u.dim.map(d => d * n) as Dim, hasForce: u.hasForce };
}

function mulUnit(a: Partial, b: Partial, sign: 1 | -1): Partial {
	return {
		scale: sign === 1 ? a.scale * b.scale : a.scale / b.scale,
		dim: a.dim.map((d, i) => d + sign * b.dim[i]) as Dim,
		hasForce: a.hasForce || b.hasForce,
	};
}

/** calc（単位つきの電卓）で読んだ単位の、注記に使う印 */
export type CalcUnitInfo = {
	unit: ParsedUnit;
	/** 角度・回転の単位（rad・°・rev・rpm）を使ったか */
	angle: boolean;
	/** Hz を使ったか */
	hz: boolean;
	/** °C・°F を使ったか（calc では温度差として扱う） */
	tempOffset: boolean;
};

/**
 * 単位の式（`m/s^2`、`kgf/cm^2`、`W/(m·K)`、`N·m`）を読む。読めなければ UnitError。
 * `/` のあとは、次の `/` までの積をまとめて分母にする（`J/kg·K` は J/(kg·K)。工学の書き方に合わせる）。
 */
export function parseUnit(src: string): ParsedUnit {
	return parseUnitCore(src, false).unit;
}

/**
 * calc（単位つきの電卓。mech.12）の取り決めで単位を読む。角度は次元から外し（rad = 1、° = π/180、rev = 2π）、
 * Hz は 1/s とする（$[unit] の 1 Hz = 2π rad/s とは違う）。温度の単位は温度差として読む（零点のずれは使わない）
 */
export function parseUnitCalc(src: string): CalcUnitInfo {
	return parseUnitCore(src, true);
}

function parseUnitCore(src: string, calc: boolean): CalcUnitInfo {
	const tokens = tokenize(src);
	if (tokens.length === 0) throw new UnitError('noUnit');
	let pos = 0;
	let names = 0;
	const flags = { angle: false, hz: false, tempOffset: false };
	// 1 つだけ書いた単位（温度の零点のずれを使うかの判定に使う）
	const last: { def: UnitDef | null; powered: boolean } = { def: null, powered: false };

	const peek = () => tokens.at(pos);

	function readPower(): number {
		const t = peek();
		if (t?.kind !== 'pow') return 1;
		pos++;
		if (t.n === 0 || Math.abs(t.n) > MAX_EXPONENT) throw new UnitError('syntax');
		return t.n;
	}

	function factor(): Partial {
		const t = peek();
		if (t == null) throw new UnitError('syntax');
		if (t.kind === 'open') {
			pos++;
			const inner = expr();
			if (peek()?.kind !== 'close') throw new UnitError('syntax');
			pos++;
			return powUnit(inner, readPower());
		}
		if (t.kind === 'one') {
			pos++;
			return { scale: 1, dim: D(), hasForce: false };
		}
		if (t.kind !== 'name') throw new UnitError('syntax');
		pos++;
		const def = lookup(t.text);
		if (def == null) throw new UnitError('unknownUnit', t.text);
		names++;
		last.def = def;
		const n = readPower();
		if (n !== 1) last.powered = true;
		let scale = def.scale;
		const isHz = t.text.endsWith('Hz');
		if (isHz) flags.hz = true;
		else if (def.dim[5] !== 0) flags.angle = true;
		if (def.offset != null && def.offset !== 0) flags.tempOffset = true;
		// calc では Hz を 1/s とする（$[unit] の表では 1 Hz = 2π rad/s）
		if (calc && isHz) scale /= 2 * Math.PI;
		return powUnit({ scale, dim: def.dim, hasForce: def.force === true }, n);
	}

	function product(): Partial {
		let u = factor();
		while (peek()?.kind === 'mul') {
			pos++;
			u = mulUnit(u, factor(), 1);
		}
		return u;
	}

	function expr(): Partial {
		let u = product();
		while (peek()?.kind === 'div') {
			pos++;
			u = mulUnit(u, product(), -1);
		}
		return u;
	}

	const result = expr();
	if (pos !== tokens.length) throw new UnitError('syntax');
	if (names === 0) throw new UnitError('noUnit');
	// 指数を重ねると倍率が Infinity や 0（アンダーフロー）・NaN になる（`((Tm^6)^6)^6` など）。換算が狂うので断る
	if (!Number.isFinite(result.scale) || result.scale <= 0) throw new UnitError('range');
	if (calc) {
		return { unit: { ...result, dim: [result.dim[0], result.dim[1], result.dim[2], result.dim[3], result.dim[4], 0], offset: null }, ...flags };
	}
	const offset = names === 1 && !last.powered && tokens.length === 1 ? last.def?.offset ?? null : null;
	return { unit: { ...result, offset }, ...flags };
}

function sameDim(a: Dim, b: Dim): boolean {
	return a.every((d, i) => Math.abs(d - b[i]) < 1e-9);
}

/** from の単位の値 v を、to の単位に直す（温度は、両方とも単独の温度の単位のときだけ零点をずらす） */
export function convertUnit(v: number, from: ParsedUnit, to: ParsedUnit): number {
	if (!sameDim(from.dim, to.dim)) {
		// 角度の指数だけが違う（50 Hz を 1/s に、など）。$[unit] では Hz・rpm・rad/s を回転として換算する
		const noAngle = (d: Dim): Dim => [d[0], d[1], d[2], d[3], d[4], 0];
		throw new UnitError(sameDim(noAngle(from.dim), noAngle(to.dim)) ? 'angleMismatch' : 'mismatch');
	}
	if (from.offset != null && to.offset != null) {
		return (v * from.scale + from.offset - to.offset) / to.scale;
	}
	return v * from.scale / to.scale;
}

//#region 並べる単位の候補

// 同じ次元のよく使う単位。上から順に、値の大きさがほどよい（0.01 以上 10 万未満）ものを選ぶ
const CANDIDATES: { dim: Dim; torque?: boolean; units: string[] }[] = [
	{ dim: D(1), units: ['mm', 'm', 'km', 'in', 'ft', 'mi', 'µm'] },
	{ dim: D(0, 1), units: ['kg', 'g', 't', 'lb', 'oz'] },
	{ dim: D(0, 0, 1), units: ['s', 'min', 'h', 'ms'] },
	{ dim: D(1, 1, -2), units: ['N', 'kN', 'kgf', 'lbf'] },
	{ dim: D(-1, 1, -2), units: ['MPa', 'kPa', 'Pa', 'GPa', 'kgf/cm²', 'bar', 'atm', 'psi', 'ksi'] },
	{ dim: D(2, 1, -2), torque: true, units: ['N·m', 'kgf·m', 'lbf·ft', 'lbf·in'] },
	{ dim: D(2, 1, -2), units: ['J', 'kJ', 'MJ', 'kWh', 'kcal', 'cal', 'BTU'] },
	{ dim: D(2, 1, -3), units: ['W', 'kW', 'PS', 'hp'] },
	{ dim: D(1, 0, -1), units: ['m/s', 'km/h', 'mph', 'kn', 'ft/s'] },
	{ dim: D(1, 0, -2), units: ['m/s²', 'G', 'ft/s²'] },
	{ dim: D(0, 0, 0, 0, 0, 1), units: ['rad', '°', 'rev'] },
	{ dim: D(0, 0, -1, 0, 0, 1), units: ['rad/s', 'rpm', 'Hz', '°/s'] },
	{ dim: D(0, 0, 0, 0, 1), units: ['°C', 'K', '°F'] },
	{ dim: D(2), units: ['mm²', 'cm²', 'm²', 'in²', 'ft²'] },
	{ dim: D(3), units: ['mm³', 'cm³', 'L', 'm³', 'in³'] },
	{ dim: D(4), units: ['mm⁴', 'cm⁴', 'm⁴', 'in⁴'] },
	{ dim: D(-3, 1), units: ['kg/m³', 'g/cm³', 'lb/in³'] },
	{ dim: D(3, 0, -1), units: ['L/min', 'm³/s', 'm³/h'] },
	{ dim: D(0, 0, 0, 1), units: ['A', 'mA'] },
	{ dim: D(0, 0, 1, 1), units: ['mAh', 'Ah', 'A·s'] },
	{ dim: D(2, 1, -3, -1), units: ['V', 'mV', 'kV'] },
	{ dim: D(0, 1, -2), units: ['N/mm', 'N/m', 'kgf/mm', 'lbf/in'] },
	{ dim: D(2, 1), units: ['kg·m²', 'kg·cm²', 'g·cm²'] },
	{ dim: D(-1, 1, -1), units: ['Pa·s', 'mPa·s'] },
	{ dim: D(1, 1, -3, 0, -1), units: ['W/(m·K)', 'kcal/(m·h·°C)', 'BTU/(ft·h·°F)'] },
	{ dim: D(2, 0, -2, 0, -1), units: ['J/(kg·K)', 'kJ/(kg·K)', 'kcal/(kg·°C)'] },
];

/** 単位の表示（`m/s^2` → `m/s²`、`*` → `·`、`degC` → `°C`） */
export function prettyUnit(src: string): string {
	const sup: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
	return src
		.replace(/\s+/g, '')
		.replace(/\^(-?[0-9]+)/g, (_, n: string) => [...n].map(c => sup[c]).join(''))
		.replace(/[*⋅•.×]/g, '·')
		.replace(/degC/g, '°C')
		.replace(/degF/g, '°F')
		.replace(/deg/g, '°')
		.replace(/(^|[·/(])u(?=[A-Za-z])/g, '$1µ');
}

export type UnitConversion = {
	/** 書いた値と単位の表示 */
	value: string;
	unit: string;
	/** 換算した値と単位（表示用の文字列） */
	results: { value: string; unit: string }[];
	/** Hz と rad/s・°/s を並べたか（1 Hz = 2π rad/s とする取り決めを添える） */
	hzNote: boolean;
};

/** 換算の結果の値の表示。有効数字 4 桁。大きすぎ・小さすぎは ×10ⁿ */
export function formatUnitValue(v: number): string {
	if (!Number.isFinite(v)) return '—';
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e6 || abs < 1e-3) {
		const [mant, exp] = v.toExponential(3).split('e');
		const sup: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
		const power = [...String(Number(exp))].map(c => sup[c]).join('');
		return `${Number(mant)}×10${power}`;
	}
	return String(Number(v.toPrecision(4)));
}

const NUMBER = /^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[-+]?[0-9]{1,3})?/i;
const MAX_SOURCE = 120;
const MAX_TARGETS = 3;

/**
 * `$[unit …]` の中身（`9.81 m/s^2`、`100km/h to=m/s`、`20 °C to=°F,K`）を換算する。読めなければ UnitError。
 * to= を省くと、同じ次元のよく使う単位を 3 つまで並べる。
 */
export function convertUnitSource(text: string): UnitConversion {
	const src = text.trim();
	if (src === '' || src.length > MAX_SOURCE) throw new UnitError('syntax');
	const m = NUMBER.exec(src);
	if (m == null) throw new UnitError('syntax');
	const value = Number(m[0]);
	if (!Number.isFinite(value)) throw new UnitError('syntax');

	let rest = src.slice(m[0].length);
	let targets: string[] | null = null;
	const to = /\sto=(\S+)\s*$/i.exec(` ${rest}`);
	if (to != null) {
		targets = to[1].split(',').filter(t => t !== '');
		if (targets.length === 0 || targets.length > MAX_TARGETS) throw new UnitError('syntax');
		rest = ` ${rest}`.slice(0, to.index);
	}
	const unitSrc = rest.trim();
	if (unitSrc === '') throw new UnitError('noUnit');
	const from = parseUnit(unitSrc);
	const unit = prettyUnit(unitSrc);

	let results: { value: string; unit: string }[];
	if (targets != null) {
		results = targets.map(t => {
			const parsed = parseUnit(t);
			const v = convertUnit(value, from, parsed);
			// 大きすぎて Infinity になったものは出さない（1e308 km を mm に、など）
			if (!Number.isFinite(v)) throw new UnitError('range');
			return { value: formatUnitValue(v), unit: prettyUnit(t) };
		});
	} else {
		const all = pickCandidates(value, from, unit);
		results = all.filter(r => r.value !== '—');
		if (all.length > 0 && results.length === 0) throw new UnitError('range');
	}
	const shown = [unit, ...results.map(r => r.unit)];
	return { value: m[0], unit, results, hzNote: shown.some(u => u.includes('Hz')) && shown.some(u => RADIAN_UNIT.test(u)) };
}

/** 表示した単位（prettyUnit のあと）が rad か ° を含むか（°C・°F は除く） */
const RADIAN_UNIT = /rad|°(?![CF])/;

function pickCandidates(value: number, from: ParsedUnit, unit: string): { value: string; unit: string }[] {
	const group = CANDIDATES.find(c => sameDim(c.dim, from.dim) && (c.torque == null || c.torque === from.hasForce))
		?? CANDIDATES.find(c => sameDim(c.dim, from.dim));
	if (group == null) {
		// 候補の無い次元は、SI の基本の単位の組み合わせで出す
		const si = siUnitText(from.dim);
		if (si === unit) return [];
		return [{ value: formatUnitValue(convertUnit(value, from, { ...from, scale: 1, offset: from.offset != null ? 0 : null })), unit: si }];
	}
	const all = group.units
		.filter(u => u !== unit)
		.map(u => {
			const v = convertUnit(value, from, parseUnit(u));
			return { v, unit: u };
		});
	const fit = all.filter(({ v }) => v === 0 || (Math.abs(v) >= 1e-2 && Math.abs(v) < 1e5));
	const picked = [...fit, ...all.filter(x => !fit.includes(x))].slice(0, 3);
	// 並びは候補の順に戻す
	picked.sort((a, b) => all.indexOf(a) - all.indexOf(b));
	return picked.map(({ v, unit: u }) => ({ value: formatUnitValue(v), unit: u }));
}

/** SI の基本の単位の組み合わせの表示（`kg·m⁻¹·s⁻²`） */
export function siUnitText(dim: Dim): string {
	const names = ['m', 'kg', 's', 'A', 'K', 'rad'];
	const sup: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
	// 質量を先に（kg·m²·s⁻² の並び）
	const order = [1, 0, 2, 3, 4, 5];
	const parts = order.filter(i => dim[i] !== 0).map(i => dim[i] === 1 ? names[i] : names[i] + [...String(dim[i])].map(c => sup[c]).join(''));
	return parts.length === 0 ? '1' : parts.join('·');
}

//#endregion

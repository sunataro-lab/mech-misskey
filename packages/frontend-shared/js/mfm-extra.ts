/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM の関数（$[naca …] / $[countdown …] / $[sandglass …] / $[linkage …] / $[windtunnel …]）の中身の読み取り。
// naca と countdown は、連合向けの HTML（packages/backend/src/core/MfmService.ts）にも同じ規則の写しがある。直すときは両方を直す。

import * as mfm from 'mfm-js';

/** 関数の中身を文字列に戻す（`$[countdown 2026-12-10T12:00:00Z]` → `2026-12-10T12:00:00Z`） */
export function fnChildText(token: mfm.MfmFn): string {
	return mfm.toString(token.children).trim();
}

/**
 * NACA 4 桁の番号（`2412` など）。読めなければ null。
 * 1 桁目 = 最大キャンバー（翼弦の %）、2 桁目 = その位置（翼弦の 1/10）、3〜4 桁目 = 最大厚み（翼弦の %）。
 */
export function parseNacaCode(text: string): string | null {
	const code = text.replace(/^NACA\s*/i, '');
	if (!/^[0-9]{4}$/.test(code)) return null;
	const m = Number(code[0]);
	const p = Number(code[1]);
	const t = Number(code.slice(2));
	// キャンバーがあるのに位置が 0 は式が成り立たない。厚み 0 は形にならない
	if (m > 0 && p === 0) return null;
	if (t === 0) return null;
	return code;
}

/** `$[windtunnel …]` の迎角の範囲 [°]（Mech-Misskey で追加。失速の先は簡易のモデルになる） */
export const WINDTUNNEL_MIN_AOA = -10;
export const WINDTUNNEL_MAX_AOA = 20;

/**
 * `$[windtunnel 2412]` / `$[windtunnel NACA 2412 aoa=4]` の中身。読めなければ null（連合向けの HTML では読まない）。
 * 迎角（aoa= か a=、度）は省略すると 4°。小数 1 桁まで、範囲は WINDTUNNEL_MIN_AOA〜WINDTUNNEL_MAX_AOA。
 */
export function parseWindtunnel(text: string): { code: string; aoa: number } | null {
	const tokens = text.replace(/^NACA\s+/i, '').split(/\s+/).filter(t => t !== '');
	if (tokens.length === 0 || tokens.length > 2) return null;
	const code = parseNacaCode(tokens[0]);
	if (code == null) return null;
	let aoa = 4;
	if (tokens.length === 2) {
		const match = /^(?:aoa|a)=(-?[0-9]{1,2}(?:\.[0-9])?)$/i.exec(tokens[1]);
		if (match == null) return null;
		aoa = Number(match[1]);
		if (!(aoa >= WINDTUNNEL_MIN_AOA && aoa <= WINDTUNNEL_MAX_AOA)) return null;
	}
	return { code, aoa };
}

// 時差つきの ISO 8601（秒・小数秒は省略可。日付と時刻の間は T か空白）
const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/i;

/** その月の日数（グレゴリオ暦。month は 1〜12）。Date.parse は 2 月 31 日を 3 月 3 日と読むので、日は先に確かめる */
function daysInMonth(year: number, month: number): number {
	if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
	return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * カウントダウンの目標の時刻（UNIX 時刻のミリ秒）。読めなければ null。
 * 受けるのは、時差つきの ISO 8601（`2026-12-10T12:00:00Z`、`2026-12-10T21:00+09:00`）か、UNIX 時刻の秒。
 * 時差の無い日時は、読む人の時間帯で意味が変わるので受けない。
 */
export function parseCountdownTime(text: string): number | null {
	if (/^[0-9]{1,12}$/.test(text)) {
		return Number(text) * 1000;
	}
	const match = ISO_WITH_OFFSET.exec(text);
	if (match == null) return null;
	const [, year, month, day, hour, minute] = match;
	// 省略できる組（秒・小数秒）は undefined になりうる
	const second = match.at(6);
	const fraction = match.at(7);
	const offset = match[8].toUpperCase();
	if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > daysInMonth(Number(year), Number(month))) return null;
	if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
	// 時差は時が 23、分が 59 まで（Date.parse が範囲の外をどう扱うかに頼らない）
	if (offset !== 'Z' && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59)) return null;
	const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second ?? '00'}${fraction != null ? `.${fraction}` : ''}${offset}`);
	return Number.isNaN(time) ? null : time;
}

/**
 * 砂時計（`$[sandglass 10m]`。mech.2 で countdown から分けた。2026-12-16 のユーザーの決定）の長さの下限と上限 [ms]: 10 秒〜24 時間。
 * 数え始めは、画面の「スタート」（見る人ごと）か、`.posted` を付けるとノートの投稿の時刻
 */
export const SANDGLASS_MIN = 10_000;
export const SANDGLASS_MAX = 24 * 3_600_000;
/** 1 つのノートで砂が落ちる（動く）砂時計の数。残りは止めた絵（量と残り時間は変わる） */
export const SANDGLASS_ANIMATED = 2;

const SANDGLASS_LENGTH = /^([0-9]{1,5}(?:\.[0-9]{1,2})?)(s|m|h)?$/;
const SANDGLASS_UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 };

/**
 * 砂時計の長さ（`$[sandglass 10m]` の中身）をミリ秒にする。単位は s・m・h（小文字）で、書かなければ分。10 秒〜24 時間。
 * 読めない・範囲の外は null（呼ぶ側は関数の原文のまま出す）
 */
export function parseSandglassLength(text: string): number | null {
	const m = SANDGLASS_LENGTH.exec(text.trim());
	if (m == null) return null;
	const ms = Number(m[1]) * SANDGLASS_UNIT_MS[m[2] ?? 'm'];
	if (!Number.isFinite(ms) || ms < SANDGLASS_MIN || ms > SANDGLASS_MAX) return null;
	return Math.round(ms);
}

/** 1 つのノートを描くあいだ、砂を動かしてよい砂時計かを数える（counts は mechMfmAllowed と同じ入れ物。関数の名前と重ならない鍵を使う） */
export function sandglassAnimated(counts: Map<string, number>): boolean {
	const key = 'sandglass.animate';
	const n = counts.get(key) ?? 0;
	counts.set(key, n + 1);
	return n < SANDGLASS_ANIMATED;
}

/** `$[linkage …]` の 4 節リンク機構の長さ（Mech-Misskey で追加。連合向けの HTML では読まない） */
export type LinkageParams = {
	/** 固定節（原動節と従動節の支点の間） */
	ground: number;
	/** 原動節（クランク。これを回す） */
	crank: number;
	/** 中間節（連結棒） */
	coupler: number;
	/** 従動節（てこ） */
	rocker: number;
	/** 中間節の上の点（原動節の側の端から中間節に沿って along、左に offset）。軌跡を描く */
	point: { along: number; offset: number } | null;
};

/** 長さの上限（大きすぎる値と桁の多い値は、描く前に断る） */
export const LINKAGE_MAX_LENGTH = 10000;
const LINKAGE_NUMBER = /^-?[0-9]{1,5}(?:\.[0-9]{1,3})?$/;

const LINKAGE_KEYS: Record<string, keyof Omit<LinkageParams, 'point'>> = {
	ground: 'ground',
	d: 'ground',
	crank: 'crank',
	a: 'crank',
	coupler: 'coupler',
	b: 'coupler',
	rocker: 'rocker',
	c: 'rocker',
};

function parseLinkageNumber(text: string, allowNonPositive: boolean): number | null {
	if (!LINKAGE_NUMBER.test(text)) return null;
	const value = Number(text);
	if (!Number.isFinite(value) || Math.abs(value) > LINKAGE_MAX_LENGTH) return null;
	if (!allowNonPositive && value <= 0) return null;
	return value;
}

/**
 * `$[linkage …]` の中身。読めなければ null。
 * 書き方: `ground=100 crank=40 coupler=120 rocker=80`（d / a / b / c とも書ける）か、4 つの数を固定節・原動節・中間節・従動節の順に。
 * 先頭の `4bar` は省略できる。`point=60,20` で中間節の上の点の軌跡を描く。
 * 組み立てられるかどうかはここでは見ない（描く部品が判定して表示する）。
 */
export function parseLinkage(text: string): LinkageParams | null {
	const tokens = text.split(/\s+/).filter(t => t !== '');
	if (tokens[0]?.toLowerCase() === '4bar') tokens.shift();
	if (tokens.length === 0 || tokens.length > 8) return null;

	const lengths: Partial<Record<keyof Omit<LinkageParams, 'point'>, number>> = {};
	let point: LinkageParams['point'] = null;
	const positional: number[] = [];

	for (const token of tokens) {
		const eq = token.indexOf('=');
		if (eq === -1) {
			const value = parseLinkageNumber(token, false);
			if (value == null) return null;
			positional.push(value);
			continue;
		}
		const key = token.slice(0, eq).toLowerCase();
		const raw = token.slice(eq + 1);
		if (key === 'point' || key === 'p') {
			if (point != null) return null;
			const parts = raw.split(',');
			if (parts.length < 1 || parts.length > 2) return null;
			const along = parseLinkageNumber(parts[0], true);
			const offset = parts.length === 2 ? parseLinkageNumber(parts[1], true) : 0;
			if (along == null || offset == null) return null;
			point = { along, offset };
			continue;
		}
		const name = LINKAGE_KEYS[key] as keyof typeof lengths | undefined;
		if (name == null || lengths[name] != null) return null;
		const value = parseLinkageNumber(raw, false);
		if (value == null) return null;
		lengths[name] = value;
	}

	if (positional.length > 0) {
		// 位置で書くときは 4 つとも位置で書く（名前つきと混ぜると順番が分からない）
		if (positional.length !== 4 || Object.keys(lengths).length > 0) return null;
		[lengths.ground, lengths.crank, lengths.coupler, lengths.rocker] = positional;
	}

	const { ground, crank, coupler, rocker } = lengths;
	if (ground == null || crank == null || coupler == null || rocker == null) return null;
	// 長さの比が大きすぎると、描いたときに片方が点か画面の外になる
	const all = [ground, crank, coupler, rocker];
	if (Math.max(...all) / Math.min(...all) > 1000) return null;
	return { ground, crank, coupler, rocker, point };
}

/**
 * 独自の MFM を 1 つのノートに置ける数（Mech-Misskey。mech.5 の D）。だれが書いたノートでも見た人の画面で描くので、
 * 重いもの（解き直す・格子を作る・刻んで計算する）ほど少なくする。超えたものは関数の原文のまま出す
 */
export const MECH_MFM_LIMITS: Readonly<Record<string, number>> = {
	windtunnel: 2,
	cae: 2,
	// 粒子法（mech.9）。押してから計算し、同時に走るのは画面全体で 1 つ
	orifice: 2,
	poiseuille: 2,
	hele: 2,
	wing: 4,
	laminate: 4,
	plyfail: 4,
	crackgrowth: 4,
	// トライボロジー（mech.10）
	jbearing: 4,
	// 音響・騒音（mech.10）
	tube: 4,
	// 信頼性工学（mech.10）
	weibull: 4,
	// 機構（mech.11）
	cam: 4,
	arm2: 4,
	// グラフ（mech.11）。式を 4 つまで重ねる・表は 200 行まで
	plot: 4,
	csv: 4,
	// 計算（mech.12）。calc は軽いので 16、matrix は KaTeX で組むので 8
	calc: 16,
	matrix: 8,
	// 常微分方程式（mech.12）。主スレッドで 1 つ 100 ms まで解くので 4
	ode: 4,
	// 立体の骨組み（mech.12）。節点 60・部材 120 まで、帯行列で解くが表示の部品が重いので 2
	frame3d: 2,
	// 6 軸アーム・クラドニ図形（mech.12）。3D の図と固有値の計算で重いので 2
	arm6: 2,
	chladni: 2,
	// 衛星の地上軌跡・再突入（2026.12.0-mech.6）。主スレッドで数 ms〜100 ms の計算なので 4
	groundtrack: 4,
	reentry: 4,
	// 姿勢制御（2026.12.0-mech.6）。RK4 で 100 ms まで・押して再生なので 4
	attitude: 4,
	// 風の三角形・重量と重心・離着陸の距離（2026.12.0-mech.6）。軽い計算なので 8
	windtri: 8,
	wbal: 8,
	takeoff: 8,
	// 格子法の CFD（2026.12.0-mech.6）。Worker で最大 30 秒・画面全体で同時に 1 つなので、ノート 1 つに 1
	cfd: 1,
	// 極配置・離散化（2026.12.0-mech.7）。行列の指数関数で応答を出すので軽いが、図が 2 つあるので 4
	place: 4,
	c2d: 4,
	// 直流モーター・ステッピングモーター・慣性の換算（2026.12.0-mech.7）。軽い計算なので 8
	dcmotor: 8,
	stepper: 8,
	inertia: 8,
	// G コードのプレビュー（2026.12.0-mech.7）。300 行・線分 2 万本の 3D の図なので 2
	gcode: 2,
	// 切削条件（2026.12.0-mech.7）。軽い計算なので 8
	cutting: 8,
	// 品質工学の X̄-R 管理図・工程能力指数・直交表（2026.12.0-mech.7）。表と図が大きいので 4
	xbar: 4,
	cpk: 4,
	doe: 4,
	// エンジンの性能曲線・走行性能・1/4 車モデル・タイヤ（2026.12.0-mech.8）。図が 2 つ前後あり、数 ms〜20 ms の計算なので 4
	engine: 4,
	vehicle: 4,
	quartercar: 4,
	tire: 4,
	// 風車・プロペラの翼素運動量理論（2026.12.0-mech.8）。翼型の計算から始めて 30 ms ほどかかるので 2。比速度は軽いので 8
	windturbine: 2,
	prop: 2,
	specspeed: 8,
	// 電気回路・不連続繊維の弾性率。軽い計算（図が 2〜3 個）なので 8
	circuit: 8,
	shortfiber: 8,
	step: 4,
	pid: 4,
	truss: 4,
	fft: 4,
	linkage: 4,
	pendulum: 4,
	gear: 4,
	heat: 4,
	flow: 4,
	vib2: 4,
	dpend: 4,
	bode: 6,
	nyquist: 6,
	pzmap: 6,
	beam: 6,
	buckling: 6,
	cycle: 6,
	pipe: 6,
	vib: 6,
	orbit: 6,
	nozzle: 6,
	aircraft: 6,
	epolar: 6,
	stribeck: 6,
	aweight: 6,
	masslaw: 6,
	rbd: 6,
	naca: 8,
	mohr: 8,
	uncertainty: 8,
	bridge: 8,
	fin: 8,
	hx: 8,
	pump: 8,
	critspeed: 8,
	balance: 8,
	atm: 8,
	rocket: 8,
	mixrule: 8,
	sandwich: 8,
	sif: 8,
	goodman: 8,
	miner: 8,
	hertz: 8,
	spl: 8,
	mtbf: 8,
	planet: 8,
	rbearing: 8,
	spring: 8,
	shaft: 8,
	unit: 16,
	ra: 16,
	gdt: 16,
	countdown: 16,
	sandglass: 4,
};

/** 独自の MFM を、種類を問わず 1 つのノートに置ける数 */
export const MECH_MFM_TOTAL = 24;

/**
 * 1 つのノートを描くあいだ数え、置いてよいかを返す（counts は描くたびに新しく作る）。
 * 独自の MFM でない名前は数えず、いつでも true
 */
export function mechMfmAllowed(counts: Map<string, number>, name: string): boolean {
	if (!Object.hasOwn(MECH_MFM_LIMITS, name)) return true;
	const total = counts.get('') ?? 0;
	const own = counts.get(name) ?? 0;
	if (total >= MECH_MFM_TOTAL || own >= MECH_MFM_LIMITS[name]) return false;
	counts.set('', total + 1);
	counts.set(name, own + 1);
	return true;
}


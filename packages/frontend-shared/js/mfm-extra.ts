/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM の関数（$[naca …] / $[countdown …] / $[linkage …] / $[windtunnel …]）の中身の読み取り。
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
	if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null;
	if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
	const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second ?? '00'}${fraction != null ? `.${fraction}` : ''}${offset}`);
	return Number.isNaN(time) ? null : time;
}

/** 砂時計の長さ（`$[countdown.sand=1h …]`、mech.9）の下限と上限 [ms]: 1 分〜30 日 */
export const COUNTDOWN_SAND_MIN = 60_000;
export const COUNTDOWN_SAND_MAX = 30 * 86_400_000;
/** 1 つのノートで砂が落ちる（動く）砂時計の数。残りは止めた絵（量だけ 1 秒ごとに変わる） */
export const COUNTDOWN_SAND_ANIMATED = 2;

const SAND_LENGTH = /^([0-9]{1,6}(?:\.[0-9]{1,3})?)(s|m|h|d)$/;
const SAND_UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * 砂時計の長さ（`sand=90m` の値）をミリ秒にする。単位は s・m・h・d（小文字）で、1 分〜30 日。
 * 値が無い（`$[countdown.sand …]`）・読めない・範囲の外は null（呼ぶ側は関数の原文のまま出す）
 */
export function parseSandLength(value: unknown): number | null {
	if (typeof value !== 'string') return null;
	const m = SAND_LENGTH.exec(value);
	if (m == null) return null;
	const ms = Number(m[1]) * SAND_UNIT_MS[m[2]];
	if (!Number.isFinite(ms) || ms < COUNTDOWN_SAND_MIN || ms > COUNTDOWN_SAND_MAX) return null;
	return ms;
}

/** 1 つのノートを描くあいだ、砂を動かしてよい砂時計かを数える（counts は mechMfmAllowed と同じ入れ物。関数の名前と重ならない鍵を使う） */
export function sandAnimated(counts: Map<string, number>): boolean {
	const key = 'countdown.sand';
	const n = counts.get(key) ?? 0;
	counts.set(key, n + 1);
	return n < COUNTDOWN_SAND_ANIMATED;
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
	unit: 16,
	ra: 16,
	gdt: 16,
	countdown: 16,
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


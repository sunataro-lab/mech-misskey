/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[sandglass 10m] の砂時計の形と砂の量（Mech-Misskey で追加。mech.9。mech.2 で countdown から分けた）。
// 砂の量は「残り時間 ÷ 長さ」で決め、首から落ちる粒だけを動かす（粒状体の計算はしない。2026-12-14 の決定）。
// 形は高さ 2（下の端 y = −1、首 y = 0、上の端 y = +1）、幅は首からの距離 s の関数（軸対称の見た目）

/** 首の半幅と、ふくらみのいちばん広いところの半幅 */
export const NECK = 0.06;
export const BULB = 0.72;
/** 砂の量（片方のふくらみの体積に対する割合。満杯にはしない） */
const FILL = 0.8;
/** 下の山の斜面の傾き（見た目のための値で、測った安息角ではない） */
const PILE_SLOPE = Math.tan(30 * Math.PI / 180);
/** 体積の表の刻みの数 */
const TABLE = 200;

/** 首からの距離 s（0〜1）での半幅。ふくらみは 4 分の 1 の円の形 */
export function bulbHalfWidth(s: number): number {
	const t = Math.max(0, Math.min(1, s));
	return NECK + (BULB - NECK) * Math.sqrt(1 - (1 - t) * (1 - t));
}

/** 首から s までの体積（軸対称とみなし、半幅の 2 乗で積む）。台形の公式の表 */
const volumeTable: number[] = (() => {
	const v = [0];
	for (let k = 1; k <= TABLE; k++) {
		const a = bulbHalfWidth((k - 1) / TABLE);
		const b = bulbHalfWidth(k / TABLE);
		v.push(v[k - 1] + (a * a + b * b) / 2 / TABLE);
	}
	return v;
})();

/** 片方のふくらみの体積 */
const BULB_VOLUME = volumeTable[TABLE];

/** 首から s までの体積が vol になる s（表を線形に読む） */
function levelOfVolume(vol: number): number {
	if (vol <= 0) return 0;
	if (vol >= BULB_VOLUME) return 1;
	let lo = 0; let hi = TABLE;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (volumeTable[mid] < vol) lo = mid; else hi = mid;
	}
	const f = (vol - volumeTable[lo]) / (volumeTable[hi] - volumeTable[lo]);
	return (lo + f) / TABLE;
}

/**
 * 上に残っている砂の割合（1 = 全部上、0 = 全部下）。
 * 残りが長さより長いあいだは 1（まだ落ち始めない）、目標の時刻を過ぎたら 0
 */
export function sandTopFraction(remainingMs: number, sandMs: number): number {
	if (!(sandMs > 0)) return 0;
	if (!(remainingMs > 0)) return 0;
	return Math.min(1, remainingMs / sandMs);
}

export type SandShape = {
	/** 上の砂の面の高さ（0〜1。0 なら上は空） */
	top: number;
	/** 下の砂の平らにしたときの面の高さ（−1〜0。−1 なら下は空） */
	bottom: number;
	/** 下の山のてっぺんの高さと、山の裾の高さ（体積がほぼ同じになるよう、平らな面の上下に振り分ける） */
	peak: number;
	foot: number;
};

/** 上の砂の割合から、上下の砂の面の高さを出す */
export function sandShape(topFraction: number): SandShape {
	const f = Math.max(0, Math.min(1, topFraction));
	const top = levelOfVolume(f * FILL * BULB_VOLUME);
	// 下は端（s = 1）から首へ向かって積もる
	const below = (1 - f) * FILL * BULB_VOLUME;
	const sb = below > 0 ? levelOfVolume(BULB_VOLUME - below) : 1;
	const bottom = -sb;
	if (below <= 0) return { top, bottom: -1, peak: -1, foot: -1 };
	const w = bulbHalfWidth(sb);
	// 山の高さは斜面の傾き × 半幅。首を越えないように抑える
	const height = Math.min(PILE_SLOPE * w, Math.max(0, sb - 0.04));
	return { top, bottom, peak: Math.min(-0.04, bottom + height / 2), foot: Math.max(-1, bottom - height / 2) };
}

/** 落ちる粒（首から下の山まで）。座標は上の形と同じ */
export type Grain = { x: number; y: number; vy: number };

/** 落ちる粒の数の上限と、1 秒に出す数、見た目の重力 */
export const GRAIN_MAX = 30;
const GRAIN_RATE = 30;
const GRAIN_G = 6;

/**
 * 粒を dt 秒進める。flowing のあいだは首から出し、山のてっぺん（peak）より下に着いた粒は消す。
 * rand は 0〜1 の乱数（試験では決まった値を渡す）。出す数は経過時間から決める（描く回数によらない）
 */
export function stepGrains(grains: Grain[], dt: number, flowing: boolean, peak: number, rand: () => number, carry: { spawn: number }): Grain[] {
	const out: Grain[] = [];
	const step = Math.max(0, Math.min(0.1, dt));
	for (const g of grains) {
		const vy = g.vy - GRAIN_G * step;
		const y = g.y + vy * step;
		if (y > peak) out.push({ x: g.x, y, vy });
	}
	if (flowing) {
		carry.spawn += GRAIN_RATE * step;
		while (carry.spawn >= 1 && out.length < GRAIN_MAX) {
			carry.spawn -= 1;
			out.push({ x: (rand() - 0.5) * NECK, y: -0.02 * rand(), vy: -0.3 });
		}
		if (carry.spawn > 1) carry.spawn = 1;
	} else {
		carry.spawn = 0;
	}
	return out;
}

/** 砂時計の残り時間の表示（秒は切り上げ。1 時間以上は h:mm:ss、それより短いと m:ss） */
export function formatSandglass(ms: number): string {
	const total = Math.max(0, Math.ceil(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const sec = total % 60;
	const ss = sec.toString().padStart(2, '0');
	return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

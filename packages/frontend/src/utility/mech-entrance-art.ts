/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面と起動画面の絵（Mech-Misskey で追加）。綾織り柄の歯車と、紺とオレンジの尾を引くロケット。
// 歯の形は $[gear] と同じ計算（gear.ts）。
// 起動画面の CSS（public/loader/style.css）は読み込みの前に要るので、splashImages() の結果を書き写してある。
// 絵を変えたら写し直す（食い違いは mech-16-b1-splash.test.ts が見つける）

import { gearOutlinePath } from '@/utility/gear.js';

/** 転位係数。歯を少しやせさせて、ふちの線の分のすき間を空ける */
export const ENTRANCE_GEAR_SHIFT = -0.12;

const roundPath = (path: string, digits: number): string => path.replace(/-?\d+\.\d+/g, v => String(Number(Number(v).toFixed(digits))));

/** 円（evenodd で穴になる） */
const circle = (x: number, y: number, r: number): string => {
	const f = (v: number) => String(Number(v.toFixed(2)));
	return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
};

/** 歯車の外形（モジュール 1、中心が原点）。rotation は歯の中心線の角度 [rad]、反時計回りが正 */
export function entranceGearOutline(z: number, rotation: number): string {
	return roundPath(gearOutlinePath(z, 1, 20, ENTRANCE_GEAR_SHIFT, rotation, 4), 3);
}

/** 軸の穴と、軽くするための穴 */
export function entranceGearHoles(z: number, rotation: number): string {
	const r = z / 2;
	const n = z >= 24 ? 6 : 5;
	const holes = Array.from({ length: n }, (_, i) => {
		const a = rotation + 2 * Math.PI * i / n;
		return circle(r * 0.56 * Math.cos(a), -r * 0.56 * Math.sin(a), r * 0.15);
	});
	return circle(0, 0, r * 0.16) + holes.join('');
}

/**
 * 歯車 1（歯数 z1、角度 rotation1）にかみ合う歯車 2 の角度。direction は 1 の中心から 2 の中心への向き [rad]（反時計回りが正）。
 * 中心を結ぶ線の上で、1 の歯が 2 の歯みぞに来るようにする
 */
export function meshRotation(z1: number, rotation1: number, z2: number, direction: number): number {
	return direction + Math.PI + (Math.PI - (rotation1 - direction) * z1) / z2;
}

export type EntranceGear = {
	z: number;
	/** 初めの角度 [rad] */
	rotation: number;
	/** 中心の位置（モジュール 1 の長さ。x は右、y は下が正） */
	x: number;
	y: number;
	/** 1 回転の秒数。負なら反時計回り */
	period: number;
};

/** 大きい歯車の歯数と、1 回転の秒数 */
const MAIN = { z: 28, rotation: 0, period: 70 };

/** 大 1・小 2 の歯車の列。小さい歯車は、歯数の比のとおりの速さで逆に回る。directions は小さい歯車のある向き [°] */
export function entranceGears(small: { z: number; direction: number }[]): EntranceGear[] {
	return [
		{ ...MAIN, x: 0, y: 0 },
		...small.map(({ z, direction }): EntranceGear => {
			const phi = direction * Math.PI / 180;
			const a = (MAIN.z + z) / 2;
			return {
				z,
				rotation: meshRotation(MAIN.z, MAIN.rotation, z, phi),
				x: a * Math.cos(phi),
				y: -a * Math.sin(phi),
				period: -MAIN.period * z / MAIN.z,
			};
		}),
	];
}

/** 歯車の絵の 1 辺の半分（歯先円に、ふちの線の分を足したもの。モジュール 1） */
export const gearHalfSize = (z: number): number => z / 2 + 1.2;

export type ArtShape = { d: string; fill: string; opacity?: number };

/** ロケットの尾。原点がロケットの真ん中、右が進む向き */
export const ROCKET_TAIL: ArtShape[] = [
	{ d: 'M-58-15C-120-44-196-54-318-22C-214-34-150-10-104 8C-86 14-70 14-58 12Z', fill: '#2f55a4' },
	{ d: 'M-58 14C-110 36-176 38-268 20C-186 24-140 6-100-12C-84-18-68-16-58-12Z', fill: '#f58220' },
	{ d: 'M-58-6C-106-14-150-8-214 8C-150 2-106 10-58 7Z', fill: '#ffc46b' },
];

/** ロケットの本体 */
export const ROCKET_BODY: ArtShape[] = [
	{ d: 'M-8-28C-26-52-54-62-80-60C-70-46-64-32-56-14Z', fill: '#1d3568' },
	{ d: 'M-8 28C-26 52-54 62-80 60C-70 46-64 32-56 14Z', fill: '#14264d' },
	{ d: 'M-54-13H-68V13H-54Z', fill: '#31415f' },
	{ d: 'M98 0C72-24 34-33-6-31C-28-30-44-25-56-18V18C-44 25-28 30-6 31C34 33 72 24 98 0Z', fill: '#f58220' },
	{ d: 'M98 0C72 24 34 33-6 31C-28 30-44 25-56 18V8C-10 16 50 14 98 0Z', fill: '#d9620f' },
	{ d: 'M98 0C84-13 68-21 50-26Q58 0 50 26C68 21 84 13 98 0Z', fill: '#24427f' },
	{ d: 'M4 0a14 14 0 1 0 28 0a14 14 0 1 0-28 0Z', fill: '#fff' },
	{ d: 'M8.5 0a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0Z', fill: '#3f8fd6' },
];

/** ロケットの絵の範囲: x, y, 幅, 高さ */
export const ROCKET_VIEW = [-322, -66, 424, 132] as const;

/** 引用符なしの url() と、HTML に直に入る CSS の両方で使える形にする */
export function cssDataUri(svg: string): string {
	return `data:image/svg+xml,${svg.replace(/[%"'<>&#(){}\s\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}`;
}

/** 起動画面の歯車とロケット（SVG） */
export function splashImages(): { gear: string; rocket: string } {
	const z = 16;
	const m = 10;
	const outline = roundPath(gearOutlinePath(z, m, 20, 0, 0, 2), 0).replace(/ ?([MLAZ]) ?/g, '$1')
		.replace(/([\d-]+ [\d-]+)L\1(?=L)/g, '$1'); // 丸めて同じになった点を省く
	const half = gearHalfSize(z) * m;
	const gear = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-half} ${-half} ${2 * half} ${2 * half}">`
		+ '<linearGradient id="a" x2="0" y2="1"><stop stop-color="#3fa0ee"/><stop offset=".55" stop-color="#1c4f9c"/><stop offset="1" stop-color="#10151f"/></linearGradient>'
		+ '<pattern id="b" width="20" height="20" patternUnits="userSpaceOnUse"><path fill="#fff" fill-opacity=".17" d="M0 0h10v5H0zM5 5h10v5H5zM10 10h10v5H10zM15 15h5v5h-5zM0 15h5v5H0z"/></pattern>'
		+ `<defs><path id="c" fill-rule="evenodd" d="${outline}${circle(0, 0, 18)}"/></defs>`
		+ '<use href="#c" fill="url(#a)" stroke="#8fc4f2" stroke-width="3" stroke-linejoin="round"/><use href="#c" fill="url(#b)"/>'
		+ '</svg>';
	const shapes = [...ROCKET_TAIL, ...ROCKET_BODY].map(({ d, fill }) => `<path fill="${fill}" d="${d}"/>`).join('');
	const rocket = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ROCKET_VIEW.join(' ')}">${shapes}</svg>`;
	return { gear, rocket };
}

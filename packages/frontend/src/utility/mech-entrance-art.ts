/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面と起動画面の絵（Mech-Misskey で追加）。平らな塗りの歯車と、軌道と、ロケット。
// 起動画面の CSS（public/loader/style.css）は読み込みの前に要るので、splashImages() の結果を書き写してある。
// 絵を変えたら写し直す（食い違いは mech-16-b1-splash.test.ts が見つける）

import { gearOutlinePath, inv } from '@/utility/gear.js';

/** SVG の中のモジュール */
const M = 10;
const RAD = Math.PI / 180;

const f = (v: number, digits = 1): string => String(Number(v.toFixed(digits)));
const svg = (half: number, body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(-half)} ${f(-half)} ${f(2 * half)} ${f(2 * half)}">${body}</svg>`;

/** 引用符なしの url() と、HTML に直に入る CSS の両方で使える形にする */
export function cssDataUri(source: string): string {
	return `data:image/svg+xml,${source.replace(/[%"'<>&#(){}\s\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}`;
}

//#region 歯車の列
export type TrainGear = {
	z: number;
	/** 中心の位置（モジュール 1 の長さ。x は右、y は下が正） */
	x: number;
	y: number;
	/** 初めの角度 [°]。CSS の rotate と同じく時計回りが正 */
	rotation: number;
	/** 1 回転の秒数。負なら反時計回り */
	period: number;
};

/** 真ん中の歯車と、それにかみ合う歯車。direction は真ん中から見た向き [°]（右が 0、下が 90） */
export function gearTrain(main: { z: number; period: number }, others: { z: number; direction: number }[]): TrainGear[] {
	return [
		{ z: main.z, x: 0, y: 0, rotation: 0, period: main.period },
		...others.map(({ z, direction }): TrainGear => {
			const phi = direction * RAD;
			const a = (main.z + z) / 2;
			// 中心を結ぶ線の上で、真ん中の歯が相手の歯みぞに来るようにする
			const rotation = (phi + Math.PI + (Math.PI + phi * main.z) / z) / RAD;
			const pitch = 360 / z;
			return { z, x: a * Math.cos(phi), y: a * Math.sin(phi), rotation: ((rotation % pitch) + pitch) % pitch, period: -main.period * z / main.z };
		}),
	];
}
//#endregion

//#region 平らな塗りの歯車
/** 本体、内側の面、軸 */
export type GearColors = readonly [string, string, string];

/** 線の太さ */
const EDGE = 3;

/** 歯 1 枚（歯の中心が右向き）。根元に丸みを付け、相手の歯とのすき間のぶんだけ、やせさせる */
function tooth(z: number): { d: string; root: number } {
	const alpha = 20 * RAD;
	const r = M * z / 2;
	const rb = r * Math.cos(alpha);
	const rf = r - M * 1.22;
	const root = rf - EDGE / 2;
	const top = r + M * 0.94 - EDGE / 2;
	const st = Math.max(rb, rf);
	const half = (q: number): number => Math.PI / 2 * M / (2 * r) + inv(alpha) - inv(Math.acos(Math.min(1, rb / q))) - (EDGE / 2 + 0.7) / q;
	const p = (q: number, t: number): string => `${f(q * Math.cos(t))} ${f(q * Math.sin(t))}`;
	const qs = [st, (st + top) / 2, top];
	const fillet = 3 / root;
	const a = half(st);
	const d = `M${p(root - 8, -a - fillet)}L${p(root, -a - fillet)}Q${p(root, -a)} ${p(root + 3.5, -a)}`
		+ qs.map(q => 'L' + p(q, -half(q))).join('')
		+ `Q${p(top + 0.4, 0)} ${p(top, half(top))}`
		+ `L${p(qs[1], half(qs[1]))}L${p(qs[0], half(qs[0]))}`
		+ `L${p(root + 3.5, a)}Q${p(root, a)} ${p(root, a + fillet)}L${p(root - 8, a + fillet)}Z`;
	return { d, root };
}

/** 歯車の絵の 1 辺の長さ（モジュール 1） */
export const gearSize = (z: number): number => 2 * (M * (z / 2 + 1) + 3) / M;

/** 歯車の SVG。arms は内側の面の腕の数 */
export function flatGear(z: number, [body, web, hub]: GearColors, arms: number): string {
	const { d, root } = tooth(z);
	const r = root + EDGE / 2;
	const teeth = Array.from({ length: z }, (_, i) => `<use href="#t" transform="rotate(${f(360 * i / z, 2)})"/>`).join('');
	const arm = Array.from({ length: arms }, (_, i) => `<path d="M0 0V${f(-r * 0.8)}" transform="rotate(${f(360 * i / arms, 2)})"/>`).join('');
	return svg(M * (z / 2 + 1) + 3,
		`<defs><path id="t" d="${d}"/></defs><g fill="${body}" stroke="${body}" stroke-width="${EDGE}" stroke-linejoin="round"><circle r="${f(root)}"/>${teeth}</g>`
		+ `<circle r="${f(r * 0.76)}" fill="${web}"/><g stroke="${body}" stroke-opacity=".55" stroke-width="${f(r * 0.11)}">${arm}</g>`
		+ `<circle r="${f(r * 0.31)}" fill="${body}"/><circle r="${f(r * 0.2)}" fill="${hub}"/>`);
}

/** 昼・明るいテーマ */
export const GEAR_DAY = {
	mist: ['#d5e6f5', '#e6f0f9', '#6aa9e0'],
	blue: ['#4f97d6', '#6aa9e0', '#eaf4fc'],
	pale: ['#a3c8e8', '#b5d4ee', '#eaf4fc'],
	amber: ['#f0a55c', '#f4b678', '#fdf1e4'],
} as const;

/** 夜・暗いテーマ。昼の色のままだと薄く見える */
export const GEAR_NIGHT = {
	main: ['#5a9ddb', '#75b0e6', '#e9f4fd'],
	upper: ['#3a7abb', '#4f8dcb', '#e3f1fc'],
	blue: ['#2a78c2', '#3f8dd6', '#e3f1fc'],
	pale: ['#5c95cb', '#72a7d9', '#e3f1fc'],
	amber: ['#e98d35', '#f2a452', '#fdf1e4'],
} as const;
//#endregion

//#region 入口の軌道
/** 軌道の円。radius は半径、tilt は奥へ倒す角度 [°]、heading は画面の中の向き [°]（マイナスが右上がり） */
export type Orbit = { radius: number; tilt: number; heading: number };

/** 入口の長さの単位は、真ん中の歯車（40 枚）のモジュールが 11.6 になる長さ */
export const ENTRANCE_MODULE = 11.6;
/** 内側は星、外側はロケット。向きはそろえる。狭い画面の帯では、はみ出さないように少し寝かせる */
export const entranceOrbits = (narrow: boolean): { star: Orbit; rocket: Orbit } => {
	const heading = narrow ? -38 : -66;
	return { star: { radius: 325, tilt: 66, heading }, rocket: { radius: 405, tilt: 66, heading } };
};

/** 軌道の線（一辺 1000、中心が原点）。歯車のうしろを通る半分と、手前を通る半分を分けて出す */
export function orbitLines(front: boolean, narrow: boolean): string {
	const { star, rocket } = entranceOrbits(narrow);
	const w = narrow ? 2.6 : 1; // 帯では小さく出るので、線を太くする
	const line = ({ radius: r, tilt, heading }: Orbit, color: string, halo: boolean): string => {
		const d = `M${-r} 0A${r} ${f(r * Math.cos(tilt * RAD))} 0 0 ${front ? 0 : 1} ${r} 0`;
		const paths = front
			? (halo ? `<path d="${d}" stroke="#4f97d6" stroke-opacity=".55" stroke-width="${f(8 * w)}"/>` : '') + `<path d="${d}" stroke="${color}" stroke-width="${f(4 * w)}"/>`
			: `<path d="${d}" stroke="${color}" stroke-width="${f(2.5 * w)}" stroke-opacity=".6"/>`;
		return `<g transform="rotate(${heading})">${paths}</g>`;
	};
	return svg(500, `<g fill="none" stroke-linecap="round">${line(star, '#fff', true)}${line(rocket, '#f4b678', false)}</g>`);
}
//#endregion

//#region 起動画面
const circle = (r: number): string => `M${f(-r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
const dot = (r: number, deg: number, size: number, fill = ''): string => `<circle cx="${f(r * Math.cos(deg * RAD))}" cy="${f(r * Math.sin(deg * RAD))}" r="${size}"${fill === '' ? '' : ` fill="${fill}"`}/>`;

const BODY = 'M108 0C84-20 52-27 14-27C-14-27-40-23-58-15V15C-40 23-14 27 14 27C52 27 84 20 108 0Z';
const rocketSvg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -60 270 120">${body}</svg>`;

/** 歯車のほうの軌道 */
const splashOrbit = (line: string, pale: string): string => svg(500,
	`<g fill="none" stroke="${line}" stroke-opacity=".75" stroke-width="2" stroke-linecap="round"><circle r="128" stroke-dasharray="${f(128 * Math.PI / 2 - 40)} 40"/><circle r="190" stroke-dasharray="1 ${f(190 * Math.PI / 45 - 1, 3)}"/></g>`
	+ dot(128, 200, 8, '#f0a55c') + dot(190, 20, 9, pale));

/** 設計図の縮める率。線の太さは、縮めても変わらないように割り戻す */
const DRAFT_SCALE = 0.44;
const draftLine = (w: number): string => f(w * 0.52 / DRAFT_SCALE);

/** 設計図の歯車（線だけ） */
function draftGear(z: number, opacity: number): string {
	const root = M * (z / 2 - 1.25);
	const outline = gearOutlinePath(z, M, 20, -0.05, 0, 1)
		.replace(/A \S+ \S+ 0 0 0 /g, 'L ')
		.replace(/-?\d+\.\d+/g, v => f(Number(v), 0))
		.replace(/ ?([MLZ]) ?/g, '$1')
		.replace(/([\d-]+ [\d-]+)(?:L\1)+(?=[LZ])/g, '$1'); // 丸めて同じになった点を省く
	return svg(M * (z / 2 + 1) + 3,
		`<path fill="none" stroke="#000" stroke-opacity="${opacity}" stroke-width="${draftLine(opacity === 1 ? 4.6 : 3.8)}" stroke-linejoin="round" d="${outline}${circle(Math.round(root * 0.78))}${circle(Math.round(root * (z > 14 ? 0.2 : 0.24)))}"/>`);
}

/** 起動画面の絵。style.css に出てくる順 */
export function splashImages(): Record<string, string> {
	const module = 7.6;
	// 設計図の中心線とピッチ円
	const train = gearTrain({ z: 22, period: 9 }, [{ z: 28, direction: 143 }, { z: 28, direction: -42 }, { z: 14, direction: 62 }])
		.map(g => ({ x: g.x * module, y: g.y * module, r: g.z * module / 2 }));
	const pitch = train.map(({ x, y, r }) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}"/>`).join('');
	const cross = train.map(({ x, y, r }) => `M${f(x - r - 18)} ${f(y)}H${f(x + r + 18)}M${f(x)} ${f(y - r - 18)}V${f(y + r + 18)}`).join('');
	return {
		// 歯車（設定で選んだとき）
		big: flatGear(42, GEAR_DAY.pale, 9),
		small: flatGear(14, GEAR_DAY.amber, 5),
		main: flatGear(22, GEAR_DAY.blue, 6),
		orbit: splashOrbit('#4f97d6', '#6aa9e0'),
		rocket: rocketSvg(`<clipPath id="c"><path d="${BODY}"/></clipPath>`
			+ '<path fill="#f39a4a" d="M-58-12C-86-16-112-8-140 0C-112 8-86 16-58 12Z"/><path fill="#fbd58c" d="M-58-6C-74-8-88-4-104 0C-88 4-74 8-58 6Z"/>'
			+ '<path fill="#ee8f3f" d="M2-22C-20-28-44-40-60-54C-68-40-68-24-58-10ZM2 22C-20 28-44 40-60 54C-68 40-68 24-58 10Z"/>'
			+ `<path fill="#fff" d="${BODY}"/><g clip-path="url(#c)"><path fill="#dfe9f3" d="M-60 6H110V40H-60Z"/><path fill="#ee8f3f" d="M66-40H120V40H66Z"/></g>`
			+ '<circle cx="26" r="11" fill="#4f97d6"/>'),
		bigDark: flatGear(42, GEAR_NIGHT.pale, 9),
		smallDark: flatGear(14, GEAR_NIGHT.amber, 5),
		mainDark: flatGear(22, GEAR_NIGHT.blue, 6),
		orbitDark: splashOrbit('#a9d4f7', '#dbecfa'),
		// 設計図（標準）。マスクに使うので、色は CSS のほうで付ける
		draftOrbit: svg(500, `<g fill="none" stroke="#000" stroke-width="${draftLine(3.4)}" stroke-linecap="round"><circle r="128" stroke-dasharray="${f(128 * Math.PI / 2 - 40)} 40"/><circle r="236" stroke-width="${draftLine(4)}" stroke-dasharray=".1 ${f(236 * Math.PI / 36 - 0.1, 3)}"/></g>`
			+ dot(128, 200, 10) + dot(236, 20, 11)),
		draftLines: svg(500, `<g fill="none" stroke="#000" stroke-width="${draftLine(1.9)}" stroke-opacity=".5" stroke-dasharray="22 7 4 7">${pitch}<path d="${cross}"/></g>`),
		draftRocket: rocketSvg(`<mask id="m"><path fill="#fff" d="M-150-60H120V60H-150Z"/><g fill="none" stroke="#000" stroke-width="5"><path d="${BODY}"/><path d="M66-30V30"/></g><circle cx="26" r="11"/></mask>`
			+ `<g mask="url(#m)"><path d="M2-22C-20-28-44-40-60-54C-68-40-68-24-58-10V10C-68 24-68 40-60 54C-44 40-20 28 2 22Z"/><path d="${BODY}"/></g><path d="M-66-9C-90-13-114-6-140 0C-114 6-90 13-66 9Z"/>`),
		draftBig: draftGear(28, 0.65),
		draftSmall: draftGear(14, 1),
		draftMain: draftGear(22, 1),
	};
}
//#endregion

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面の、時刻で変わる空（Mech-Misskey で追加）。
// 位置情報は使わず、何も外へ送らない。端末の時計と UTC との時差だけから、太陽のおよその高さを出す。
// 式: NOAA Global Monitoring Division, "General Solar Position Calculations"

const RAD = Math.PI / 180;
const DAY = 86400000;

export type SunPosition = {
	/** 高さ [°]（大気による浮き上がりは入れない） */
	altitude: number;
	/** 時角 [°]。南中が 0、午前が負 */
	hourAngle: number;
};

/** 時刻（UTC のミリ秒）と緯度・経度 [°]（東経が正）から太陽の位置 */
export function sunPosition(time: number, latitude: number, longitude: number): SunPosition {
	const year = new Date(time).getUTCFullYear();
	const start = Date.UTC(year, 0, 1);
	const days = (time - start) / DAY;
	const daysInYear = (Date.UTC(year + 1, 0, 1) - start) / DAY;
	const g = 2 * Math.PI / daysInYear * (days - 0.5);
	// 均時差 [分] と赤緯 [rad]
	const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
	const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
		- 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
	const solarMinutes = (days % 1) * 1440 + eqtime + 4 * longitude;
	const hourAngle = ((solarMinutes / 4) % 360 + 360) % 360 - 180;
	const lat = latitude * RAD;
	const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle * RAD);
	return { altitude: Math.asin(Math.min(1, Math.max(-1, sinAlt))) / RAD, hourAngle };
}

/** 南緯 35 度とみなす時間帯（オーストラリア・ニュージーランド・アフリカ南部・南米の南側） */
const SOUTHERN = /^(?:Australia\/|Antarctica\/|Pacific\/(?:Auckland|Chatham)$|Africa\/(?:Johannesburg|Maputo|Harare|Windhoek|Gaborone|Lusaka|Maseru|Mbabane)$|America\/(?:Argentina\/|Buenos_Aires$|Montevideo$|Santiago$|Punta_Arenas$|Asuncion$|Sao_Paulo$|Campo_Grande$|Cuiaba$|La_Paz$)|Atlantic\/Stanley$|Indian\/(?:Mauritius|Reunion|Antananarivo)$)/;

/**
 * 端末の時差から、見ている人のおよその緯度・経度を決め打ちする。
 * offsets は 1 月と 7 月の、UTC より何分進んでいるか。小さいほうを標準時とみなす（夏時間の分だけ太陽がずれないように）
 */
export function assumePlace(offsets: [number, number], timeZone: string): { latitude: number; longitude: number } {
	return {
		latitude: SOUTHERN.test(timeZone) ? -35 : 35,
		longitude: Math.min(...offsets) / 4,
	};
}

/** この端末の時計から見た太陽 */
export function localSun(now: Date): SunPosition & { south: boolean } {
	const year = now.getFullYear();
	let timeZone = '';
	try {
		timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
	} catch { /* 時間帯の名前が取れなければ北半球とみなす */ }
	const place = assumePlace([-new Date(year, 0, 1).getTimezoneOffset(), -new Date(year, 6, 1).getTimezoneOffset()], timeZone);
	return { ...sunPosition(now.getTime(), place.latitude, place.longitude), south: place.latitude < 0 };
}

export type Rgb = [number, number, number];

type SkyStop = {
	altitude: number;
	top: Rgb;
	/** 朝・夕方の順。朝は淡い金色、夕方は橙 */
	middle: [Rgb, Rgb];
	bottom: [Rgb, Rgb];
};

const hex = (v: number): Rgb => [v >> 16, (v >> 8) & 255, v & 255];
const both = (v: number): [Rgb, Rgb] => [hex(v), hex(v)];

// 上の端（top）は、白いロゴがのるので、白との比が 4.5 以上になる濃さにそろえてある（mech-16-b1-sky.test.ts で確かめる）
const STOPS: SkyStop[] = [
	{ altitude: -18, top: hex(0x060b20), middle: both(0x0c1636), bottom: both(0x18244e) },
	{ altitude: -10, top: hex(0x0b1638), middle: both(0x1a2a5c), bottom: [hex(0x3d4a80), hex(0x4a3f74)] },
	{ altitude: -5, top: hex(0x142a62), middle: [hex(0x445694), hex(0x4b4687)], bottom: [hex(0xd9a48e), hex(0xd0694f)] },
	{ altitude: 0, top: hex(0x1c4586), middle: [hex(0x7d92c2), hex(0x8a6c9c)], bottom: [hex(0xf6cf96), hex(0xf58b45)] },
	{ altitude: 6, top: hex(0x1f5a9e), middle: [hex(0x86b0da), hex(0x8e9cc4)], bottom: [hex(0xf8e4bd), hex(0xf8bd7c)] },
	{ altitude: 16, top: hex(0x1b66ae), middle: both(0x5ba3dc), bottom: both(0xc3e2f4) },
	{ altitude: 45, top: hex(0x1766b8), middle: both(0x4a9be2), bottom: both(0xacd8f5) },
];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;

/** a から b までで 0→1 */
const ramp = (v: number, a: number, b: number): number => Math.min(1, Math.max(0, (v - a) / (b - a)));

export type SkyColors = {
	top: Rgb;
	middle: Rgb;
	bottom: Rgb;
	/** 太陽の丸の色 */
	sun: Rgb;
	/** 太陽の濃さ 0〜1 */
	sunOpacity: number;
	/** 星の濃さ 0〜1 */
	starOpacity: number;
};

/** 太陽の高さと、午前か午後かから空の色 */
export function skyColors(altitude: number, morning: boolean): SkyColors {
	const side = morning ? 0 : 1;
	const h = Math.min(STOPS[STOPS.length - 1].altitude, Math.max(STOPS[0].altitude, altitude));
	const i = Math.max(1, STOPS.findIndex(s => s.altitude >= h));
	const [a, b] = [STOPS[i - 1], STOPS[i]];
	const t = ramp(h, a.altitude, b.altitude);
	return {
		top: mix(a.top, b.top, t),
		middle: mix(a.middle[side], b.middle[side], t),
		bottom: mix(a.bottom[side], b.bottom[side], t),
		sun: mix(morning ? [255, 226, 160] : [255, 176, 96], [255, 250, 226], ramp(altitude, 0, 20)),
		sunOpacity: ramp(altitude, -3, 0),
		starOpacity: 1 - ramp(altitude, -14, -5),
	};
}

export const cssRgb = (c: Rgb): string => `rgb(${c.join(' ')})`;

/** 空の背景。上の端の 100 px（ロゴののる所）は同じ濃さのまま */
export function skyGradient(c: SkyColors): string {
	return `linear-gradient(180deg, ${cssRgb(c.top)} 0, ${cssRgb(c.top)} 100px, ${cssRgb(c.middle)} 58%, ${cssRgb(c.bottom)} 96%)`;
}

/** 太陽の丸の中心（画面の幅・高さに対する %）。北半球では南を、南半球では北を見ているとして、東から昇って西に沈む */
export function sunPlace(sun: SunPosition, south: boolean): { x: number; y: number } {
	const x = Math.min(1.1, Math.max(-1.1, sun.hourAngle / 105));
	return { x: 50 + (south ? -44 : 44) * x, y: 88 - sun.altitude * 0.78 };
}

/** 決まった並びの星（実際の星座ではない）。x・y は 0〜1、r は px */
export function stars(count: number): { x: number; y: number; r: number; o: number }[] {
	let seed = 20261225;
	const next = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 4294967296;
	};
	return Array.from({ length: count }, () => {
		const bright = next() ** 3;
		return { x: next(), y: next() ** 1.4 * 0.86, r: 0.7 + bright * 1.2, o: 0.45 + bright * 0.55 };
	});
}

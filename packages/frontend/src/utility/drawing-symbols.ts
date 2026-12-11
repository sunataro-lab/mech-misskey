/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 製図の記号の MFM（Mech-Misskey で追加）の中身の読み取り。
// $[ra 1.6]: 表面性状の図示記号（JIS B 0031 / ISO 1302）
// $[gdt position dia0.05 A B C]: 幾何公差の記入枠（JIS B 0021 / ISO 1101）

//#region 表面粗さ

export type RaProcess = 'remove' | 'any' | 'noremove';

export type RaParams = {
	/** パラメータの名前（Ra・Rz・Rq） */
	param: 'Ra' | 'Rz' | 'Rq';
	/** 値 [µm]（書いたままの文字列） */
	value: string;
	/** 除去加工: remove = 要する（既定）、any = 問わない、noremove = 許さない */
	process: RaProcess;
};

const RA_PROCESS: Record<string, RaProcess> = {
	remove: 'remove',
	除去: 'remove',
	any: 'any',
	問わない: 'any',
	noremove: 'noremove',
	除去しない: 'noremove',
};

/**
 * `$[ra …]` の中身。読めなければ null。
 * `1.6`、`Ra 1.6`、`Rz 6.3`、`Ra1.6 any`、`noremove`（値なし）。値は 0.001〜1000 µm。
 */
/** 表面粗さと幾何公差の数の、小数点を含めた文字数の上限（0.0125・1000 などが入り、記号や枠を越えない長さ） */
export const MAX_NUMBER_CHARS = 6;

export function parseRa(text: string): RaParams | null {
	const tokens = text.trim().split(/\s+/).filter(t => t !== '');
	if (tokens.length === 0 || tokens.length > 3) return null;
	let param: RaParams['param'] | null = null;
	let value: string | null = null;
	let process: RaProcess | null = null;
	for (const token of tokens) {
		const m = /^(Ra|Rz|Rq)?(?:=)?([0-9]+(?:\.[0-9]+)?|\.[0-9]+)?$/i.exec(token);
		// in で引くと constructor などプロトタイプの名前が通るので、自分の項目だけを見る
		if (Object.hasOwn(RA_PROCESS, token.toLowerCase()) || Object.hasOwn(RA_PROCESS, token)) {
			if (process != null) return null;
			process = Object.hasOwn(RA_PROCESS, token.toLowerCase()) ? RA_PROCESS[token.toLowerCase()] : RA_PROCESS[token];
		} else if (m != null && (m.at(1) != null || m.at(2) != null)) {
			const name = m.at(1);
			const num = m.at(2);
			if (name != null) {
				if (param != null) return null;
				param = (name[0].toUpperCase() + name[1].toLowerCase()) as RaParams['param'];
			}
			if (num != null) {
				if (value != null) return null;
				const v = Number(num);
				// 桁の多い数（0.0010000000 など）は記号の枠を越えるので読まない（mech.5 の D）
				if (num.length > MAX_NUMBER_CHARS) return null;
				if (!(v >= 0.001 && v <= 1000)) return null;
				value = num;
			}
		} else {
			return null;
		}
	}
	// 値の無い名前だけ（`Ra`）は読めない。除去加工の指定だけ（`noremove`）は記号だけを描く
	if (param != null && value == null) return null;
	if (value == null && process == null) return null;
	return { param: param ?? 'Ra', value: value ?? '', process: process ?? 'remove' };
}

/** 標準数列（JIS B 0031 の付表の推奨値）[µm] */
const RA_SERIES = [0.012, 0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.3, 12.5, 25, 50, 100, 200, 400];
const RZ_SERIES = [0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.3, 12.5, 25, 50, 100, 200, 400, 800, 1600];

/** 値が標準数列にあるか（Rq は見ない） */
export function inRaSeries(p: RaParams): boolean {
	if (p.value === '' || p.param === 'Rq') return true;
	const v = Number(p.value);
	return (p.param === 'Ra' ? RA_SERIES : RZ_SERIES).some(s => Math.abs(s - v) < 1e-9);
}

/**
 * 旧 JIS（JIS B 0031:1982 まで）の仕上げ記号での目安。Ra のときだけ。▽ の数（0 なら ▽ にあたらない）、除去加工をしないなら '〜'。
 * ▽▽▽▽ = 0.2a まで、▽▽▽ = 1.6a まで、▽▽ = 6.3a まで、▽ = 25a まで。
 */
export function oldJisFinish(p: RaParams): string | null {
	if (p.process === 'noremove') return '〜';
	if (p.param !== 'Ra' || p.value === '') return null;
	const v = Number(p.value);
	if (v <= 0.2) return '▽▽▽▽';
	if (v <= 1.6) return '▽▽▽';
	if (v <= 6.3) return '▽▽';
	if (v <= 25) return '▽';
	return null;
}

//#endregion

//#region 幾何公差

export type GdtKind =
	| 'straightness' | 'flatness' | 'circularity' | 'cylindricity'
	| 'lineProfile' | 'surfaceProfile'
	| 'parallelism' | 'perpendicularity' | 'angularity'
	| 'position' | 'concentricity' | 'symmetry'
	| 'runout' | 'totalRunout';

/** データムの要否: none = 付けない、required = 1 つ以上要る、optional = どちらでもよい */
type DatumRule = 'none' | 'required' | 'optional';

export const GDT_KINDS: Record<GdtKind, { names: string[]; datum: DatumRule; ja: string }> = {
	straightness: { names: ['straightness', '真直度'], datum: 'none', ja: '真直度' },
	flatness: { names: ['flatness', '平面度'], datum: 'none', ja: '平面度' },
	circularity: { names: ['circularity', 'roundness', '真円度'], datum: 'none', ja: '真円度' },
	cylindricity: { names: ['cylindricity', '円筒度'], datum: 'none', ja: '円筒度' },
	lineProfile: { names: ['line', 'lineprofile', '線の輪郭度'], datum: 'optional', ja: '線の輪郭度' },
	surfaceProfile: { names: ['surface', 'surfaceprofile', 'profile', '面の輪郭度'], datum: 'optional', ja: '面の輪郭度' },
	parallelism: { names: ['parallelism', '平行度'], datum: 'required', ja: '平行度' },
	perpendicularity: { names: ['perpendicularity', '直角度'], datum: 'required', ja: '直角度' },
	angularity: { names: ['angularity', '傾斜度'], datum: 'required', ja: '傾斜度' },
	position: { names: ['position', '位置度'], datum: 'optional', ja: '位置度' },
	concentricity: { names: ['concentricity', 'coaxiality', '同軸度', '同心度'], datum: 'required', ja: '同軸度' },
	symmetry: { names: ['symmetry', '対称度'], datum: 'required', ja: '対称度' },
	runout: { names: ['runout', 'circularrunout', '円周振れ'], datum: 'required', ja: '円周振れ' },
	totalRunout: { names: ['totalrunout', '全振れ'], datum: 'required', ja: '全振れ' },
};

const KIND_BY_NAME = new Map<string, GdtKind>(
	(Object.entries(GDT_KINDS) as [GdtKind, typeof GDT_KINDS[GdtKind]][]).flatMap(([kind, def]) => def.names.map(n => [n, kind] as [string, GdtKind])),
);

/** 実体の条件（M = 最大実体、L = 最小実体） */
export type GdtModifier = 'M' | 'L' | null;

export type GdtParams = {
	kind: GdtKind;
	/** 公差域が円・円筒（Ø を付ける） */
	diameter: boolean;
	/** 公差値（書いたままの文字列） */
	tolerance: string;
	modifier: GdtModifier;
	/** データム（`A`、共通データム `A-B`）。3 つまで */
	datums: { label: string; modifier: GdtModifier }[];
};

export type GdtErrorCode = 'invalid' | 'unknownKind' | 'datumNotAllowed' | 'datumRequired';

const MODIFIER = /(?:\((M|L)\)|(Ⓜ|Ⓛ))$/i;

function takeModifier(token: string): [string, GdtModifier] {
	const m = MODIFIER.exec(token);
	if (m == null) return [token, null];
	const c = (m.at(1) ?? (m.at(2) === 'Ⓜ' ? 'M' : 'L')).toUpperCase() as 'M' | 'L';
	return [token.slice(0, m.index), c];
}

/**
 * `$[gdt …]` の中身。読めなければ { error }。
 * `position dia0.05(M) A B C`、`平面度 0.01`、`perpendicularity 0.02 A`。種類は英語の名前か日本語の名前。
 * 直径は `dia` / `Ø` / `φ` / `⌀` を公差値の前に。実体の条件は `(M)` / `(L)` を公差値やデータムのあとに（離して書いてもよい）。
 */
export function parseGdt(text: string): { params: GdtParams } | { error: GdtErrorCode } {
	const tokens = text.trim().split(/\s+/).filter(t => t !== '');
	if (tokens.length < 2 || tokens.length > 8) return { error: 'invalid' };
	const kind = KIND_BY_NAME.get(tokens[0].toLowerCase()) ?? KIND_BY_NAME.get(tokens[0]);
	if (kind == null) return { error: 'unknownKind' };

	let rest = tokens.slice(1);
	// 離して書いた (M) / (L) を前の語につなぐ
	const joined: string[] = [];
	for (const t of rest) {
		if (/^(?:\((?:M|L)\)|Ⓜ|Ⓛ)$/i.test(t) && joined.length > 0) joined[joined.length - 1] += t;
		else joined.push(t);
	}
	rest = joined;

	const [tolRaw, modifier] = takeModifier(rest[0]);
	const tol = /^(dia|Ø|ø|φ|Φ|⌀)?([0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/i.exec(tolRaw);
	if (tol == null) return { error: 'invalid' };
	if (Number(tol[2]) > 1000 || tol[2].length > MAX_NUMBER_CHARS) return { error: 'invalid' };

	const datums: GdtParams['datums'] = [];
	for (const t of rest.slice(1)) {
		const [label, dm] = takeModifier(t);
		if (!/^[A-Z](?:-[A-Z])?$/.test(label)) return { error: 'invalid' };
		datums.push({ label, modifier: dm });
	}
	if (datums.length > 3) return { error: 'invalid' };
	if (new Set(datums.map(d => d.label)).size !== datums.length) return { error: 'invalid' };

	const rule = GDT_KINDS[kind].datum;
	if (rule === 'none' && datums.length > 0) return { error: 'datumNotAllowed' };
	if (rule === 'required' && datums.length === 0) return { error: 'datumRequired' };

	return { params: { kind, diameter: tol.at(1) != null, tolerance: tol[2], modifier, datums } };
}

/**
 * 幾何特性の記号の SVG の要素（1 辺 10 の正方形の中、中心 (5, 5)）。
 * 線は path の d、塗るものは fill: true。
 */
export function gdtSymbol(kind: GdtKind): { d: string; fill?: boolean }[] {
	switch (kind) {
		case 'straightness': return [{ d: 'M 1 5 H 9' }];
		case 'flatness': return [{ d: 'M 2.5 3 H 9.5 L 7.5 7 H 0.5 Z' }];
		case 'circularity': return [{ d: circle(5, 5, 3.5) }];
		case 'cylindricity': return [{ d: circle(5, 5, 3) }, { d: 'M 1.2 8.8 L 4.2 1.2 M 5.8 8.8 L 8.8 1.2' }];
		case 'lineProfile': return [{ d: 'M 1 7 A 4 4 0 0 1 9 7' }];
		case 'surfaceProfile': return [{ d: 'M 1 7 A 4 4 0 0 1 9 7 Z' }];
		case 'parallelism': return [{ d: 'M 1.5 8.5 L 4.5 1.5 M 5.5 8.5 L 8.5 1.5' }];
		case 'perpendicularity': return [{ d: 'M 1 8.5 H 9 M 5 8.5 V 1.5' }];
		case 'angularity': return [{ d: 'M 1 8.5 H 9 M 1 8.5 L 8.5 2.5' }];
		case 'position': return [{ d: circle(5, 5, 2.6) }, { d: 'M 0.8 5 H 9.2 M 5 0.8 V 9.2' }];
		case 'concentricity': return [{ d: circle(5, 5, 3.8) }, { d: circle(5, 5, 1.9) }];
		case 'symmetry': return [{ d: 'M 0.8 5 H 9.2 M 2.5 2.8 H 7.5 M 2.5 7.2 H 7.5' }];
		case 'runout': return [{ d: 'M 2.5 8.5 L 7.5 2' }, { d: 'M 7.8 1.6 L 4.9 2.6 L 6.9 4.1 Z', fill: true }];
		case 'totalRunout': return [
			{ d: 'M 0.8 8.5 H 6.6 M 1 8.5 L 5 2.4 M 4.4 8.5 L 8.4 2.4' },
			{ d: 'M 5.3 2 L 2.9 2.9 L 4.6 4.1 Z M 8.7 2 L 6.3 2.9 L 8 4.1 Z', fill: true },
		];
	}
}

function circle(cx: number, cy: number, r: number): string {
	return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
}

//#endregion

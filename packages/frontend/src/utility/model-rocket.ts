/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケット（/mech-rocket。Mech-Misskey で追加）の、機体の形・重さ・圧力中心・抗力係数。打ち上げの運動は model-rocket-flight.ts。
//
// 単位: 利用者が決める値（RocketDesign）は mm・g・°。計算の結果（RocketBuild）は m・kg。位置はどれも先端からの距離で、後ろが正。
//
// 圧力中心（Barrowman の方法。迎角が小さく、音速より十分遅い流れ）
// - 先端の CNα は形によらず 2 [/rad]、位置は L − V/A（L は長さ、V は体積、A は底の面積）。円すいで 2/3 L、オジャイブで約 0.466 L、回転放物面で 1/2 L
// - 太さの変わらない胴は 0
// - フィン N 枚: CNα = K · 4N (s/d)² / (1 + √(1 + (2 Lf / (Cr + Ct))²))、K = 1 + R / (s + R)
//   s は半翼幅（胴の表面から端まで）、d と R は胴の直径と半径、Lf は付け根と端の中央を結ぶ線の長さ、Cr と Ct は付け根と端の弦の長さ
// - フィンの位置: 付け根の前縁から Xr/3 · (Cr + 2Ct)/(Cr + Ct) + 1/6 · (Cr + Ct − Cr Ct/(Cr + Ct))、Xr は端の前縁の後退の長さ
// 出典: S. Niskanen, "OpenRocket technical documentation", for OpenRocket version 13.05, 2013, 3.2 節（式 3.28、3.40 と、干渉の係数・フィンの位置の式）。
// 元の方法: J. S. Barrowman, "The Practical Calculation of the Aerodynamic Characteristics of Slender Finned Vehicles", 修士論文, 1967
// （NASA/TM-2001-209983、https://ntrs.nasa.gov/citations/20010047838 ）。こちらは章立てを見ただけで、式の字が読み取れず、原典とは突き合わせていない。
// 公表されている計算例との比較は test/unit/mech-model-rocket.test.ts
//
// 抗力係数（胴の断面積が基準）: 表面の摩擦・胴の底・フィンの後縁・先端とのつなぎ目・ランチラグの和。式は同じ文書の 3.4 節

const DEG = Math.PI / 180;
/** mm → m、g → kg */
const MILLI = 1e-3;

//#region 設計の値

export const NOSE_SHAPES = ['ogive', 'cone', 'parabola'] as const;
export type NoseShape = typeof NOSE_SHAPES[number];
export const FIN_COUNTS = [3, 4] as const;
export type FinCount = typeof FIN_COUNTS[number];
export const ENGINE_CLASSES = ['A', 'B', 'C'] as const;
export type EngineClass = typeof ENGINE_CLASSES[number];

/** 数が 1 つの値 */
export type RocketParams = {
	/** 胴の外径 [mm] */
	diameter: number;
	/** 胴の長さ（先端を除く）[mm] */
	bodyLength: number;
	/** 先端の長さ [mm] */
	noseLength: number;
	/** フィンの付け根と端の弦の長さ [mm] */
	finRoot: number;
	finTip: number;
	/** フィンの半翼幅（胴の表面から端まで）[mm] */
	finSpan: number;
	/** フィンの端の前縁が、付け根の前縁より後ろにある長さ [mm] */
	finSweep: number;
	/** 先端に入れるおもり [g] */
	ballast: number;
	/** 燃え尽きてから、パラシュートを出すまでの延時 [s] */
	delay: number;
	/** ランチャーの傾き [°]（真上が 0） */
	tilt: number;
};
export type RocketParamKey = keyof RocketParams;

export type RocketDesign = RocketParams & {
	nose: NoseShape;
	finCount: FinCount;
	engine: EngineClass;
	/** 利用者が決めた抗力係数。null なら形から見積もる */
	cd: number | null;
};

export type ParamRange = { min: number; max: number; step: number };

export const ROCKET_PARAMS: Record<RocketParamKey, ParamRange> = {
	// 直径 18 mm のエンジンと、それを支える輪が入る太さから
	diameter: { min: 20, max: 50, step: 0.2 },
	bodyLength: { min: 150, max: 600, step: 5 },
	noseLength: { min: 20, max: 150, step: 1 },
	finRoot: { min: 20, max: 120, step: 1 },
	finTip: { min: 0, max: 120, step: 1 },
	finSpan: { min: 10, max: 100, step: 1 },
	finSweep: { min: 0, max: 100, step: 1 },
	ballast: { min: 0, max: 200, step: 1 },
	delay: { min: 1, max: 10, step: 1 },
	// 日本モデルロケット協会の自主消費基準に、ランチロッドは「垂直より30度以上広角にならないように」とあるので、30° は入れない（https://jar.or.jp/license/consumptionstd/ 、2027-01-02 に確認）
	tilt: { min: 0, max: 29, step: 1 },
};
export const ROCKET_PARAM_KEYS = Object.keys(ROCKET_PARAMS) as RocketParamKey[];

/** 利用者が決める抗力係数の範囲 */
export const CD_RANGE: ParamRange = { min: 0.2, max: 1.5, step: 0.01 };

export const DEFAULT_ROCKET: RocketDesign = {
	nose: 'ogive',
	diameter: 24.8,
	bodyLength: 300,
	noseLength: 70,
	finCount: 3,
	finRoot: 50,
	finTip: 30,
	finSpan: 40,
	finSweep: 25,
	ballast: 0,
	engine: 'B',
	delay: 5,
	tilt: 3,
	cd: null,
};

/** 単位をつけた文字 */
export function formatRocketParam(k: RocketParamKey, v: number): string {
	switch (k) {
		case 'diameter': return `${v.toFixed(1)} mm`;
		case 'ballast': return `${v.toFixed(0)} g`;
		case 'delay': return `${v.toFixed(0)} s`;
		case 'tilt': return `${v.toFixed(0)}°`;
		default: return `${v.toFixed(0)} mm`;
	}
}

/** 範囲に収め、刻みの倍数にそろえる（リンクで往復しても同じ値になるように） */
export function snapValue(v: number, r: ParamRange): number {
	if (!Number.isFinite(v)) return r.min;
	const n = Math.round((Math.min(r.max, Math.max(r.min, v)) - r.min) / r.step);
	return Number((r.min + n * r.step).toFixed(4));
}

export function snapRocket(d: RocketDesign): RocketDesign {
	const params = Object.fromEntries(ROCKET_PARAM_KEYS.map(k => [k, snapValue(d[k], ROCKET_PARAMS[k])])) as RocketParams;
	return { ...params, nose: d.nose, finCount: d.finCount, engine: d.engine, cd: d.cd == null ? null : snapValue(d.cd, CD_RANGE) };
}

export function sameRocket(a: RocketDesign, b: RocketDesign): boolean {
	return a.nose === b.nose && a.finCount === b.finCount && a.engine === b.engine && a.cd === b.cd && ROCKET_PARAM_KEYS.every(k => a[k] === b[k]);
}

//#endregion

//#region エンジン

/** 推力の曲線の折れ点 [s, N]。間は直線 */
export type ThrustKnot = readonly [number, number];

export type RocketEngine = {
	/** 力積 [N·s]、燃焼時間 [s]、平均推力 [N]、最大推力 [N] */
	impulse: number;
	burnTime: number;
	meanThrust: number;
	peakThrust: number;
	/** 推進薬の質量と、燃え尽きたあとの質量 [kg] */
	propellant: number;
	dryMass: number;
	curve: readonly ThrustKnot[];
};

// 力積は、型ごとの範囲の上限: A 2.5・B 5・C 10 N·s（National Association of Rocketry の区分の表、https://www.nar.org/?p=511 ）。
// 同じページに、実際のエンジンの力積は上限より小さいことがあると書いてある。
// 推力の形・推進薬の質量・殻の質量・寸法は、このゲームのための仮の値で、文献や製品の値とは突き合わせていない:
// - 推力は、点火の直後の山（12 N）のあと 4.5 N で平ら。どの型も同じ太さの推進薬で長さだけが違うとみて、燃焼時間だけを変える
// - 推進薬の質量は、黒色火薬の比推力を 80 s とみて 力積 ÷（80 s × 9.80665 m/s²）。C で約 12.7 g になり、
//   自主消費基準の C の火薬量の表（20 g 以下。延時薬と放出薬も含む）と、模型ロケットの基準の 20 g に収まる
export const ENGINE_ASSUMPTION = {
	impulse: { A: 2.5, B: 5, C: 10 } satisfies Record<EngineClass, number>,
	peak: 12,
	peakAt: 0.2,
	plateau: 4.5,
	plateauFrom: 0.3,
	/** 終わりに 0 まで下がる時間 [s] */
	tail: 0.05,
	isp: 80,
	/** 殻・ノズル・延時薬・放出薬 [kg] */
	dryMass: 0.0125,
	/** 長さと直径 [m] */
	length: 0.07,
	diameter: 0.018,
} as const;

function makeEngine(impulse: number): RocketEngine {
	const a = ENGINE_ASSUMPTION;
	// 山の三角形・山から平らまでの台形・終わりの三角形を引いた残りを、平らな部分でまかなう
	const fixed = a.peak * a.peakAt / 2 + (a.peak + a.plateau) / 2 * (a.plateauFrom - a.peakAt) + a.plateau * a.tail / 2;
	const flatEnd = a.plateauFrom + (impulse - fixed) / a.plateau;
	const burnTime = flatEnd + a.tail;
	return {
		impulse, burnTime, meanThrust: impulse / burnTime, peakThrust: a.peak,
		propellant: impulse / (a.isp * 9.80665),
		dryMass: a.dryMass,
		curve: [[0, 0], [a.peakAt, a.peak], [a.plateauFrom, a.plateau], [flatEnd, a.plateau], [burnTime, 0]],
	};
}

export const ENGINES: Record<EngineClass, RocketEngine> = {
	A: makeEngine(ENGINE_ASSUMPTION.impulse.A),
	B: makeEngine(ENGINE_ASSUMPTION.impulse.B),
	C: makeEngine(ENGINE_ASSUMPTION.impulse.C),
};

//#endregion

//#region 重さ

/** 材料と部品。どれもこのゲームのための目安の値 */
export const ROCKET_MATERIAL = {
	/** 胴の紙の筒の、面積あたりの質量 [kg/m²] と肉厚 [m] */
	tubeArea: 0.3,
	tubeWall: 0.00033,
	/** 先端のバルサと、胴に差し込む部分の長さ（胴の直径に対する比） */
	noseDensity: 160,
	shoulder: 0.8,
	/** フィンのバルサの板の厚さ [m] と、塗装・接着剤を含めた密度 [kg/m³] */
	finThickness: 0.002,
	finDensity: 200,
	/** エンジンを支える筒・輪・留め金とランチラグ [kg]。重心はエンジンの中央とみなす */
	mount: 0.006,
	/** パラシュート・ひも・保護紙 [kg] と、重心の位置（胴の前の端から、胴の長さに対する比） */
	recovery: 0.01,
	recoveryAt: 0.3,
	/** パラシュートの直径 [m] と、広げた面積を基準にした抗力係数 */
	chuteDiameter: 0.3,
	chuteCd: 0.8,
	/** ランチラグの外径と長さ [m] */
	lugDiameter: 0.004,
	lugLength: 0.05,
	/** おもりの位置（先端の長さに対する比） */
	ballastAt: 0.7,
	/** 表面の粗さ [m]（ふつうの吹き付け塗装の目安） */
	roughness: 60e-6,
} as const;

/** 質量 [kg] と重心の位置 [m] */
export type MassPart = { mass: number; x: number };
export type RocketPart = 'nose' | 'ballast' | 'body' | 'fins' | 'mount' | 'recovery' | 'engine' | 'propellant';

export function combine(parts: readonly MassPart[]): MassPart {
	const mass = parts.reduce((s, p) => s + p.mass, 0);
	return { mass, x: mass > 0 ? parts.reduce((s, p) => s + p.mass * p.x, 0) / mass : 0 };
}

//#endregion

//#region 圧力中心

/** 先端の輪郭。先から x（長さに対する比）の所の半径（底の半径に対する比）。slender は 長さ ÷ 底の半径 */
export function noseRadius(shape: NoseShape, x: number, slender: number): number {
	const u = Math.min(1, Math.max(0, x));
	switch (shape) {
		case 'cone': return u;
		case 'parabola': return Math.sqrt(u);
		case 'ogive': {
			// 胴となめらかにつながる円弧（タンジェントオジャイブ）。底の半径を 1 とした円弧の半径 ρ = (1 + 細さ²) / 2
			const rho = (1 + slender * slender) / 2;
			return Math.max(0, Math.sqrt(rho * rho - (slender * (1 - u)) ** 2) + 1 - rho);
		}
	}
}

/** 先端の体積（底の面積 × 長さに対する比）と、体積の中心の位置（長さに対する比） */
export function noseVolume(shape: NoseShape, slender: number): { volume: number; centroid: number } {
	if (shape === 'cone') return { volume: 1 / 3, centroid: 3 / 4 };
	if (shape === 'parabola') return { volume: 1 / 2, centroid: 2 / 3 };
	// シンプソンの公式
	const n = 200;
	let volume = 0;
	let moment = 0;
	for (let i = 0; i <= n; i++) {
		const w = (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2) / (3 * n);
		const area = noseRadius(shape, i / n, slender) ** 2;
		volume += w * area;
		moment += w * area * i / n;
	}
	return { volume, centroid: moment / volume };
}

export const NOSE_CN = 2;

/** 先端の圧力中心（先端の長さに対する比） */
export function noseCp(shape: NoseShape, slender: number): number {
	return 1 - noseVolume(shape, slender).volume;
}

/** フィンの形。長さの単位はそろっていればよい */
export type FinShape = { count: number; root: number; tip: number; span: number; sweep: number };

/** フィンの CNα [/rad]（胴の断面積が基準。胴の干渉を含む）。mach は圧縮性の補正で、ゲームでは 0 のまま使う */
export function finNormalForce(f: FinShape, radius: number, mach = 0): number {
	if (!(f.span > 0) || !(f.root + f.tip > 0) || !(f.count > 0)) return 0;
	const mid = Math.hypot(f.span, f.sweep + f.tip / 2 - f.root / 2);
	const beta2 = 1 - mach * mach;
	const k = 1 + radius / (f.span + radius);
	return k * 4 * f.count * (f.span / (2 * radius)) ** 2 / (1 + Math.sqrt(1 + beta2 * (2 * mid / (f.root + f.tip)) ** 2));
}

/** フィンの圧力中心（付け根の前縁からの距離） */
export function finCp(f: FinShape): number {
	const sum = f.root + f.tip;
	if (!(sum > 0)) return 0;
	return f.sweep / 3 * (f.root + 2 * f.tip) / sum + (sum - f.root * f.tip / sum) / 6;
}

/** フィン 1 枚の面積の中心（付け根の前縁からの距離。台形） */
export function finCentroid(f: FinShape): number {
	const sum = f.root + f.tip;
	if (!(sum > 0)) return 0;
	return (f.sweep * (f.root + 2 * f.tip) + f.root ** 2 + f.root * f.tip + f.tip ** 2) / (3 * sum);
}

//#endregion

//#region 抗力係数

export type DragParts = { friction: number; base: number; fins: number; nose: number; lug: number };

/** 見積もりに使う速さ [m/s] と動粘度 [m²/s]（15 ℃、海面の標準大気の値） */
export const DRAG_REFERENCE = { speed: 60, viscosity: 1.46e-5 } as const;

/**
 * 摩擦係数。表面の粗さで決まる範囲では速さによらない。
 * 乱流のなめらかな面: 1 / (1.50 ln Re − 5.6)²、Re が 51 (k/L)^−1.039 を超えたら 0.032 (k/L)^0.2、Re が 10⁴ より小さければ 0.0148
 */
export function frictionCoefficient(reynolds: number, roughness: number): number {
	if (reynolds < 1e4) return 0.0148;
	if (reynolds > 51 * roughness ** -1.039) return 0.032 * roughness ** 0.2;
	return (1.5 * Math.log(reynolds) - 5.6) ** -2;
}

/** 胴の断面積を基準にした、迎角 0 の抗力係数（m の値を渡す）。音速より十分遅いとし、圧縮性の項は入れない */
export function estimateDrag(r: { shape: NoseShape; diameter: number; bodyLength: number; noseLength: number; fin: FinShape }): DragParts {
	const m = ROCKET_MATERIAL;
	const { diameter: d, fin } = r;
	const length = r.noseLength + r.bodyLength;
	const ref = Math.PI * d * d / 4;
	const cf = frictionCoefficient(DRAG_REFERENCE.speed * length / DRAG_REFERENCE.viscosity, m.roughness / length);
	// 先端のぬれ面積（輪切りの和）
	const slender = r.noseLength / (d / 2);
	const n = 50;
	let noseWet = 0;
	for (let i = 0; i < n; i++) {
		const a = noseRadius(r.shape, i / n, slender) * d / 2;
		const b = noseRadius(r.shape, (i + 1) / n, slender) * d / 2;
		noseWet += Math.PI * (a + b) * Math.hypot(r.noseLength / n, b - a);
	}
	const finArea = fin.count * fin.span * (fin.root + fin.tip) / 2;
	const chord = Math.max(m.finThickness, (fin.root + fin.tip) / 2);
	const wetBody = (1 + d / (2 * length)) * (noseWet + Math.PI * d * r.bodyLength);
	const wetFins = (1 + 2 * m.finThickness / chord) * 2 * finArea;
	// 底の抵抗。後縁を丸めたフィンは、その半分
	const base = 0.12;
	// 先端と胴のつなぎ目の角度 φ: 0.8 sin²φ
	const phi = r.shape === 'cone' ? Math.atan(1 / slender) : r.shape === 'parabola' ? Math.atan(1 / (2 * slender)) : 0;
	// ランチラグは、正面から見た輪（抗力係数 0.85 は仮の値）。長さが直径より長いので、抜ける流れは無いとみる
	const lugCd = Math.max(1.3 - 0.3 * m.lugLength / m.lugDiameter, 1) * 0.85;
	return {
		friction: cf * (wetBody + wetFins) / ref,
		base,
		fins: base / 2 * fin.count * fin.span * m.finThickness / ref,
		nose: 0.8 * Math.sin(phi) ** 2,
		lug: lugCd * Math.PI * m.lugDiameter ** 2 / 4 / ref,
	};
}

//#endregion

//#region 組み立て

export type RocketProblem = 'invalid' | 'range';

export type RocketBuild = {
	/** 全長・半径 [m]、胴の断面積 [m²] */
	length: number;
	radius: number;
	refArea: number;
	parts: Record<RocketPart, MassPart>;
	/** 打ち上げる瞬間（推進薬あり）と、燃え尽きたあと */
	launch: MassPart;
	burnout: MassPart;
	/** 圧力中心の位置 [m] と、全体の CNα [/rad] */
	cp: number;
	cn: number;
	/** 静安定の余裕 [口径] = (圧力中心 − 重心) ÷ 胴の直径。打ち上げる瞬間と、燃え尽きたあと */
	margin: number;
	marginBurnout: number;
	/** 形から見積もった抗力係数の内訳と和。cd は計算に使う値（利用者が決めていればその値） */
	dragParts: DragParts;
	cdEstimate: number;
	cd: number;
	engine: RocketEngine;
	delay: number;
	/** ランチャーの傾き [rad] */
	tilt: number;
	/** 横倒しのときの抗力の面積 Cd·A [m²]（安定しない機体が回りながら落ちる絵に使う） */
	tumbleArea: number;
};

/** 機体を組み立てる。作れない形なら理由を返す */
export function buildRocket(d: RocketDesign): RocketBuild | RocketProblem {
	if (!NOSE_SHAPES.includes(d.nose) || !FIN_COUNTS.includes(d.finCount) || !ENGINE_CLASSES.includes(d.engine)) return 'invalid';
	const values: [number, ParamRange][] = ROCKET_PARAM_KEYS.map(k => [d[k], ROCKET_PARAMS[k]]);
	if (d.cd != null) values.push([d.cd, CD_RANGE]);
	if (values.some(([v]) => !Number.isFinite(v))) return 'invalid';
	if (values.some(([v, r]) => v < r.min - 1e-9 || v > r.max + 1e-9)) return 'range';

	const m = ROCKET_MATERIAL;
	const diameter = d.diameter * MILLI;
	const radius = diameter / 2;
	const noseLength = d.noseLength * MILLI;
	const bodyLength = d.bodyLength * MILLI;
	const length = noseLength + bodyLength;
	const fin: FinShape = { count: d.finCount, root: d.finRoot * MILLI, tip: d.finTip * MILLI, span: d.finSpan * MILLI, sweep: d.finSweep * MILLI };
	// フィンの付け根は、胴の後ろの端にそろえる
	const finFront = length - fin.root;
	const engine = ENGINES[d.engine];
	const slender = noseLength / radius;
	const refArea = Math.PI * radius * radius;

	const nose = noseVolume(d.nose, slender);
	const shoulderLength = m.shoulder * diameter;
	const engineX = length - ENGINE_ASSUMPTION.length / 2;
	const parts: Record<RocketPart, MassPart> = {
		nose: combine([
			{ mass: m.noseDensity * nose.volume * refArea * noseLength, x: nose.centroid * noseLength },
			{ mass: m.noseDensity * Math.PI * (radius - m.tubeWall) ** 2 * shoulderLength, x: noseLength + shoulderLength / 2 },
		]),
		ballast: { mass: d.ballast * MILLI, x: m.ballastAt * noseLength },
		body: { mass: m.tubeArea * Math.PI * diameter * bodyLength, x: noseLength + bodyLength / 2 },
		fins: { mass: m.finDensity * m.finThickness * fin.count * fin.span * (fin.root + fin.tip) / 2, x: finFront + finCentroid(fin) },
		mount: { mass: m.mount, x: engineX },
		recovery: { mass: m.recovery, x: noseLength + m.recoveryAt * bodyLength },
		engine: { mass: engine.dryMass, x: engineX },
		// 推進薬もエンジンの中央にあるとみなす
		propellant: { mass: engine.propellant, x: engineX },
	};
	const { propellant, ...rest } = parts;
	const burnout = combine(Object.values(rest));
	const launch = combine([burnout, propellant]);

	const cnFins = finNormalForce(fin, radius);
	const cn = NOSE_CN + cnFins;
	const cp = (NOSE_CN * (1 - nose.volume) * noseLength + cnFins * (finFront + finCp(fin))) / cn;

	// 横倒しで風を受けるフィンの枚数（重なりを入れた実効の値。上の文書の 3.5 節の表）
	const finsAcross = fin.count === 3 ? 1.5 : 1.41;

	const dragParts = estimateDrag({ shape: d.nose, diameter, bodyLength, noseLength, fin });
	const cdEstimate = Object.values(dragParts).reduce((s, v) => s + v, 0);
	return {
		length, radius, refArea, parts, launch, burnout, cp, cn,
		margin: (cp - launch.x) / diameter,
		marginBurnout: (cp - burnout.x) / diameter,
		dragParts, cdEstimate, cd: d.cd ?? cdEstimate,
		engine, delay: d.delay, tilt: d.tilt * DEG,
		// 回りながら落ちる下段の抗力の実測に合わせた係数（フィン 1.42、胴 0.56。上の文書の 3.5 節、式の中の係数だけを使う）
		tumbleArea: 0.56 * diameter * length + 1.42 * fin.span * (fin.root + fin.tip) / 2 * finsAcross,
	};
}

/** 安定の目安。1〜2 口径は、よく使われる目安（上の文書の 2.4 節に、広く使われている指針として載っている） */
export const STABLE_RANGE = { min: 1, max: 2 } as const;
export type RocketStability = 'unstable' | 'low' | 'good' | 'high';

export function rocketStability(margin: number): RocketStability {
	// 画面の 2 桁の表示と食い違わないように丸めてから比べる
	const v = Math.round(margin * 100) / 100;
	return v <= 0 ? 'unstable' : v < STABLE_RANGE.min ? 'low' : v <= STABLE_RANGE.max ? 'good' : 'high';
}

//#endregion

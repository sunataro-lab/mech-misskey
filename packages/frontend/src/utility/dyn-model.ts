/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（/mech-dynamics。Mech-Misskey で追加）の部品の形と上限。解き方は dyn-solver.ts、ファイルの読み書きは dyn-file.ts。
// 単位は m・kg・s・N・rad。x は右、y は上が正。角度は反時計回りが正で、cos と sin の組 (c, s) で持つ
// （端末ごとに三角関数の最後の 1 桁が違っても、同じファイルから同じ結果になるように）。

export type Vec = [number, number];

/** 形。多角形は凸で反時計回り、重心が原点。長方形は多角形として解くが、画面で寸法を直せるように分けて持つ */
export type DynShape =
	| { kind: 'circle'; r: number }
	| { kind: 'box'; w: number; h: number }
	| { kind: 'poly'; pts: Vec[] };

export type DynBody = {
	id: string;
	shape: DynShape;
	/** 重心の位置と、向きの cos・sin */
	x: number;
	y: number;
	c: number;
	s: number;
	/** 初めの速さと角速度 */
	vx: number;
	vy: number;
	w: number;
	/** 質量 [kg]。固定の物体（地面・壁）でも値は持つが、計算には使わない */
	m: number;
	fixed: boolean;
	/** 摩擦係数と、はね返り係数。2 つの物体が当たるときの組み合わせ方は dyn-solver.ts */
	mu: number;
	e: number;
	/** 色の番号（0〜7。色そのものは画面が決める） */
	color: number;
};

/** 取り付ける点。body が null なら地面に固定した点（座標は画面の座標）、そうでなければ物体の中の座標（重心が原点、向きを含まない） */
export type DynAnchor = { body: string | null; x: number; y: number };

/** ばねとダンパ。k [N/m]、c [N·s/m]、自然長 L0 [m]。どちらかが 0 でもよい */
export type DynSpring = { id: string; a: DynAnchor; b: DynAnchor; k: number; c: number; L0: number };

/** 長さの変わらない、重さの無い棒 */
export type DynRod = { id: string; a: DynAnchor; b: DynAnchor; L: number };

/** ピン（回り自由）。a と b の点を重ねる。motor があれば、b を a に対して w [rad/s] で回す（出せるトルクは T [N·m] まで） */
export type DynPin = { id: string; a: DynAnchor; b: DynAnchor; motor: { w: number; T: number } | null };

/** 物体に固定した点にかかり続ける力 [N]。follow なら力の向きが物体と一緒に回る */
export type DynForce = { id: string; body: string; x: number; y: number; fx: number; fy: number; follow: boolean };

export type DynDoc = {
	type: 'mech-dynamics';
	version: 1;
	title: string;
	/** 重力加速度 [m/s²] */
	g: Vec;
	bodies: DynBody[];
	springs: DynSpring[];
	rods: DynRod[];
	pins: DynPin[];
	forces: DynForce[];
};

export const DYN_LIMITS = {
	bodies: 40,
	springs: 60,
	/** 棒とピンの合計 */
	joints: 40,
	motors: 8,
	forces: 20,
	/** 多角形の頂点 */
	vertices: 8,
	title: 100,
	/** 置ける範囲 [m] */
	coord: 100,
	/** 円の半径・長方形の辺・頂点の座標 [m] */
	size: [0.01, 50] as const,
	mass: [0.001, 100000] as const,
	/** 初めの速さ [m/s]・角速度 [rad/s] */
	speed: 100,
	spin: 200,
	k: 1e7,
	c: 1e6,
	length: [0, 200] as const,
	motorSpeed: 200,
	torque: 1e6,
	force: 1e6,
	gravity: 100,
	mu: 2,
} as const;

/** 画面 1 コマ [s] と、その分け方。1 コマに満たない時間は進めない（描く回数で結果が変わらないように） */
export const DYN_FRAME = 1 / 60;
export const DYN_SUBSTEPS = 16;

/** 添付のファイルの名前の末尾・大きさの上限・工房に渡すときの sessionStorage の鍵は utility/preview-kind.ts と dyn-file.ts */

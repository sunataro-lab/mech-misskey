/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3D の図（MkMech3dView）の形と、斜めから見た正射影の計算（Mech-Misskey で追加。mech.12）。Z が上

export type Vec3 = [number, number, number];

export type View3dLine = {
	pts: Vec3[];
	/** 線の見た目（MkMech3dView の style のクラス名） */
	cls: 'muted' | 'c0' | 'c1' | 'c2' | 'c3' | 'tension' | 'compression';
	/** 線の太さ [px]。省略時はクラスの太さ */
	width?: number;
};

export type View3dPoint = { p: Vec3; kind: 'fix' | 'pin' | 'node' };

/** 荷重の矢印: p に向かって d の向きで刺さる */
export type View3dArrow = { p: Vec3; d: Vec3 };

/**
 * 向きだけの回転。yaw は Z まわり、pitch は見下ろす角 [°]。
 * 戻り値は画面の右・上・奥（奥が正）
 */
export function rotateView(v: Vec3, yawDeg: number, pitchDeg: number): Vec3 {
	const ps = yawDeg * Math.PI / 180;
	const ph = pitchDeg * Math.PI / 180;
	const x = Math.cos(ps) * v[0] - Math.sin(ps) * v[1];
	const y1 = Math.sin(ps) * v[0] + Math.cos(ps) * v[1];
	return [x, v[2] * Math.cos(ph) + y1 * Math.sin(ph), y1 * Math.cos(ph) - v[2] * Math.sin(ph)];
}

/** 点の集まりを囲む球（箱の真ん中と、そこからいちばん遠い点までの距離）。空なら原点と 1 */
export function boundingSphere(pts: Vec3[]): { c: Vec3; r: number } {
	if (pts.length === 0) return { c: [0, 0, 0], r: 1 };
	const lo: Vec3 = [Infinity, Infinity, Infinity];
	const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (const p of pts) {
		for (let k = 0; k < 3; k++) {
			lo[k] = Math.min(lo[k], p[k]);
			hi[k] = Math.max(hi[k], p[k]);
		}
	}
	const c: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
	let r = 0;
	for (const p of pts) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
	return { c, r: r > 0 ? r : 1 };
}

/** 上下に回せる角の上限 [°]（真上・真下の手前） */
export const VIEW3D_PITCH_MAX = 89;

/** yaw を -180〜180 に回し、pitch を ±VIEW3D_PITCH_MAX に収める */
export function clampAngles(yawDeg: number, pitchDeg: number): [number, number] {
	return [((yawDeg + 180) % 360 + 360) % 360 - 180, Math.max(-VIEW3D_PITCH_MAX, Math.min(VIEW3D_PITCH_MAX, pitchDeg))];
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 歯車の砂場（Mech-Misskey で追加）の描く側の手伝い: 内歯車・ベルト・ラックの形と、かみ合う歯の向きのそろえ方

import type { GearPart, Link, RackPart, RingPart, SandboxDoc } from '@/utility/gear-sandbox.js';
import { pitchRadius } from '@/utility/gear-sandbox.js';

type Pt = [number, number];

const f = (v: number) => v.toFixed(3);

/** 内歯車の輪の path（外の縁の円と、内側の歯。fill-rule は evenodd で描く）。歯の中心線が rotation にくる */
export function ringOutlinePath(z: number, m: number, rotation: number): string {
	const r = m * z / 2;
	const tip = r - m;
	const root = r + 1.25 * m;
	const outer = r + 3 * m;
	const pitch = 2 * Math.PI / z;
	// 内歯車の歯は、歯元（外側）が太い
	const halfTip = pitch * 0.18;
	const halfRoot = pitch * 0.32;
	const pt = (rr: number, th: number) => `${f(rr * Math.cos(th))} ${f(rr * Math.sin(th))}`;
	const parts: string[] = [`M ${f(outer)} 0 A ${f(outer)} ${f(outer)} 0 1 1 ${f(-outer)} 0 A ${f(outer)} ${f(outer)} 0 1 1 ${f(outer)} 0 Z`];
	for (let k = 0; k < z; k++) {
		const c = rotation + k * pitch;
		parts.push(`${k === 0 ? 'M' : 'L'} ${pt(root, c - halfRoot)}`);
		parts.push(`L ${pt(tip, c - halfTip)}`);
		parts.push(`A ${f(tip)} ${f(tip)} 0 0 1 ${pt(tip, c + halfTip)}`);
		parts.push(`L ${pt(root, c + halfRoot)}`);
		parts.push(`A ${f(root)} ${f(root)} 0 0 1 ${pt(root, c + pitch - halfRoot)}`);
	}
	parts.push('Z');
	return parts.join(' ');
}

/** ベルトの 2 本の直線（open は外側の接線、crossed は十字に交わる接線） */
export function beltLines(c1: Pt, r1: number, c2: Pt, r2: number, crossed: boolean): [Pt, Pt][] {
	const dx = c2[0] - c1[0];
	const dy = c2[1] - c1[1];
	const d = Math.hypot(dx, dy);
	if (d < 1e-9) return [];
	const cos = crossed ? (r1 + r2) / d : (r1 - r2) / d;
	if (Math.abs(cos) >= 1) return [];
	const g = Math.acos(cos);
	const base = Math.atan2(dy, dx);
	const lines: [Pt, Pt][] = [];
	for (const s of [1, -1]) {
		const nx = Math.cos(base + s * g);
		const ny = Math.sin(base + s * g);
		const k = crossed ? -1 : 1;
		lines.push([[c1[0] + r1 * nx, c1[1] + r1 * ny], [c2[0] + k * r2 * nx, c2[1] + k * r2 * ny]]);
	}
	return lines;
}

/**
 * ラックの path。ピッチ線の上の位置 offset [mm] に歯の中心がある（歯は進む向きの左側に出る）。
 * 圧力角 20° の台形の歯。長さの外にかかる歯は描かない。
 */
export function rackPath(rack: RackPart, offset: number): string {
	const { m, length } = rack;
	const ux = Math.cos(rack.angle);
	const uy = Math.sin(rack.angle);
	const nx = -uy;
	const ny = ux;
	const pt = (a: number, b: number) => `${f(rack.x + a * ux + b * nx)} ${f(rack.y + a * uy + b * ny)}`;
	const p = Math.PI * m;
	const tan = Math.tan(20 * Math.PI / 180);
	// 歯厚はピッチ線で p/2。歯先（+m）と歯元（−1.25m）での半分の幅
	const halfTip = p / 4 - m * tan;
	const halfRoot = p / 4 + 1.25 * m * tan;
	const back = -1.25 * m - 2.5 * m;
	const parts: string[] = [`M ${pt(0, back)} L ${pt(0, -1.25 * m)}`];
	const first = Math.ceil((halfRoot - offset) / p);
	for (let k = first; offset + k * p + halfRoot <= length; k++) {
		const c = offset + k * p;
		parts.push(`L ${pt(c - halfRoot, -1.25 * m)} L ${pt(c - halfTip, m)} L ${pt(c + halfTip, m)} L ${pt(c + halfRoot, -1.25 * m)}`);
	}
	parts.push(`L ${pt(length, -1.25 * m)} L ${pt(length, back)} Z`);
	return parts.join(' ');
}

/** 0 以上 1 未満に */
function frac(v: number): number {
	return v - Math.floor(v);
}

/**
 * かみ合う歯の向きをそろえる（歯の中心が来る角度 [rad] を歯車ごとに。ラックは歯の位置 [mm]）。
 * かみ合いの点で、片方の歯にもう片方の歯溝が来るようにする。回すと外歯どうしは歯の割合の和、内歯は差が変わらないので、
 * 回り始める前（角度 0）にそろえれば、回してもそろったまま。輪になって固着しているところは、最初にたどった向きで決める。
 * pos は軸の位置（遊星は角度 0 での位置）。
 */
export function meshPhases(doc: SandboxDoc, links: Link[]): { gears: Record<string, number>; racks: Record<string, number> } {
	const parts = new Map(doc.parts.map(p => [p.id, p]));
	const shafts = new Map(doc.shafts.map(s => [s.id, s]));
	const phases: Record<string, number> = {};
	const rackPhases: Record<string, number> = {};
	const adj = new Map<string, Link[]>();
	for (const l of links) {
		if (l.kind === 'mesh') {
			adj.set(l.a, [...(adj.get(l.a) ?? []), l]);
			adj.set(l.b, [...(adj.get(l.b) ?? []), l]);
		} else if (l.kind === 'rack') {
			adj.set(l.gear, [...(adj.get(l.gear) ?? []), l]);
		}
	}
	const center = (p: GearPart | RingPart): Pt => {
		const s = shafts.get(p.shaft);
		return s == null ? [0, 0] : [s.x, s.y];
	};
	for (const start of doc.parts) {
		if ((start.kind !== 'gear' && start.kind !== 'ring') || start.id in phases) continue;
		phases[start.id] = 0;
		const queue = [start.id];
		for (let head = 0; head < queue.length; head++) {
			const id = queue[head];
			const a = parts.get(id) as GearPart | RingPart;
			const pa = phases[id];
			const za = a.z;
			for (const l of adj.get(id) ?? []) {
				if (l.kind === 'rack') {
					const rack = parts.get(l.rack) as RackPart;
					if (l.rack in rackPhases) continue;
					// ピニオンの中心から見て、ラックの側（法線の逆向き）がかみ合いの点
					const nAngle = Math.atan2(Math.cos(rack.angle), -Math.sin(rack.angle)) + Math.PI;
					const fa = frac((nAngle - pa) / (2 * Math.PI / za));
					const [cx, cy] = center(a);
					const along = (cx - rack.x) * Math.cos(rack.angle) + (cy - rack.y) * Math.sin(rack.angle);
					// 歯の割合 fa のとき、ラックは歯溝が fa だけずれた所に来る
					rackPhases[l.rack] = along + (0.5 - fa) * Math.PI * rack.m;
					continue;
				}
				if (l.kind !== 'mesh') continue;
				const otherId = l.a === id ? l.b : l.a;
				if (otherId in phases) continue;
				const b = parts.get(otherId) as GearPart | RingPart;
				const [ax, ay] = center(a);
				const [bx, by] = center(b);
				const zb = b.z;
				if (!l.internal) {
					const beta = Math.atan2(by - ay, bx - ax);
					const fa = frac((beta - pa) / (2 * Math.PI / za));
					phases[otherId] = beta + Math.PI - (0.5 - fa) * (2 * Math.PI / zb);
				} else {
					// 内歯車の中の歯車: 輪の中心から歯車の中心の向きが、両方のかみ合いの点の向き
					const [ring, gear] = a.kind === 'ring' ? [a, b] : [b, a];
					const [rx, ry] = center(ring);
					const [gx, gy] = center(gear);
					const beta = Math.atan2(gy - ry, gx - rx);
					if (a.kind === 'ring') {
						const fr = frac((beta - pa) / (2 * Math.PI / za));
						phases[otherId] = beta - (fr - 0.5) * (2 * Math.PI / zb);
					} else {
						const fg = frac((beta - pa) / (2 * Math.PI / za));
						phases[otherId] = beta - (fg + 0.5) * (2 * Math.PI / zb);
					}
				}
				queue.push(otherId);
			}
		}
	}
	return { gears: phases, racks: rackPhases };
}

/** 部品のおおよその外の半径（選ぶとき・画面に収めるとき） */
export function outerRadius(p: GearPart | RingPart | { kind: 'pulley'; d: number }): number {
	if (p.kind === 'gear') return pitchRadius(p) + p.m;
	if (p.kind === 'ring') return pitchRadius(p) + 3 * p.m;
	return p.d / 2;
}

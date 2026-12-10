/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した歯車のパズルと、砂場の描く側（歯の向きのそろえ方）の試験

import { assert, describe, test } from 'vitest';
import { findLinks, snapShaftToMesh, snapToMesh, solveSandbox } from '@/utility/gear-sandbox.js';
import type { GearPart, RingPart, SandboxDoc, SandboxPart } from '@/utility/gear-sandbox.js';
import { GEAR_PUZZLES, puzzleSolved, remainingStock, usedParts } from '@/utility/gear-puzzles.js';
import { beltLines, meshPhases } from '@/utility/gear-sandbox-view.js';

const puzzle = (key: string) => GEAR_PUZZLES.find(p => p.key === key)!;
const gear = (id: string, shaft: string, z: number, layer = 0): SandboxPart => ({ id, kind: 'gear', shaft, layer, z, m: 2 });

function frac(v: number): number {
	return v - Math.floor(v);
}

describe('パズルの答えがある', () => {
	test('半分の速さ', () => {
		const p = puzzle('half');
		const d = p.start();
		d.parts.push(gear('a', 'motor', 20), gear('b', 'out', 40));
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
		assert.deepEqual(remainingStock(p, d).map(s => s.count), [2, 2, 0]);
		// 向きが違えば解けていない
		const wrong = p.start();
		wrong.parts.push(gear('a', 'motor', 30), gear('b', 'out', 30));
		assert.isFalse(puzzleSolved(p, solveSandbox(wrong)));
	});

	test('同じ向き（アイドラ）', () => {
		const p = puzzle('sameWay');
		const d = p.start();
		d.shafts.push({ id: 'i', x: 50, y: 0, mount: null, motor: null, brake: false, output: false });
		d.parts.push(gear('a', 'motor', 20), gear('i1', 'i', 30), gear('b', 'out', 20));
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
	});

	test('4 分の 1（段歯車）', () => {
		const p = puzzle('quarter');
		const d = p.start();
		d.shafts.push({ id: 'mid', x: 60, y: 0, mount: null, motor: null, brake: false, output: false });
		d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 20, 1), gear('e', 'out', 40, 1));
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
	});

	test('ベルト（十字掛け）', () => {
		const p = puzzle('belt');
		const d = p.start();
		d.parts.push({ id: 'a', kind: 'pulley', shaft: 'motor', layer: 0, d: 30 }, { id: 'b', kind: 'pulley', shaft: 'out', layer: 0, d: 90 });
		d.belts.push({ id: 'bt', a: 'a', b: 'b', crossed: false });
		assert.isFalse(puzzleSolved(p, solveSandbox(d)));
		d.belts[0].crossed = true;
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
	});

	test('遊星（内歯車を止める）', () => {
		const p = puzzle('planetary');
		const d = p.start();
		const sol0 = solveSandbox(d);
		assert.isFalse(puzzleSolved(p, sol0));
		assert.equal(sol0.links.length, 6);
		assert.deepEqual(sol0.collisions, []);
		d.shafts.find(s => s.id === 'ring')!.brake = true;
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
	});
});

describe('足した 5 問の答えがある', () => {
	const addShaft = (d: SandboxDoc, id: string, x: number, y: number) => d.shafts.push({ id, x, y, mount: null, motor: null, brake: false, output: false });

	test('全部で 10 問。部品を足す問題には目安がある', () => {
		assert.equal(GEAR_PUZZLES.length, 10);
		for (const p of GEAR_PUZZLES) assert.equal(p.par == null, p.stock.length === 0, p.key);
	});

	test('わな: 同じ層に置くと 3 枚の輪で固着し、層 1 に置けば解ける', () => {
		const p = puzzle('trap');
		const naive = p.start();
		naive.parts.push(gear('o', 'out', 20));
		assert.isTrue(solveSandbox(naive).jammed);
		const d = p.start();
		d.parts.push(gear('a1', 'a', 20, 1), gear('o', 'out', 20, 1));
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
		assert.equal(usedParts(p, d), p.par);
	});

	test('組み合わせ: 2 段目のアイドラは、2 枚と同時にかみ合う位置に吸い付く', () => {
		const p = puzzle('compound');
		const d = p.start();
		addShaft(d, 'mid', 60, 0);
		d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 30, 1), gear('e', 'out', 40, 1));
		// 方眼の点（90, 45）の近くで、mid の z30 と out の z40 の両方にかみ合う点
		const snap = snapToMesh(d, 90, 45, 24, 2, 1)!;
		assert.isNotNull(snap);
		addShaft(d, 'idle', snap.x, snap.y);
		d.parts.push(gear('i', 'idle', 24, 1));
		const sol = solveSandbox(d);
		assert.isTrue(puzzleSolved(p, sol), JSON.stringify(sol.shafts.out));
		// アイドラが無い（段歯車だけで直につなぐ）と、速さは合うが向きが逆
		const direct = p.start();
		const dist = Math.hypot(60, 100);
		const along = (60 * 60 - 70 * 70 + dist * dist) / (2 * dist);
		const h = Math.sqrt(60 * 60 - along * along);
		addShaft(direct, 'mid', (60 * along + 100 * h) / dist, (100 * along - 60 * h) / dist);
		direct.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 30, 1), gear('e', 'out', 40, 1));
		const directSol = solveSandbox(direct);
		assert.isTrue(Math.abs(directSol.shafts.out.rpm - 60) < 1e-6, JSON.stringify(directSol.shafts.out));
		assert.isFalse(puzzleSolved(p, directSol));
	});

	test('ラック: 速さはピニオンの軸の回転数で決まる', () => {
		const p = puzzle('rack');
		const d = p.start();
		d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 20, 1));
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
		const fast = p.start();
		fast.parts.push(gear('a', 'motor', 30), gear('b', 'mid', 30), gear('c', 'mid', 20, 1));
		const sol = solveSandbox(fast);
		assert.isFalse(puzzleSolved(p, sol));
		assert.isTrue(Math.abs(sol.racks.rk.speed + 40 * Math.PI) < 1e-6);
	});

	test('遊星で逆回し: キャリアを止める', () => {
		const p = puzzle('planetaryReverse');
		const d = p.start();
		d.shafts.find(s => s.id === 'arm')!.brake = true;
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
		const ring = p.start();
		ring.shafts.find(s => s.id === 'ring')!.brake = true;
		assert.isFalse(puzzleSolved(p, solveSandbox(ring)));
	});

	test('少ない部品で: 2 段の 4 枚で解ける', () => {
		const p = puzzle('economy');
		const d = p.start();
		// 中の軸は、モーターから 80（z20 + z60）、出力から 60（z20 + z40）の所
		const [ox, oy] = [100, 60];
		const dist = Math.hypot(ox, oy);
		const along = (80 * 80 - 60 * 60 + dist * dist) / (2 * dist);
		const h = Math.sqrt(80 * 80 - along * along);
		addShaft(d, 'mid', ox / dist * along + oy / dist * h, oy / dist * along - ox / dist * h);
		d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 60), gear('c', 'mid', 20, 1), gear('e', 'out', 40, 1));
		const sol = solveSandbox(d);
		assert.isTrue(puzzleSolved(p, sol), JSON.stringify(sol.shafts.out));
		assert.equal(usedParts(p, d), 4);
		// 1 段の比（出力の歯数 ÷ モーターの歯数）で 6 になる組は、使える部品に無い
		const zs = p.stock.flatMap(s => (s.kind === 'gear' ? [s.z] : []));
		assert.isFalse(zs.some(a => zs.some(b => b / a === 6)));
	});
});

describe('目安より多い部品でも解ける（★ が付くかは数しだい）', () => {
	type P = [number, number];
	const rad = (deg: number) => deg * Math.PI / 180;
	const on = (c: P, r: number, deg: number): P => [c[0] + r * Math.cos(rad(deg)), c[1] + r * Math.sin(rad(deg))];
	/** 2 つの円の交点 */
	function meet(a: P, ra: number, b: P, rb: number): P[] {
		const dx = b[0] - a[0];
		const dy = b[1] - a[1];
		const d = Math.hypot(dx, dy);
		if (d === 0 || d > ra + rb || d < Math.abs(ra - rb)) return [];
		const along = (ra * ra - rb * rb + d * d) / (2 * d);
		const h = Math.sqrt(Math.max(0, ra * ra - along * along));
		const mx = a[0] + dx / d * along;
		const my = a[1] + dy / d * along;
		return [[mx - dy / d * h, my + dx / d * h], [mx + dy / d * h, my - dx / d * h]];
	}
	const addShaft = (d: SandboxDoc, id: string, [x, y]: P) => d.shafts.push({ id, x, y, mount: null, motor: null, brake: false, output: false });
	const posOf = (d: SandboxDoc, id: string): P => {
		const s = d.shafts.find(t => t.id === id)!;
		return [s.x, s.y];
	};
	/** 角度を 5° おきに変えて、解けて・部品が目安より多く・使える数に収まる形を探す */
	function search(key: string, build: (d: SandboxDoc, a: number, b: number) => boolean, twoAngles = false): SandboxDoc | null {
		const p = puzzle(key);
		for (let a = 0; a < 360; a += 5) {
			for (let b = 0; b < (twoAngles ? 360 : 1); b += 5) {
				const d = p.start();
				if (!build(d, a, b)) continue;
				if (!puzzleSolved(p, solveSandbox(d))) continue;
				if (usedParts(p, d) <= p.par! || remainingStock(p, d).some(s => s.count < 0)) continue;
				return d;
			}
		}
		return null;
	}

	test('半分の速さ: アイドラ 2 枚を挟む', () => {
		const d = search('half', (d, a) => {
			const i1 = on([0, 0], 40, a);
			const i2 = meet(i1, 40, [60, 0], 60)[0] as P | undefined;
			if (i2 == null) return false;
			addShaft(d, 'i1', i1);
			addShaft(d, 'i2', i2);
			d.parts.push(gear('a', 'motor', 20), gear('b', 'i1', 20), gear('c', 'i2', 20), gear('e', 'out', 40));
			return true;
		});
		assert.isNotNull(d);
	});

	test('同じ向き: アイドラ 3 枚を挟む', () => {
		const d = search('sameWay', (d, a) => {
			const i1 = on([0, 0], 50, a);
			const i3 = on([100, 0], 50, 180 - a);
			const i2 = meet(i1, 60, i3, 60)[0] as P | undefined;
			if (i2 == null) return false;
			addShaft(d, 'i1', i1);
			addShaft(d, 'i2', i2);
			addShaft(d, 'i3', i3);
			d.parts.push(gear('a', 'motor', 20), gear('b', 'i1', 30), gear('c', 'i2', 30), gear('e', 'i3', 30), gear('f', 'out', 20));
			return true;
		});
		assert.isNotNull(d);
	});

	test('4 分の 1: 1 段目にアイドラ 2 枚', () => {
		const d = search('quarter', (d, a, b) => {
			const mid = on([60, 60], 60, a);
			const i1 = on([0, 0], 40, b);
			const i2 = meet(i1, 40, mid, 60)[0] as P | undefined;
			if (i2 == null) return false;
			addShaft(d, 'mid', mid);
			addShaft(d, 'i1', i1);
			addShaft(d, 'i2', i2);
			d.parts.push(gear('a', 'motor', 20), gear('b', 'i1', 20), gear('c', 'i2', 20), gear('e', 'mid', 40), gear('f', 'mid', 20, 1), gear('g', 'out', 40, 1));
			return true;
		}, true);
		assert.isNotNull(d);
	});

	test('ベルトで逆回し: 段のベルト車で 2 本掛け', () => {
		const p = puzzle('belt');
		const d = p.start();
		addShaft(d, 'mid', [150, 120]);
		d.parts.push(
			{ id: 'a', kind: 'pulley', shaft: 'motor', layer: 0, d: 30 },
			{ id: 'b', kind: 'pulley', shaft: 'mid', layer: 0, d: 60 },
			{ id: 'c', kind: 'pulley', shaft: 'mid', layer: 1, d: 60 },
			{ id: 'e', kind: 'pulley', shaft: 'out', layer: 1, d: 90 },
		);
		d.belts.push({ id: 'b1', a: 'a', b: 'b', crossed: false }, { id: 'b2', a: 'c', b: 'e', crossed: true });
		assert.isTrue(puzzleSolved(p, solveSandbox(d)));
		assert.isAbove(usedParts(p, d), p.par!);
		assert.isTrue(remainingStock(p, d).every(s => s.count >= 0));
	});

	test('わな: 層 2 でアイドラ 2 枚', () => {
		const d = search('trap', (d, a) => {
			const i1 = on(posOf(d, 'a'), 40, a);
			const i2 = meet(i1, 40, posOf(d, 'out'), 40)[0] as P | undefined;
			if (i2 == null) return false;
			addShaft(d, 'i1', i1);
			addShaft(d, 'i2', i2);
			d.parts.push(gear('a1', 'a', 20, 1), gear('b', 'i1', 20, 1), gear('c', 'i2', 20, 1), gear('o', 'out', 20, 1));
			return true;
		});
		assert.isNotNull(d);
	});

	test('組み合わせ: 2 段目にアイドラ 3 枚', () => {
		const d = search('compound', (d, a, b) => {
			addShaft(d, 'mid', [60, 0]);
			const j1 = on([60, 0], 54, a);
			const j3 = on([60, 100], 64, b);
			const j2 = meet(j1, 48, j3, 48)[0] as P | undefined;
			if (j2 == null) return false;
			addShaft(d, 'j1', j1);
			addShaft(d, 'j2', j2);
			addShaft(d, 'j3', j3);
			d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 30, 1), gear('e', 'j1', 24, 1), gear('f', 'j2', 24, 1), gear('g', 'j3', 24, 1), gear('h', 'out', 40, 1));
			return true;
		}, true);
		assert.isNotNull(d);
	});

	test('ラック: 段のアイドラで層を越える', () => {
		const d = search('rack', (d, a) => {
			const i1 = on([0, 0], 50, a);
			const i2 = meet(i1, 60, [0, -60], 70)[0] as P | undefined;
			if (i2 == null) return false;
			addShaft(d, 'i1', i1);
			addShaft(d, 'i2', i2);
			d.parts.push(gear('a', 'motor', 20), gear('b', 'i1', 30), gear('c', 'i1', 30, 2), gear('e', 'i2', 30, 2), gear('f', 'mid', 40, 2), gear('g', 'mid', 20, 1));
			return true;
		});
		assert.isNotNull(d);
	});
});

describe('2 つと同時にかみ合う位置への吸い付き', () => {
	test('同じ向きの問題: 2 枚の間のアイドラの位置', () => {
		const p = puzzle('sameWay');
		const d = p.start();
		d.parts.push(gear('a', 'motor', 20), gear('b', 'out', 20));
		const s = snapToMesh(d, 50, 6, 30, 2, 0)!;
		assert.isTrue(Math.abs(s.x - 50) < 1e-6 && Math.abs(s.y) < 1e-6, `${s.x}, ${s.y}`);
	});

	test('段歯車: 2 つの層が両方かみ合う点に吸い付く', () => {
		const p = puzzle('quarter');
		const d = p.start();
		d.parts.push(gear('a', 'motor', 20), gear('e', 'out', 40, 1));
		// 層 1 の z40（モーターとかみ合う）と層 2 の z20（出力とかみ合う）を載せた軸を、（60, 0）の近くへ
		const gears = [{ z: 40, m: 2, layer: 0 }, { z: 20, m: 2, layer: 1 }];
		const s = snapShaftToMesh(d, 58, 3, gears)!;
		assert.isTrue(Math.abs(s.x - 60) < 1e-6 && Math.abs(s.y) < 1e-6, `${s.x}, ${s.y}`);
		// 選んでいる層の 1 枚だけで吸い付けると、もう片方の層はかみ合わない所に止まる
		const one = snapToMesh(d, 58, 3, 40, 2, 0)!;
		assert.isFalse(Math.abs(Math.hypot(one.x - 60, one.y - 60) - 60) < 0.02);
	});

	test('ラックのピッチ線から歯車の半径だけ離れた所', () => {
		const p = puzzle('rack');
		const s = snapToMesh(p.start(), 10, -61, 20, 2, 1)!;
		assert.isTrue(Math.abs(s.x - 10) < 1e-6 && Math.abs(s.y + 60) < 1e-6, `${s.x}, ${s.y}`);
		assert.equal(s.partner, 'rk');
	});
});

describe('歯の向きのそろえ方', () => {
	function checkAll(d: SandboxDoc) {
		const { links } = findLinks(d);
		const { gears } = meshPhases(d, links);
		const parts = new Map(d.parts.map(p => [p.id, p]));
		const center = (p: GearPart | RingPart) => {
			const s = d.shafts.find(t => t.id === p.shaft)!;
			return [s.x, s.y];
		};
		for (const l of links) {
			if (l.kind !== 'mesh') continue;
			const a = parts.get(l.a) as GearPart | RingPart;
			const b = parts.get(l.b) as GearPart | RingPart;
			const [ax, ay] = center(a);
			const [bx, by] = center(b);
			if (!l.internal) {
				const beta = Math.atan2(by - ay, bx - ax);
				const fa = frac((beta - gears[a.id]) / (2 * Math.PI / a.z));
				const fb = frac((beta + Math.PI - gears[b.id]) / (2 * Math.PI / b.z));
				// 片方の歯に、もう片方の歯溝（和が 0.5）
				assert.isTrue(Math.abs(frac(fa + fb + 1e-9) - 0.5) < 1e-6, `${a.id}-${b.id}: ${fa} + ${fb}`);
			} else {
				const [ring, g] = a.kind === 'ring' ? [a, b] : [b, a];
				const [rx, ry] = center(ring);
				const [gx, gy] = center(g);
				const beta = Math.atan2(gy - ry, gx - rx);
				const fr = frac((beta - gears[ring.id]) / (2 * Math.PI / ring.z));
				const fg = frac((beta - gears[g.id]) / (2 * Math.PI / g.z));
				assert.isTrue(Math.abs(frac(fr - fg + 1e-9) - 0.5) < 1e-6, `${ring.id}-${g.id}: ${fr} − ${fg}`);
			}
		}
	}

	test('遊星の 3 つ目まで、全部のかみ合いでそろう', () => {
		checkAll(puzzle('planetary').start());
	});

	test('段歯車の列', () => {
		const p = puzzle('quarter');
		const d = p.start();
		d.shafts.push({ id: 'mid', x: 60, y: 0, mount: null, motor: null, brake: false, output: false });
		d.parts.push(gear('a', 'motor', 20), gear('b', 'mid', 40), gear('c', 'mid', 20, 1), gear('e', 'out', 40, 1));
		checkAll(d);
	});
});

describe('ベルトの線', () => {
	test('接線は両方の円に接する', () => {
		for (const crossed of [false, true]) {
			const lines = beltLines([0, 0], 20, [200, 50], 40, crossed);
			assert.equal(lines.length, 2);
			for (const [p, q] of lines) {
				// 円の中心から直線までの距離が半径
				const dist = (cx: number, cy: number) => Math.abs((q[0] - p[0]) * (p[1] - cy) - (p[0] - cx) * (q[1] - p[1])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
				assert.isTrue(Math.abs(dist(0, 0) - 20) < 1e-6);
				assert.isTrue(Math.abs(dist(200, 50) - 40) < 1e-6);
			}
		}
	});
});

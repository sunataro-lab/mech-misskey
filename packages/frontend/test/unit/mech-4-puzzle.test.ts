/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した歯車のパズルと、砂場の描く側（歯の向きのそろえ方）の試験

import { assert, describe, test } from 'vitest';
import { findLinks, solveSandbox } from '@/utility/gear-sandbox.js';
import type { GearPart, RingPart, SandboxDoc, SandboxPart } from '@/utility/gear-sandbox.js';
import { GEAR_PUZZLES, puzzleSolved, remainingStock } from '@/utility/gear-puzzles.js';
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
		assert.deepEqual(remainingStock(p, d).map(s => s.count), [0, 2, 0]);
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

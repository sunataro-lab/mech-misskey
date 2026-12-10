/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した歯車の砂場（/mech-sandbox）の芯の試験

import { assert, describe, test } from 'vitest';
import { emptyDoc, findLinks, outputTorque, ratioPath, snapToMesh, solveSandbox, validateDoc } from '@/utility/gear-sandbox.js';
import type { SandboxDoc, SandboxPart, Shaft } from '@/utility/gear-sandbox.js';

function close(actual: number, expected: number, tol = 1e-6) {
	assert.isTrue(Math.abs(actual - expected) <= tol, `${actual} ≠ ${expected}`);
}

function shaft(id: string, x: number, y: number, extra: Partial<Shaft> = {}): Shaft {
	return { id, x, y, mount: null, motor: null, brake: false, output: false, ...extra };
}

function gear(id: string, s: string, z: number, layer = 0, m = 2): SandboxPart {
	return { id, kind: 'gear', shaft: s, layer, z, m };
}

function doc(shafts: Shaft[], parts: SandboxPart[], belts: SandboxDoc['belts'] = []): SandboxDoc {
	return { ...emptyDoc(), shafts, parts, belts };
}

const motor = (rpm: number, torque = 1) => ({ motor: { rpm, torque } });

describe('かみ合いの検出', () => {
	test('中心距離が合えばかみ合う。合わなければかみ合わない', () => {
		// m2 z20 と z40 の中心距離は 60
		const d = doc([shaft('a', 0, 0), shaft('b', 60, 0), shaft('c', 0, 200)], [gear('g1', 'a', 20), gear('g2', 'b', 40), gear('g3', 'c', 20)]);
		const { links, collisions } = findLinks(d);
		assert.deepEqual(links, [{ kind: 'mesh', a: 'g1', b: 'g2', internal: false, frame: null }]);
		assert.deepEqual(collisions, []);
	});

	test('層が違えばかみ合わない。モジュールが違えばかみ合わない', () => {
		assert.equal(findLinks(doc([shaft('a', 0, 0), shaft('b', 60, 0)], [gear('g1', 'a', 20, 0), gear('g2', 'b', 40, 1)])).links.length, 0);
		assert.equal(findLinks(doc([shaft('a', 0, 0), shaft('b', 60, 0)], [gear('g1', 'a', 20, 0, 2), gear('g2', 'b', 40, 0, 1)])).links.length, 0);
	});

	test('近すぎるとぶつかる', () => {
		const r = findLinks(doc([shaft('a', 0, 0), shaft('b', 50, 0)], [gear('g1', 'a', 20), gear('g2', 'b', 40)]));
		assert.equal(r.links.length, 0);
		assert.deepEqual(r.collisions, [{ a: 'g1', b: 'g2' }]);
	});

	test('近づけるとかみ合う位置に吸い付く', () => {
		const d = doc([shaft('a', 0, 0)], [gear('g1', 'a', 20)]);
		const s = snapToMesh(d, 59, 1, 40, 2, 0);
		assert.isNotNull(s);
		close(Math.hypot(s!.x, s!.y), 60);
		assert.equal(s!.partner, 'g1');
		assert.isNull(snapToMesh(d, 80, 0, 40, 2, 0));
	});
});

describe('回転数', () => {
	test('2 枚: 向きが逆で、回転数は歯数の逆比。トルクは歯数の比', () => {
		const d = doc([shaft('a', 0, 0, motor(100, 2)), shaft('b', 60, 0, { output: true })], [gear('g1', 'a', 20), gear('g2', 'b', 40)]);
		const sol = solveSandbox(d);
		assert.isFalse(sol.jammed);
		close(sol.shafts.a.rpm, 100);
		close(sol.shafts.b.rpm, -50);
		assert.equal(sol.shafts.b.state, 'driven');
		close(outputTorque(sol, 'b')!, -4);
		assert.deepEqual(ratioPath(d, sol, 'a', 'b'), ['(−20/40)']);
	});

	test('アイドラを挟むと向きが戻り、速比は変わらない', () => {
		const d = doc(
			[shaft('a', 0, 0, motor(100)), shaft('i', 50, 0), shaft('b', 50 + 60, 0)],
			[gear('g1', 'a', 20), gear('gi', 'i', 30), gear('g2', 'b', 30)],
		);
		const sol = solveSandbox(d);
		close(sol.shafts.b.rpm, 100 * 20 / 30);
		assert.deepEqual(ratioPath(d, sol, 'a', 'b'), ['(−20/30)', '(−30/30)']);
	});

	test('段歯車（同じ軸の 2 枚）で減速を重ねる', () => {
		// a(z20) → b(z40 と、層 1 の z20) → c(z40、層 1)。合わせて 1/4
		const d = doc(
			[shaft('a', 0, 0, motor(400)), shaft('b', 60, 0), shaft('c', 60, 60)],
			[gear('g1', 'a', 20), gear('g2', 'b', 40), gear('g3', 'b', 20, 1), gear('g4', 'c', 40, 1)],
		);
		close(solveSandbox(d).shafts.c.rpm, 100);
	});

	test('3 枚で輪になると固着する', () => {
		// 正三角形に並べた z20 が 3 枚（中心距離 40）
		const h = 40 * Math.sqrt(3) / 2;
		const d = doc([shaft('a', 0, 0, motor(100)), shaft('b', 40, 0), shaft('c', 20, h)], [gear('g1', 'a', 20), gear('g2', 'b', 20), gear('g3', 'c', 20)]);
		const sol = solveSandbox(d);
		assert.isTrue(sol.jammed);
		// どのかみ合いを外しても回る
		assert.deepEqual(sol.culprits.links.sort(), [0, 1, 2]);
	});

	test('4 枚の輪は回れる（偶数）', () => {
		const d = doc([shaft('a', 0, 0, motor(100)), shaft('b', 40, 0), shaft('c', 40, 40), shaft('e', 0, 40)], [gear('g1', 'a', 20), gear('g2', 'b', 20), gear('g3', 'c', 20), gear('g4', 'e', 20)]);
		const sol = solveSandbox(d);
		assert.isFalse(sol.jammed);
		close(sol.shafts.c.rpm, 100);
	});

	test('つながっていない軸は止まっている。モーターが 2 つで食い違うと固着', () => {
		const d = doc([shaft('a', 0, 0, motor(100)), shaft('b', 60, 0), shaft('c', 300, 0)], [gear('g1', 'a', 20), gear('g2', 'b', 40), gear('g3', 'c', 20)]);
		assert.equal(solveSandbox(d).shafts.c.state, 'idle');
		const two = doc([shaft('a', 0, 0, motor(100)), shaft('b', 60, 0, motor(100))], [gear('g1', 'a', 20), gear('g2', 'b', 40)]);
		const sol = solveSandbox(two);
		assert.isTrue(sol.jammed);
		assert.includeMembers(sol.culprits.shafts, ['a', 'b']);
		// 合う回転数なら固着しない
		assert.isFalse(solveSandbox(doc([shaft('a', 0, 0, motor(100)), shaft('b', 60, 0, motor(-50))], [gear('g1', 'a', 20), gear('g2', 'b', 40)])).jammed);
	});
});

describe('遊星歯車', () => {
	// 太陽 z20・遊星 z20・内歯車 z60（m2）。太陽・キャリア・内歯車の軸は原点に重ねる
	function planetary(extra: { sun?: Partial<Shaft>; carrier?: Partial<Shaft>; ring?: Partial<Shaft> }): SandboxDoc {
		return doc(
			[
				shaft('sun', 0, 0, extra.sun),
				shaft('arm', 0, 0, extra.carrier),
				shaft('ringS', 0, 0, extra.ring),
				shaft('pl', 40, 0, { mount: 'k' }),
			],
			[
				gear('s', 'sun', 20),
				{ id: 'k', kind: 'carrier', shaft: 'arm', layer: 0 },
				gear('p', 'pl', 20),
				{ id: 'r', kind: 'ring', shaft: 'ringS', layer: 0, z: 60, m: 2 },
			],
		);
	}

	test('かみ合いはキャリアの枠で見つかる', () => {
		const { links, collisions } = findLinks(planetary({}));
		assert.deepEqual(links, [
			{ kind: 'mesh', a: 's', b: 'p', internal: false, frame: 'k' },
			{ kind: 'mesh', a: 'p', b: 'r', internal: true, frame: 'k' },
		]);
		assert.deepEqual(collisions, []);
	});

	test('内歯車を止めて太陽を回すと、キャリアは zs/(zs + zr) で同じ向きに回る', () => {
		const sol = solveSandbox(planetary({ sun: motor(100), ring: { brake: true } }));
		assert.isFalse(sol.jammed);
		close(sol.shafts.arm.rpm, 25);
		// 遊星の自転（地面から見て）: (ωp − ωK)·20 = −(ωs − ωK)·20 → ωp = 2ωK − ωs = −50
		close(sol.shafts.pl.rpm, -50);
		// 道は遊星を通るので、速比の式は出さない
		assert.isNull(ratioPath(planetary({}), sol, 'sun', 'arm'));
	});

	test('キャリアを止めると、内歯車は逆向きに zs/zr で回る', () => {
		const sol = solveSandbox(planetary({ sun: motor(90), carrier: { brake: true } }));
		close(sol.shafts.ringS.rpm, -30);
	});

	test('何も止めないと決まらない（自由度が残る）', () => {
		const sol = solveSandbox(planetary({ sun: motor(100) }));
		assert.isFalse(sol.jammed);
		assert.equal(sol.shafts.sun.state, 'driven');
		assert.equal(sol.shafts.arm.state, 'free');
		assert.equal(sol.shafts.ringS.state, 'free');
	});
});

describe('ベルトとラック', () => {
	test('ベルトは向きが同じで、十字掛けなら逆', () => {
		const parts: SandboxPart[] = [{ id: 'p1', kind: 'pulley', shaft: 'a', layer: 0, d: 50 }, { id: 'p2', kind: 'pulley', shaft: 'b', layer: 0, d: 100 }];
		const shafts = [shaft('a', 0, 0, motor(100)), shaft('b', 300, 0)];
		close(solveSandbox(doc(shafts, parts, [{ id: 'bt', a: 'p1', b: 'p2', crossed: false }])).shafts.b.rpm, 50);
		close(solveSandbox(doc(shafts, parts, [{ id: 'bt', a: 'p1', b: 'p2', crossed: true }])).shafts.b.rpm, -50);
	});

	test('ラックはピニオンのピッチ円の周速で進む', () => {
		// ピニオン m2 z20（r = 20）を、左向きの法線の側に置く。角度 0 のラックの左側は y が正の側
		const d = doc([shaft('a', 50, 20, motor(60))], [gear('g', 'a', 20), { id: 'rk', kind: 'rack', x: 0, y: 0, angle: 0, length: 200, layer: 0, m: 2 }]);
		const sol = solveSandbox(d);
		assert.equal(sol.links.length, 1);
		// 60 rpm = 2π rad/s、周速 2π·20 mm/s
		close(sol.racks.rk.speed, 2 * Math.PI * 20);
	});
});

describe('読み込むときの検査', () => {
	const good = () => JSON.parse(JSON.stringify(doc([shaft('a', 0, 0, motor(100)), shaft('b', 60, 0)], [gear('g1', 'a', 20), gear('g2', 'b', 40)]))) as Record<string, unknown>;

	test('正しいものはそのまま', () => {
		assert.deepEqual(validateDoc(good()), good() as unknown as SandboxDoc);
	});

	test('知らない項目は捨てる', () => {
		const raw = good();
		(raw.shafts as Record<string, unknown>[])[0].evil = '<script>';
		raw.extra = 1;
		const v = validateDoc(raw)!;
		assert.notProperty(v.shafts[0], 'evil');
		assert.notProperty(v, 'extra');
	});

	test('読めないもの', () => {
		const bad = (f: (raw: Record<string, unknown>) => void) => {
			const raw = good();
			f(raw);
			return validateDoc(raw);
		};
		assert.isNull(validateDoc(null));
		assert.isNull(bad(r => { r.format = 'x'; }));
		assert.isNull(bad(r => { r.version = 2; }));
		assert.isNull(bad(r => { (r.parts as Record<string, unknown>[])[0].z = 5; }));
		assert.isNull(bad(r => { (r.parts as Record<string, unknown>[])[0].z = 20.5; }));
		assert.isNull(bad(r => { (r.parts as Record<string, unknown>[])[0].shaft = 'nope'; }));
		assert.isNull(bad(r => { (r.parts as Record<string, unknown>[])[1].id = 'g1'; }));
		assert.isNull(bad(r => { (r.shafts as Record<string, unknown>[])[0].x = 1e9; }));
		assert.isNull(bad(r => { (r.shafts as Record<string, unknown>[])[0].mount = 'g1'; }));
		assert.isNull(bad(r => { r.parts = Array.from({ length: 121 }, (_, i) => ({ id: `p${i}`, kind: 'gear', shaft: 'a', layer: 0, z: 20, m: 2 })); }));
		assert.isNull(bad(r => { (r.parts as Record<string, unknown>[])[0].kind = 'worm'; }));
	});
});

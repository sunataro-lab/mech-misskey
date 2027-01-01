/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の「面に垂直な向きだけ固定」: 平らな三角形でできた円い穴・軸・球・円すいの面が、軸のまわりの回転を止めないこと（Mech-Misskey で追加）

import { describe, expect, test } from 'vitest';
import { CAD_MESHES, cadSoup } from './mech-cae3-cad.js';
import { Soup, box, circleAngles, gridPatch, hollowSphere, lever, prism, seeded, tilt, trianglesWhere, turned, twoPinBeam } from './mech-cae3-shapes.js';
import type { P3, Patch } from './mech-cae3-shapes.js';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import { lame } from '@/utility/cae3/element.js';
import { buildGrid, chooseCellSize } from '@/utility/cae3/grid.js';
import { runCae3 } from '@/utility/cae3/run.js';
import type { Cae3Request } from '@/utility/cae3/run.js';
import { buildNeighbors, buildShape, faceArea, selectFace, shapeProblem } from '@/utility/cae3/shape.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import { fieldAt } from '@/utility/cae3/stress.js';
import { supportNormal, supportNormals } from '@/utility/cae3/support-normals.js';
import { jacobiEigen, roundingOf } from '@/utility/cae3/support-shape.js';
import { addTraction, freeMotions } from '@/utility/cae3/surface.js';
import type { FreeMotion } from '@/utility/cae3/surface.js';

const { E } = CAE_MATERIALS.steel;
const shapeOf = (s: Soup) => buildShape(Float32Array.from(s.out), 'mm');
const facing = (soup: Soup, f: (c: P3) => boolean) => Int32Array.from(trianglesWhere(soup.out, f));
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normal = (tris: Int32Array) => ({ tris, fix: 'normal' as const });
const all = (tris: Int32Array) => ({ tris, fix: 'all' as const });
/** 三角形の中の点（重心座標 a, b） */
const inside = (s: Cae3Shape, t: number, a: number, b: number) => [0, 1, 2].map(d => (1 - a - b) * s.vertices[3 * s.tri[3 * t] + d] + a * s.vertices[3 * s.tri[3 * t + 1] + d] + b * s.vertices[3 * s.tri[3 * t + 2] + d]) as Vec3;

/** 座標の書き方。小数の桁か、有効数字の桁で丸める */
const WRITTEN: Record<string, (x: number) => number> = {
	単精度: x => x,
	小数3桁: x => Number(x.toFixed(3)), 小数4桁: x => Number(x.toFixed(4)), 小数5桁: x => Number(x.toFixed(5)),
	有効5桁: x => Number(x.toPrecision(5)), 有効6桁: x => Number(x.toPrecision(6)), 有効7桁: x => Number(x.toPrecision(7)),
};

/** でたらめな向きに回して、(20, 20, 20) へ動かす */
function anyTurn(random: () => number): (p: P3) => P3 {
	const [first, second] = [tilt(6 * random(), 3 * random()), tilt(6 * random(), 0)];
	return p => first.to(second.to(p)).map(x => x + 20) as P3;
}

/** 平らな所のある円の輪郭。half は、平らな所の開きの半分 [rad] */
const flatted = (r: number, half: number, n: number) => Array.from({ length: n + 1 }, (_, i) => {
	const a = half + 2 * (Math.PI - half) * i / n;
	return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
});
const polygon = (n: number, r: number) => Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)] as [number, number]);

describe('座標の丸めの幅', () => {
	test('小数の桁か有効数字の桁がそろっていれば、その最後の桁の半分になる', () => {
		const rod = turned([[5, 0], [5, 20]], circleAngles(24, true)).map(p => tilt().to(p).map(x => x + 20) as P3);
		for (const [unit, scale] of [['mm', 1], ['inch', 25.4], ['m', 1000]] as const) for (const [name, write] of Object.entries(WRITTEN)) {
			const s = buildShape(Float32Array.from(rod.out, write), unit);
			const { far, width } = roundingOf(s);
			expect(far / Math.max(...s.vertices.map(Math.abs))).toBe(1);
			if (name === '単精度') {
				expect(width).toBeNull();
				continue;
			}
			const digits = Number(/\d/.exec(name)![0]);
			if (width == null) throw new Error(name);
			s.vertices.forEach((x, i) => {
				const u = Math.abs(x) / scale;
				const half = (name.startsWith('小数') ? 10 ** -digits : 10 ** (Math.floor(Math.log10(u)) + 1 - digits)) / 2;
				expect(width[i] / scale / half).toBeCloseTo(1, 5);
			});
		}
	});

	test('m で書いた 10 mm ほどの部品の、小数 6 桁も分かる', () => {
		const rod = turned([[2, 0], [2, 8]], circleAngles(24, true)).map(p => tilt().to(p).map(x => x / 1000) as P3);
		const { width } = roundingOf(buildShape(Float32Array.from(rod.out, x => Number(x.toFixed(6))), 'm'));
		expect(width).not.toBeNull();
		expect(Math.min(...width!)).toBeGreaterThan(0.0004);
		expect(Math.max(...width!)).toBeLessThan(0.0007);
	});

	test('切りのよい寸法だけの形と、書いたあとで回した形では、分からない', () => {
		expect(roundingOf(shapeOf(box(10, 20.5, 0.25))).width).toBeNull();
		const rod = turned([[5, 0], [5, 20]], circleAngles(24)).map(p => p.map(WRITTEN.有効6桁) as P3);
		expect(roundingOf(shapeOf(rod.map(tilt().to))).width).toBeNull();
	});

	test('m で書いた切りのよい寸法は、丸めとみなさない。m・cm・inch で本当に丸めた形は、粗い桁でも分かる', () => {
		for (const size of [[20, 15, 10], [100, 20, 1], [200, 10, 5], [7, 9, 3], [3000, 45, 5], [112.5, 22.5, 2.5]] as P3[]) {
			expect(roundingOf(buildShape(Float32Array.from(box(...size).out, x => x / 1000), 'm')).width, `${size}`).toBeNull();
		}
		for (const [unit, scale, digits, r] of [['inch', 25.4, 3, 2.5], ['cm', 10, 3, 2.5], ['m', 1000, 5, 2.5], ['m', 1000, 4, 20], ['m', 1000, 4, 2.5]] as const) {
			const rod = turned([[r, 0], [r, 4 * r]], circleAngles(24)).map(p => tilt().to(p).map(x => x + 4 * r) as P3);
			const { width } = roundingOf(buildShape(Float32Array.from(rod.out, x => Number((x / scale).toFixed(digits))), unit));
			expect(width, `${unit} ${digits}`).not.toBeNull();
			expect(width![0] / scale * 10 ** digits).toBeCloseTo(0.5, 5);
		}
	});
});

describe('支えの向き', () => {
	const each = (s: Cae3Shape, tris: Int32Array, f: (n: Vec3, p: Vec3, t: number) => void) => {
		const sn = supportNormals(s, tris);
		const n: Vec3 = [0, 0, 0];
		tris.forEach((t, i) => {
			for (const [a, b] of [[1 / 3, 1 / 3], [0.05, 0.05], [0.9, 0.05], [0.05, 0.9], [0.5, 0.45]]) {
				const p = inside(s, t, a, b);
				supportNormal(s, sn, i, t, p, n);
				expect(Math.hypot(...n)).toBeCloseTo(1, 12);
				f(n, p, t);
			}
		});
	};

	test('平らな面と、直方体の角をまたいで選んだ面では、三角形の法線のまま', () => {
		const s = shapeOf(box(10, 20, 30));
		for (const tris of [Int32Array.of(0, 1), Int32Array.from({ length: 12 }, (_, i) => i)]) {
			each(s, tris, (n, _, t) => expect(n).toEqual([0, 1, 2].map(d => s.normal[3 * t + d])));
		}
	});

	for (const uneven of [false, true]) test(`円筒・円すい・球は、軸のまわりに回す向きの成分が無い（${uneven ? '不ぞろいな' : 'そろった'}分割）`, () => {
		const { to, back } = tilt();
		for (const n of [8, 24, 180]) {
			const angles = circleAngles(n, uneven);
			const rod = turned([[5, 0], [5, 20]], angles);
			const cone = turned([[5, 0], [2, 20]], angles);
			const ball = turned([[0, -10], ...Array.from({ length: 11 }, (_, i) => [10 * Math.cos((i - 5) * Math.PI / 12), 10 * Math.sin((i - 5) * Math.PI / 12)] as [number, number]), [0, 10]], angles);
			for (const soup of [rod, cone, ball]) {
				const side = facing(soup, c => soup === ball || (c[2] > 0.1 && c[2] < 19.9));
				each(shapeOf(soup.map(to)), side, (dir, p) => {
					const [q, m] = [back(p), back(dir)];
					// 三角形の法線のままなら、最大で sin(180° / n)（8・24・180 分割で 0.38・0.13・0.017）
					expect(Math.abs(q[0] * m[1] - q[1] * m[0]) / 5).toBeLessThan(1e-5);
					// 軸に沿う成分は、円筒で 0、円すいで 3 / √(20² + 3²)、球で高さ / 中心からの距離
					expect(m[2]).toBeCloseTo(soup === rod ? 0 : soup === cone ? 3 / Math.hypot(20, 3) : q[2] / Math.hypot(...q), 5);
				});
			}
		}
	});
});

describe('動いてしまう向き（曲面）', () => {
	test('穴 1 つのてこは、分割の数によらず、ピンのまわりに回る', () => {
		for (const n of [8, 12, 24, 64, 180]) for (const uneven of [false, true]) {
			const soup = lever(circleAngles(n, uneven));
			const s = shapeOf(soup);
			expect(shapeProblem(s)).toBeNull();
			const free = freeMotions(s, [normal(facing(soup, c => Math.hypot(c[0], c[1]) < 5)), normal(facing(soup, c => c[2] < 1e-6))]);
			expect(free).toHaveLength(1);
			expect(free[0].translation).toEqual([0, 0, 0]);
			expect(Math.abs(free[0].rotation[2])).toBeCloseTo(1, 9);
			expect(Math.hypot(free[0].center[0], free[0].center[1])).toBeLessThan(1e-5);
		}
	});

	test('軸は回転と軸方向の移動、円すいは回転だけ、球は 3 つの回転が残る。頂点のある円すいも同じ', () => {
		const { to, back } = tilt();
		for (const n of [12, 24, 64, 180, 2000]) for (const uneven of [false, true]) {
			const angles = circleAngles(n, uneven);
			const rod = turned([[5, 0], [5, 20]], angles);
			const side = (soup: Soup) => normal(facing(soup, c => c[2] > 0.1 && c[2] < 19.9));
			const moves = (soup: Soup) => freeMotions(shapeOf(soup.map(to)), [side(soup)]);
			expect(moves(rod)).toHaveLength(2);
			// 端の面も止めると、ねじる向きの回転だけが残る
			const twist = freeMotions(shapeOf(rod.map(to)), [side(rod), normal(facing(rod, c => c[2] < 1e-6))]);
			expect(twist).toHaveLength(1);
			expect(Math.abs(back(twist[0].rotation)[2])).toBeCloseTo(1, 5);
			for (const cone of [turned([[5, 0], [2, 20]], angles), turned([[5, 0], [0, 20]], angles)]) {
				const free = moves(cone);
				expect(free).toHaveLength(1);
				expect(Math.abs(back(free[0].rotation)[2])).toBeCloseTo(1, 3);
			}
		}
		for (const n of [6, 12, 24]) {
			const soup = hollowSphere(10, 20, n);
			const free = freeMotions(shapeOf(soup), [normal(Int32Array.from({ length: n * n }, (_, i) => n * n + i))]);
			expect(free).toHaveLength(3);
			for (const m of free) {
				expect(m.translation).toEqual([0, 0, 0]);
				expect(Math.hypot(...m.rotation)).toBeCloseTo(1, 9);
			}
		}
	});

	test('同じ軸の 2 つの穴（ちょうつがい）は回る。離れた 2 つのピンは回らない', () => {
		const soup = twoPinBeam(circleAngles(24, true));
		const s = shapeOf(soup);
		const pins = [0, 100].map(x => normal(facing(soup, c => Math.hypot(c[0] - x, c[1]) < 3)));
		const bottom = normal(facing(soup, c => c[2] < 1e-6));
		expect(freeMotions(s, [...pins, bottom])).toEqual([]);
		const slide = freeMotions(s, pins);
		expect(slide).toHaveLength(1);
		expect(Math.abs(slide[0].translation[2])).toBeCloseTo(1, 6);
		// 段付きの軸の、太さの違う 2 か所
		const shaft = turned([[5, 0], [5, 10], [3, 10], [3, 60], [5, 60], [5, 70]], circleAngles(24, true));
		const free = freeMotions(shapeOf(shaft), [normal(facing(shaft, c => c[2] > 0.1 && c[2] < 9.9 && Math.hypot(c[0], c[1]) > 4)), normal(facing(shaft, c => c[2] > 10.1 && c[2] < 59.9)), normal(facing(shaft, c => c[2] < 1e-6))]);
		expect(free).toHaveLength(1);
		expect(Math.abs(free[0].rotation[2])).toBeCloseTo(1, 6);
	});

	test('円くない穴・軸（六角・四角・D 形・長円・だ円）は、回転を止める', () => {
		const arc = (from: number, to: number, n: number, rx: number, ry: number) => Array.from({ length: n }, (_, i) => {
			const a = from + (to - from) * i / (n - 1);
			return [rx * Math.cos(a), ry * Math.sin(a)] as [number, number];
		});
		const outlines: [number, number][][] = [
			arc(0, 5 * Math.PI / 3, 6, 5, 5),
			[[-5, -5], [5, -5], [5, 5], [-5, 5]],
			arc(0.7, 2 * Math.PI - 0.7, 52, 5, 5),
			arc(0.4, 2 * Math.PI - 0.4, 24, 5, 5),
			[...arc(-Math.PI / 2, Math.PI / 2, 7, 5, 5).map(([x, y]) => [x + 1, y] as [number, number]), ...arc(Math.PI / 2, 3 * Math.PI / 2, 7, 5, 5).map(([x, y]) => [x - 1, y] as [number, number])],
			arc(0, 2 * Math.PI * 63 / 64, 64, 5, 4),
		];
		for (const outline of outlines) {
			const soup = prism(outline, 10).map(tilt().to);
			const back = tilt().back;
			const s = shapeOf(soup);
			expect(shapeProblem(s)).toBeNull();
			const side = facing(soup, c => back(c)[2] > 0.1 && back(c)[2] < 9.9);
			const free = freeMotions(s, [normal(side)]);
			expect(free).toHaveLength(1);
			expect(Math.abs(back(free[0].translation)[2])).toBeCloseTo(1, 5);
			expect(Math.hypot(...free[0].rotation)).toBe(0);
		}
	});

	test('キー溝の側面も止めた軸は、分割の数によらず回らない', () => {
		for (const n of [12, 16, 24, 64]) {
			const soup = turned([[10, 0], [10, 40]], circleAngles(n));
			const side = trianglesWhere(soup.out, c => c[2] > 0.1 && c[2] < 39.9);
			const key = soup.out.length / 9;
			soup.quad([6, 3, 10], [6, 3, 20], [9.5, 3, 20], [9.5, 3, 10]);
			const free = freeMotions(shapeOf(soup), [normal(Int32Array.from(side)), normal(Int32Array.of(key, key + 1))]);
			expect(free).toHaveLength(1);
			expect(free[0].rotation).toEqual([0, 0, 0]);
		}
	});

	test('粗い球の帯（両極か片方の極を含まないもの）と半球は、3 つの回転が残る', () => {
		const P = Math.PI / 180;
		for (const [from, to] of [[-30, 30], [-45, 45], [-70, 0], [-60, 20], [-90, 0]]) for (const n of [8, 12, 16, 24]) for (const uneven of [false, true]) {
			const m = Math.round((to - from) / (360 / n));
			// 1 段だけの帯は、円筒や円すいと区別できない
			if (m < 2) continue;
			const line = Array.from({ length: m + 1 }, (_, i) => {
				const a = (from + (to - from) * i / m) * P;
				return [i === 0 && from === -90 ? 0 : 10 * Math.cos(a), 10 * Math.sin(a)] as [number, number];
			});
			const soup = turned([...line, [4, line[m][1]], [4, 40]], circleAngles(n, uneven));
			const free = freeMotions(shapeOf(soup.map(tilt().to)), [normal(facing(soup, c => c[2] > line[0][1] + 1e-3 && c[2] < line[m][1] - 1e-3))]);
			expect(free).toHaveLength(3);
			for (const f of free) expect(Math.hypot(...cross(f.center, f.rotation))).toBeLessThan(1e-4);
		}
	});

	test('CAD で分けた曲面（横穴・斜めの切り口・球の帯・自由な断面）でも、形のとおりの動きが残る', () => {
		const want = { plateWithOilHole: 'axis', rodCrossHole: 'axis', rodCutEnd: 'axis', ballBand: 'ball', splineColumn: 'slide' } as const;
		const { to, back } = tilt();
		const moves: ((p: P3) => P3)[] = [p => p, p => to(p), p => to(p).map(x => x + 500) as P3, p => p.map(x => Number(x.toPrecision(6))) as P3];
		for (const [name, mesh] of Object.entries(CAD_MESHES)) moves.forEach((move, k) => {
			const s = shapeOf(cadSoup(mesh).map(move));
			expect(shapeProblem(s)).toBeNull();
			const free = freeMotions(s, [normal(Int32Array.from({ length: mesh.faces }, (_, i) => i))]);
			const kind = want[name as keyof typeof CAD_MESHES];
			expect(free.length, `${name} ${k}`).toBe(kind === 'axis' ? 2 : kind === 'ball' ? 3 : 1);
			const turn = (p: P3) => (k === 1 || k === 2 ? back(p) : p);
			for (const f of free) {
				const [t, r, c] = [turn(f.translation), turn(f.rotation), turn((k === 2 ? f.center.map(x => x - 500) : f.center) as P3)];
				if (kind === 'ball') {
					expect(f.translation).toEqual([0, 0, 0]);
					expect(Math.hypot(...cross(c, r))).toBeLessThan(1e-3);
					continue;
				}
				expect(Math.hypot(t[0], t[1])).toBeLessThan(1e-4);
				expect(Math.hypot(r[0], r[1])).toBeLessThan(1e-4);
				if (r[2] !== 0) expect(Math.hypot(c[0], c[1])).toBeLessThan(1e-3);
			}
			if (kind === 'slide') expect(free[0].rotation).toEqual([0, 0, 0]);
		});
	});

	test('小数 3〜5 桁・有効数字 5〜7 桁で書いた STL でも、24 の向きで、形のとおりの数だけ残る', () => {
		const angles = [12, 16, 24, 32].map((n, i) => circleAngles(n, i % 2 === 0));
		const side = (c: P3) => c[2] > 0.1 && c[2] < 29.9;
		const column = (outline: [number, number][]) => {
			const soup = prism(outline, 30);
			return [{ soup, faces: [trianglesWhere(soup.out, side)] }];
		};
		// 端の面と、z の範囲が合う 2 つの帯
		const bearings = (profile: [number, number][], bands: [number, number][]) => angles.map(a => {
			const soup = turned(profile, a);
			return { soup, faces: [trianglesWhere(soup.out, c => c[2] < 1e-6), ...bands.map(([from, to]) => trianglesWhere(soup.out, c => c[2] > from + 0.1 && c[2] < to - 0.1))] };
		});
		const mesh = (name: keyof typeof CAD_MESHES) => [{ soup: cadSoup(CAD_MESHES[name]), faces: [Array.from({ length: CAD_MESHES[name].faces }, (_, i) => i)] }];
		const shapes: Record<string, { want: number; list: { soup: Soup; faces: number[][] }[] }> = {
			六角柱: { want: 1, list: column(polygon(6, 10)) },
			五角柱: { want: 1, list: column(polygon(5, 10)) },
			'D 形': { want: 1, list: [...column(flatted(5, 0.6435, 24)), ...column(flatted(5, 0.6435, 64))] },
			'20□ C1': { want: 1, list: column([[10, -9], [10, 9], [9, 10], [-9, 10], [-10, 9], [-10, -9], [-9, -10], [9, -10]]) },
			段付き軸: { want: 1, list: bearings([[5, 0], [5, 10], [4, 10], [4, 50], [5, 50], [5, 60]], [[0, 10], [50, 60]]) },
			離れた軸受: { want: 1, list: bearings([[5, 0], [5, 4], [4, 4], [4, 60], [3, 60], [3, 64]], [[0, 4], [60, 64]]) },
			横穴つき: { want: 2, list: mesh('rodCrossHole') },
			球の帯: { want: 3, list: mesh('ballBand') },
		};
		const random = seeded(7);
		const wrong: string[] = [];
		for (const [name, { want, list }] of Object.entries(shapes)) for (const [form, write] of Object.entries(WRITTEN)) {
			let bad = 0;
			for (let k = 0; k < 24; k++) {
				const { soup, faces } = list[k % list.length];
				const turn = anyTurn(random);
				const s = shapeOf(soup.map(p => turn(p).map(write) as P3));
				if (freeMotions(s, faces.map(f => normal(Int32Array.from(f, i => s.fromOrigin[i])))).length !== want) bad++;
			}
			if (bad > 0) wrong.push(`${name} ${form} ${bad}/24`);
		}
		expect(wrong).toEqual([]);
	}, 60_000);

	test('切りのよい寸法の箱と面取りした角柱は、m で書いても mm と同じ答えになる', () => {
		const chamfered = prism([[10, -9], [10, 9], [9, 10], [-9, 10], [-10, 9], [-10, -9], [-9, -10], [9, -10]], 30);
		for (const [soup, faces, want] of [
			...([[20, 15, 10], [100, 20, 2], [100, 20, 1], [200, 10, 5]] as P3[]).map(size => [box(...size), [[0, 1], [4, 5], [8, 9]], 0] as const),
			[chamfered, [trianglesWhere(chamfered.out, c => c[2] > 0.1 && c[2] < 29.9)], 1],
		] as const) for (const [unit, scale] of [['mm', 1], ['m', 1000]] as const) {
			const s = buildShape(Float32Array.from(soup.out, x => x / scale), unit);
			const free = freeMotions(s, faces.map(f => normal(Int32Array.from(f))));
			expect(free, `${unit} ${Math.max(...soup.out)}`).toHaveLength(want);
			for (const f of free) expect(f.rotation).toEqual([0, 0, 0]);
		}
	});

	test('粗く分けた弧が 1 つだけの部品は、m の小数 4 桁で書いても、弧の軸のまわりに回る', () => {
		// 扇の角 [rad]・分割・半径 [mm]。弧の面と底の面を垂直だけ固定
		for (const [angle, n, r] of [[Math.PI, 6, 10], [Math.PI / 2, 7, 100]] as const) {
			const arc = Array.from({ length: n + 1 }, (_, i) => [r * Math.cos(angle * i / n), r * Math.sin(angle * i / n)] as [number, number]);
			const soup = prism(angle < 3 ? [[0, 0], ...arc] : arc, r / 2);
			const s = buildShape(Float32Array.from(soup.out, x => Number((x / 1000).toFixed(4))), 'm');
			const round = facing(soup, c => Math.hypot(c[0], c[1]) > 0.9 * r * Math.cos(angle / n / 2) && c[2] > 0.1 * r && c[2] < 0.4 * r);
			const bottom = facing(soup, c => c[2] < 1e-6);
			// 面積 0 の三角形は除かれるので、番号を読み替える
			const free = freeMotions(s, [round, bottom].map(f => normal(f.map(i => s.fromOrigin[i]).filter(i => i >= 0))));
			expect(free, `${n} ${r}`).toHaveLength(1);
			expect(Math.abs(free[0].rotation[2])).toBeGreaterThan(0.9 * Math.hypot(...free[0].rotation));
		}
	});

	test('円でない断面を延ばした側面は、対角線の向きがそろった細かい分割でも、軸方向に動く', () => {
		const cam = (u: number) => 8 + 1.5 * Math.cos(u) + 0.3 * Math.cos(2 * u);
		const offset = (u: number) => 10 + 2 * Math.cos(u);
		for (const [r, n, h] of [[cam, 300, 15], [cam, 360, 15], [cam, 500, 10], [offset, 360, 15]] as const) for (const write of [WRITTEN.単精度, WRITTEN.小数3桁]) {
			const soup = prism(Array.from({ length: n }, (_, i) => {
				const u = 2 * Math.PI * i / n;
				return [r(u) * Math.cos(u), r(u) * Math.sin(u)] as [number, number];
			}), h);
			const side = facing(soup, c => c[2] > 0.1 && c[2] < h - 0.1);
			const free = freeMotions(shapeOf(soup.map(p => tilt().to(p).map(x => write(x + 20)) as P3)), [normal(side)]);
			expect(free, `${n} ${h}`).toHaveLength(1);
			expect(Math.abs(tilt().back(free[0].translation)[2])).toBeCloseTo(1, 5);
			expect(free[0].rotation).toEqual([0, 0, 0]);
		}
	});

	test('桁を丸めた STL の、平たい円すいと、細かく分けた丸みは、軸のまわりに回る', () => {
		const arc = (r: number, q: number, n: number) => Array.from({ length: n + 1 }, (_, i) => [r + q * Math.cos(Math.PI / 2 * i / n), q * Math.sin(Math.PI / 2 * i / n)] as [number, number]);
		const cone = (r0: number, r1: number, h: number, n: number) => Array.from({ length: n + 1 }, (_, i) => [r0 + (r1 - r0) * i / n, h * i / n] as [number, number]);
		const random = seeded(13);
		const wrong: string[] = [];
		for (const [name, profile, ns, writes] of [
			['円すい 1 段', cone(5, 1, 1, 1), [96, 360], ['小数3桁', '小数4桁', '有効5桁', '有効6桁']],
			['円すい 2 段', cone(5, 1, 0.3, 2), [48, 200], ['小数3桁', '小数4桁', '有効5桁']],
			['円すい 4 段', cone(30, 20, 1, 4), [96, 180], ['小数3桁', '有効5桁']],
			['丸み R8 r2', arc(8, 2, 40), [48], ['小数3桁']],
			['丸み R5 r1', arc(5, 1, 20), [72], ['小数3桁']],
		] as const) for (const n of ns) for (const form of writes) for (let k = 0; k < 8; k++) {
			const { soup } = gridPatch((u, v) => {
				const i = Math.round(v);
				const [r, z] = profile[i];
				const [p, q] = [profile[Math.max(0, i - 1)], profile[Math.min(profile.length - 1, i + 1)]];
				return { x: [r * Math.cos(u), r * Math.sin(u), z], n: [(q[1] - p[1]) * Math.cos(u), (q[1] - p[1]) * Math.sin(u), p[0] - q[0]] };
			}, Array.from({ length: n + 1 }, (_, i) => 2 * Math.PI * i / n), profile.map((_, i) => i), k % 2 === 0 ? () => 0 : random);
			const turn = anyTurn(random);
			const s = shapeOf(soup.map(p => turn(p).map(WRITTEN[form]) as P3));
			const free = freeMotions(s, [normal(Int32Array.from(s.area, (_, i) => i))]);
			if (free.length !== 1) wrong.push(`${name} ${n} ${form} ${k}: ${free.length}`);
		}
		expect(wrong).toEqual([]);
	}, 60_000);

	test('側面の一部を平らに削ったたる形は、平らな面を細かく分けてあっても、回らない', () => {
		const radius = (z: number) => 6 - z * z / 40;
		for (const form of ['単精度', '小数3桁']) {
			const { soup } = gridPatch((u, z) => {
				const [x, y] = [radius(z) * Math.cos(u), radius(z) * Math.sin(u)];
				return { x: x > 5.7 ? [5.7, y, z / 2] : [x, y, z], n: [Math.cos(u), Math.sin(u), z / 20] };
			}, Array.from({ length: 129 }, (_, i) => 2 * Math.PI * i / 128), [-10.5, -7.5, -4.5, -1.5, 1.5, 4.5, 7.5, 10.5], seeded(17));
			const s = shapeOf(soup.map(p => tilt().to(p).map(x => WRITTEN[form](x + 20)) as P3));
			expect(freeMotions(s, [normal(Int32Array.from(s.area, (_, i) => i))]), form).toEqual([]);
		}
	}, 30_000);

	test('細かく分けた広い平らな面があっても、1 mm 角の当て面が止める動きは残らない', () => {
		const random = seeded(19);
		const steps = (n: number, l: number) => Array.from({ length: n + 1 }, (_, i) => l * i / n);
		for (const n of [50, 90]) for (const form of ['小数3桁', '有効5桁']) for (let k = 0; k < 6; k++) {
			const wide = gridPatch((u, v) => ({ x: [u, v, 0], n: [0, 0, -1] }), steps(n, 20), [0, 7.5, 15], random).soup;
			const pad = gridPatch((u, v) => ({ x: [u, 0, v], n: [0, -1, 0] }), [0, 1], [0, 1], random).soup;
			const first = wide.out.length / 9;
			wide.out.push(...pad.out);
			const turn = anyTurn(random);
			const s = shapeOf(wide.map(p => turn(p).map(WRITTEN[form]) as P3));
			const faces = [Int32Array.from({ length: first }, (_, i) => s.fromOrigin[i]), Int32Array.of(s.fromOrigin[first], s.fromOrigin[first + 1])];
			const free = freeMotions(s, [normal(faces[0].filter(t => t >= 0)), normal(faces[1])]);
			expect(free, `${n} ${form} ${k}`).toHaveLength(1);
			expect(free[0].rotation).toEqual([0, 0, 0]);
			expect(freeMotions(s, [normal(faces[0].filter(t => t >= 0))])).toHaveLength(3);
		}
	});

	test('原点から離れた所に有効数字 6 桁で書いた形も、書いたあとで動かした形も、形のとおりの数だけ残る', () => {
		const random = seeded(3);
		const away = (p: P3) => p.map(x => Number((x + 500).toPrecision(6))) as P3;
		const moved = (p: P3) => p.map(x => 1.2345 * Number(x.toPrecision(6)) + 7.7) as P3;
		const cad = (name: keyof typeof CAD_MESHES) => ({ soup: cadSoup(CAD_MESHES[name]), face: Array.from({ length: CAD_MESHES[name].faces }, (_, i) => i) });
		const column = (outline: [number, number][]) => {
			const soup = prism(outline, 30);
			return { soup, face: trianglesWhere(soup.out, c => c[2] > 0.1 && c[2] < 29.9) };
		};
		for (const [want, { soup, face }] of [[2, cad('rodCrossHole')], [2, cad('plateWithOilHole')], [3, cad('ballBand')], [1, column(polygon(5, 10))], [1, column(flatted(5, 0.6435, 24))]] as const) for (const write of [away, moved]) for (let k = 0; k < 12; k++) {
			const turn = anyTurn(random);
			const s = shapeOf(soup.map(p => write(turn(p))));
			expect(freeMotions(s, [normal(Int32Array.from(face, i => s.fromOrigin[i]))]), `${want} ${k}`).toHaveLength(want);
		}
	});

	test('平らに切った球は、桁の少ない STL でも、切り口の軸のまわりだけに回る', () => {
		for (const write of [WRITTEN.単精度, WRITTEN.小数3桁, WRITTEN.有効6桁]) for (const n of [12, 16, 24, 48]) for (const cut of [1, 1.5, 3]) {
			const step = 2 * Math.PI / n;
			const m = Math.max(2, Math.round((2.2 - cut * step) / step));
			const profile = Array.from({ length: m + 1 }, (_, i) => {
				const a = cut * step + (2.2 - cut * step) * i / m;
				return [10 * Math.sin(a), -10 * Math.cos(a)] as [number, number];
			});
			const soup = turned([...profile, [profile[m][0], 30]], circleAngles(n));
			const face = trianglesWhere(soup.out, c => c[2] < profile[m][1] - 1e-6);
			const free = freeMotions(shapeOf(soup.map(p => tilt().to(p).map(write) as P3)), [normal(Int32Array.from(face))]);
			expect(free, `${n} ${cut}`).toHaveLength(1);
			expect(Math.abs(tilt().back(free[0].rotation)[2])).toBeCloseTo(1, 3);
		}
	});

	test('幅の比が 3 までの不ぞろいな分け方の円筒・円すい・球は、全周・半周・1/4 周で、形のとおりの数だけ残る', () => {
		const random = seeded(5);
		const cuts = (n: number) => {
			const w = Array.from({ length: n }, () => 1 + 2 * random());
			const total = w.reduce((a, b) => a + b);
			let sum = 0;
			return [0, ...w.map(v => (sum += v) / total)];
		};
		for (const part of [1, 2, 4]) for (const n of [8, 12, 16, 24, 32]) for (let k = 0; k < 12; k++) {
			// 2 枚だけの面は、折れた平面と区別できない
			if (n / part < 3) continue;
			const start = 6 * random();
			const us = cuts(n / part).map(x => start + 2 * Math.PI / part * x);
			const round = (r: number, z: number, nr: number, nz: number) => (u: number) => ({ x: [r * Math.cos(u), r * Math.sin(u), z] as P3, n: [nr * Math.cos(u), nr * Math.sin(u), nz] as P3 });
			const lat = cuts(Math.max(2, Math.round(n / 5))).map(x => 0.3 + 1.2 * x);
			for (const [want, patch] of [
				[2, gridPatch((u, v) => round(5, v, 1, 0)(u), us, [0, 10], random)],
				[1, gridPatch((u, v) => round(5 - 0.2 * v, v, 1, 0.2)(u), us, [0, 10], random)],
				[3, gridPatch((u, v) => round(5 * Math.sin(v), 5 * Math.cos(v), Math.sin(v), Math.cos(v))(u), us, lat, random)],
			] as [number, Patch][]) {
				const s = shapeOf(patch.soup);
				expect(freeMotions(s, [normal(Int32Array.from(s.area, (_, i) => i))]).length, `${want} ${part} ${n}`).toBe(want);
			}
		}
	});

	test('円筒・円すい・球・平面の寄せ集めで、残る動きの数と向きが、式の法線から出したものに合う', () => {
		const random = seeded(11);
		const between = (a: number, b: number) => a + (b - a) * random();
		const pick = <T>(a: T[]) => a[Math.floor(a.length * random())];
		const cuts = (from: number, length: number, n: number) => Array.from({ length: n + 1 }, (_, i) => from + length * i / n);
		for (let k = 0; k < 400; k++) {
			const n = pick([12, 16, 24, 32, 48]);
			const patches = Array.from({ length: 1 + Math.floor(4 * random()) }, () => {
				const o: P3 = random() < 0.5 ? [0, 0, pick([0, 20, 50])] : [pick([0, 30, 80]), pick([0, 15]), pick([0, 20])];
				const [r, l] = [between(2, 8), between(2, 20)];
				const kind = pick(['cylinder', 'cylinder', 'across', 'cone', 'ball', 'x', 'y', 'z', 'z']);
				const part = pick([1, 1, 2, 4]);
				const us = cuts(between(0, 6), 2 * Math.PI / part, n / part);
				const put = (x: number[]) => x.map((v, d) => v + o[d]) as P3;
				switch (kind) {
					case 'cylinder': return gridPatch((u, v) => ({ x: put([r * Math.cos(u), r * Math.sin(u), v]), n: [Math.cos(u), Math.sin(u), 0] }), us, [0, l], random);
					case 'across': return gridPatch((u, v) => ({ x: put([v, r * Math.cos(u), r * Math.sin(u)]), n: [0, Math.cos(u), Math.sin(u)] }), us, [0, l], random);
					case 'cone': return gridPatch((u, v) => ({ x: put([(r + 0.3 * v) * Math.cos(u), (r + 0.3 * v) * Math.sin(u), v]), n: [Math.cos(u), Math.sin(u), -0.3].map(c => c / Math.hypot(1, 0.3)) as P3 }), us, [0, l], random);
					case 'ball': return gridPatch((u, v) => {
						const m: P3 = [Math.sin(v) * Math.cos(u), Math.sin(v) * Math.sin(u), Math.cos(v)];
						return { x: put(m.map(c => r * c)), n: m };
					}, us, cuts(0.3, 1.2, Math.max(3, Math.round(n / 5))), random);
					default: return gridPatch((u, v) => {
						const d = 'xyz'.indexOf(kind);
						const [x, m]: P3[] = [[0, 0, 0], [0, 0, 0]];
						x[(d + 1) % 3] = u; x[(d + 2) % 3] = v; m[d] = 1;
						return { x: put(x), n: m };
					}, [0, r], [0, l], random);
				}
			});
			const { to, back } = tilt(between(0, 6), between(0, 3));
			const all = new Soup();
			const faces = patches.map(p => {
				const first = all.out.length / 9;
				all.out.push(...p.soup.map(to).out);
				return normal(Int32Array.from({ length: p.soup.out.length / 9 }, (_, i) => first + i));
			});
			const s = shapeOf(all);
			// 動きで面に垂直にずれる大きさの 2 乗。長さは 20 で割ってそろえる
			const row = (x: P3, m: P3) => [...m, ...cross(x, m).map(v => v / 20)];
			const matrix = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
			const center = [0, 1, 2].map(d => patches.flatMap(p => p.samples).reduce((sum, q, _, a) => sum + q.x[d] / a.length, 0));
			for (const { x, n: m, w } of patches.flatMap(p => p.samples)) {
				const q = row(x.map((v, d) => v - center[d]) as P3, m);
				for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) matrix[a][b] += w * q[a] * q[b];
			}
			const values = jacobiEigen(matrix).values;
			const want = values.filter(v => v < 1e-12 * Math.max(...values)).length;
			// 効きがほとんど無い動きは、どちらとも決めない
			if (values.some(v => v >= 1e-12 * Math.max(...values) && v < 1e-4 * Math.max(...values))) continue;
			const free = freeMotions(s, faces);
			expect(free.length, `${k}`).toBe(want);
			const slip = (f: FreeMotion) => {
				const [t, r, c] = [back(f.translation), back(f.rotation), back(f.center)];
				let off = 0; let size = 0;
				for (const { x, n: m, w } of patches.flatMap(p => p.samples)) {
					const v = cross(r, x.map((e, d) => e - c[d]) as P3).map((e, d) => e + t[d]);
					off += w * dot(v, m) ** 2;
					size += w * dot(v, v);
				}
				return Math.sqrt(off / size);
			};
			for (const f of free) expect(slip(f)).toBeLessThan(1e-3);
		}
	});

	test('薄い板の端面の完全固定は、どんなに薄くても止まる。垂直だけなら 3 つ動く', () => {
		for (const [l, t] of [[100, 1], [100, 0.1], [1000, 1], [1000, 0.1]]) for (const to of [(p: P3) => p, tilt().to]) {
			const s = shapeOf(box(l, 40, t).map(to));
			const end = selectFace(s, buildNeighbors(s), { tri: 0, angle: 10 });
			expect(freeMotions(s, [all(end)])).toEqual([]);
			expect(freeMotions(s, [normal(end)])).toHaveLength(3);
			// 3 つの平面を垂直だけで止めれば、薄い端面を含んでいても止まる
			expect(freeMotions(s, [normal(end), normal(Int32Array.of(4, 5)), normal(Int32Array.of(8, 9))])).toEqual([]);
		}
	});
});

test('円い穴の圧力は、合力が 0 で軸を回さず、閉じた面の圧力は合力もモーメントも 0', () => {
	const { to } = tilt();
	for (const angles of [circleAngles(8, true), circleAngles(24, true), circleAngles(64)]) {
		const soup = lever(angles);
		const s = shapeOf(soup.map(to));
		const g = buildGrid(s, chooseCellSize(s, 200), lame(E, 0.3), 400);
		const axis = to([0, 0, 1]);
		const resultant = (tris: Int32Array) => {
			const f = new Float64Array(3 * g.nodeCount);
			addTraction(s, g, tris, n => [-n[0], -n[1], -n[2]], f);
			const sum: Vec3 = [0, 0, 0]; const turn: Vec3 = [0, 0, 0];
			const m0 = 2 * g.n[0] + 1; const m1 = 2 * g.n[1] + 1;
			for (let v = 0; v < g.nodeCount; v++) {
				const k = g.nodePlace[v];
				const x = [k % m0, Math.floor(k / m0) % m1, Math.floor(k / m0 / m1)].map((c, d) => g.lo[d] + c * g.h[d] / 2) as Vec3;
				const force: Vec3 = [f[3 * v], f[3 * v + 1], f[3 * v + 2]];
				cross(x, force).forEach((c, d) => { turn[d] += c; });
				force.forEach((c, d) => { sum[d] += c; });
			}
			return { sum, turn };
		};
		const hole = facing(soup, c => Math.hypot(c[0], c[1]) < 5);
		const { area } = faceArea(s, hole);
		const one = resultant(hole);
		expect(Math.hypot(...one.sum) / area).toBeLessThan(1e-6);
		expect(Math.abs(dot(one.turn, axis)) / (5 * area)).toBeLessThan(1e-6);
		const whole = resultant(Int32Array.from(s.area, (_, i) => i));
		expect(Math.hypot(...whole.sum) / area).toBeLessThan(1e-6);
		expect(Math.hypot(...whole.turn) / (110 * area)).toBeLessThan(1e-6);
	}
}, 30_000);

describe('ピンで支えた形を解く', () => {
	const material = { ...CAE_MATERIALS.steel, nu: 0 };
	const request = (soup: Soup, model: Partial<Cae3Request['model']>): Cae3Request => ({ triangles: Float32Array.from(soup.out), model: { unit: 'mm', material, supports: [], loads: [], gravity: null, cells: 1000, ...model } });
	const pick = (soup: Soup, f: (c: P3) => boolean, angle: number) => ({ tri: trianglesWhere(soup.out, f)[0], angle });

	test('穴 1 つのてこの先を押すと、回ってしまうと知らせる', () => {
		for (const n of [24, 64, 180]) {
			const soup = lever(circleAngles(n));
			const r = runCae3(request(soup, {
				supports: [{ face: pick(soup, c => Math.hypot(c[0], c[1]) < 5, 20), fix: 'normal' }, { face: pick(soup, c => c[2] < 1e-6, 10), fix: 'normal' }],
				loads: [{ kind: 'force', face: pick(soup, c => c[0] > 109.99, 10), f: [0, -100, 0] }],
			}));
			expect(r).toMatchObject({ ok: false, code: 'free' });
			expect(r.ok ? 0 : r.motions?.length).toBe(1);
		}
	});

	test('注油穴のある穴と、側面 1 つを垂直だけで止めた板を、厚さの向きに押すと、抜けてしまうと知らせる', () => {
		const soup = cadSoup(CAD_MESHES.plateWithOilHole);
		const r = runCae3(request(soup, {
			supports: [{ face: { tri: 0, angle: 40 }, fix: 'normal' }, { face: pick(soup, c => c[1] < -19.999, 5), fix: 'normal' }],
			loads: [{ kind: 'force', face: pick(soup, c => c[2] > 9.999, 5), f: [0, 0, 1000] }],
		}));
		expect(r).toMatchObject({ ok: false, code: 'free' });
		if (r.ok || r.motions == null) throw new Error();
		expect(r.motions).toHaveLength(1);
		expect(Math.abs(r.motions[0].translation[2])).toBeCloseTo(1, 6);
	});

	test('要素よりずっと小さい面だけで支えると、解いた値が当てにならないと印を付ける', () => {
		// 底の真ん中に、1 辺 2a・高さ a の足がある箱
		const footed = (a: number) => {
			const s = new Soup();
			s.out.push(...box(20, 20, 20, [-10, -10, a]).out.filter((_, i) => i < 9 * 8 || i >= 9 * 10));
			s.out.push(...box(2 * a, 2 * a, a, [-a, -a, 0]).out.slice(0, 9 * 10));
			const ring = (r: number): P3[] => [[-r, -r, a], [r, -r, a], [r, r, a], [-r, r, a]];
			for (let i = 0; i < 4; i++) s.quad(ring(10)[(i + 1) % 4], ring(10)[i], ring(a)[i], ring(a)[(i + 1) % 4]);
			return s;
		};
		for (const [a, weak] of [[0.02, true], [3, false]] as const) {
			const soup = footed(a);
			const r = runCae3(request(soup, {
				cells: 300,
				supports: [{ face: pick(soup, c => c[2] < 1e-9, 5), fix: 'normal' }, { face: pick(soup, c => c[0] < -9.999, 5), fix: 'normal' }, { face: pick(soup, c => c[1] < -9.999, 5), fix: 'normal' }],
				loads: [{ kind: 'force', face: pick(soup, c => c[2] > 20, 5), f: [0, 0, -100] }],
			}));
			if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 300));
			expect(r.solution.weak).toBe(weak);
		}
	}, 30_000);

	test('φ20 の塊を φ0.2 の足で完全固定すると印を付ける。ふつうの片持ちには付けない', () => {
		const foot = turned([[0.1, 0], [0.1, 0.1], [10, 0.1], [10, 20.1]], circleAngles(24));
		const solve = (soup: Soup, base: (c: P3) => boolean, end: (c: P3) => boolean, f: Vec3) => {
			const r = runCae3(request(soup, { material: CAE_MATERIALS.steel, cells: 700, supports: [{ face: pick(soup, base, 5), fix: 'all' }], loads: [{ kind: 'force', face: pick(soup, end, 5), f }] }));
			if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 300));
			return r.solution.weak;
		};
		expect(solve(foot, c => c[2] < 1e-6, c => c[2] > 20, [100, 0, 0])).toBe(true);
		for (const l of [2, 20, 200]) expect(solve(box(l, 10, 10), c => c[0] < 1e-6, c => c[0] > l - 1e-6, [0, 0, -100]), `${l}`).toBe(false);
	}, 60_000);

	test('支えの面に直接かけた圧力は、支えが受けても印を付けない', () => {
		const cube = box(20, 20, 20);
		const three = [0, 1, 2].map(d => ({ face: pick(cube, c => c[d] < 1e-6, 5), fix: 'normal' as const }));
		const arm = lever(circleAngles(24));
		const hole = pick(arm, c => Math.hypot(c[0], c[1]) < 5, 20);
		const rest = [(c: P3) => c[2] < 1e-6, (c: P3) => c[0] > 109.99, (c: P3) => c[1] < -9.999].map(f => ({ face: pick(arm, f, 5), fix: 'normal' as const }));
		for (const [soup, model] of [
			[cube, { supports: three, loads: [{ kind: 'pressure', face: three[2].face, p: 10 }] }],
			[cube, { supports: [{ ...three[2], fix: 'all' }], loads: [{ kind: 'pressure', face: three[2].face, p: 10 }] }],
			[cube, { supports: three, loads: [{ kind: 'pressure', face: three[2].face, p: -5 }, { kind: 'force', face: pick(cube, c => c[2] > 19.99, 5), f: [0, 0, -2000] }] }],
			[arm, { supports: [{ face: hole, fix: 'normal' }, ...rest], loads: [{ kind: 'pressure', face: hole, p: 50 }] }],
		] as [Soup, Partial<Cae3Request['model']>][]) {
			const r = runCae3(request(soup, { cells: 400, ...model }));
			if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 300));
			expect(r.solution.weak).toBe(false);
			expect(r.solution.imbalance).toBeLessThan(1e-3);
		}
	}, 60_000);

	test('小数 3 桁の STL で、六角の軸は解けて、同じ軸の軸受 2 つの軸は回ってしまうと知らせる', () => {
		const { to } = tilt();
		const write = (p: P3) => to(p).map(x => Number((x + 20).toFixed(3))) as P3;
		const hex = prism(polygon(6, 10), 30);
		const solved = runCae3({
			...request(hex, { cells: 300, supports: [{ face: pick(hex, c => c[2] > 0.1 && c[2] < 29.9, 62), fix: 'normal' }, { face: pick(hex, c => c[2] < 1e-3, 5), fix: 'normal' }], loads: [{ kind: 'force', face: pick(hex, c => c[2] > 29.99, 5), f: to([0, 0, -1000]) }] }),
			triangles: Float32Array.from(hex.map(write).out),
		});
		expect(solved.ok).toBe(true);
		for (const n of [12, 16, 24, 32]) for (const uneven of [false, true]) {
			const shaft = turned([[5, 0], [5, 10], [4, 10], [4, 25], [6, 25], [6, 30], [4, 30], [4, 50], [5, 50], [5, 60]], circleAngles(n, uneven));
			const band = (from: number) => ({ face: pick(shaft, c => Math.hypot(c[0], c[1]) > 4.5 && c[2] > from + 0.1 && c[2] < from + 9.9, 50), fix: 'normal' as const });
			const r = runCae3({
				...request(shaft, { cells: 300, supports: [band(0), band(50), { face: pick(shaft, c => c[2] < 1e-6, 5), fix: 'normal' }], loads: [{ kind: 'force', face: pick(shaft, c => Math.hypot(c[0], c[1]) > 5.3 && c[2] > 25.1 && c[2] < 29.9, 5), f: to([0, 100, 0]) }] }),
				triangles: Float32Array.from(shaft.map(write).out),
			});
			expect(r).toMatchObject({ ok: false, code: 'free' });
			expect(r.ok ? 0 : r.motions?.length).toBe(1);
		}
	}, 60_000);

	test('ピン 2 つのはりは、分割の数によらず、単純支持のはりの理論に合う（たわみ 1%、曲げ応力 2%）', () => {
		const [L, F, t, h] = [100, 100, 5, 16];
		const [I, A, w] = [t * h ** 3 / 12, t * h, F / L];
		// 両端の 8 mm の張り出しの荷重は、真ん中を持ち上げる側に効く
		const theory = 5 * w * L ** 4 / (384 * E * I) + w * L * L / (8 * (5 / 6) * (E / 2) * A) - w * 8 * 8 / 2 * L * L / (8 * E * I);
		const bend = (w * L * L / 8 - w * 8 * 8 / 2) * (h / 2) / I;
		const single = (x: number) => x;
		for (const [n, uneven, tilted, write] of [
			[24, false, false, single], [24, true, true, single], [64, false, false, single], [180, false, false, single],
			// 桁を丸めた STL。平らな面の細い三角形の傾きが、面に沿った動きを止めないこと
			[24, true, true, WRITTEN.小数3桁], [64, false, true, WRITTEN.小数3桁], [24, false, true, WRITTEN.有効6桁],
		] as const) {
			const { to, back } = tilted ? tilt() : { to: (p: P3) => p, back: (p: P3) => p };
			const soup = twoPinBeam(circleAngles(n, uneven));
			// 丸めるものは原点から離す（面に沿った丸めの誤差が、そろって消えないように）
			const shift = write === single ? 0 : 20;
			const at = (p: P3) => to(p).map(x => x + shift) as P3;
			const r = runCae3(request(soup.map(p => at(p).map(write) as P3), {
				supports: [...[0, 100].map(x => ({ face: pick(soup, c => Math.hypot(c[0] - x, c[1]) < 3, 40), fix: 'normal' as const })), { face: pick(soup, c => c[2] < 1e-6, 10), fix: 'normal' }],
				loads: [{ kind: 'force', face: pick(soup, c => c[1] > 7.999, 10), f: to([0, -F * (L + 16) / L, 0]) as Vec3 }],
			}));
			if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 300));
			expect(r.stop).toBeNull();
			const s = r.solution;
			const out = new Float64Array(9);
			expect(fieldAt(s.grid, s.u, s.field, at([50, 0, 2.5]), out)).toBe(true);
			const ratio = -back([out[6], out[7], out[8]])[1] / theory;
			fieldAt(s.grid, s.u, s.field, at([50, -8, 2.5]), out, to([0, 1, 0]));
			const x = to([1, 0, 0]);
			const stress = x[0] ** 2 * out[0] + x[1] ** 2 * out[1] + x[2] ** 2 * out[2] + 2 * (x[0] * x[1] * out[3] + x[1] * x[2] * out[4] + x[0] * x[2] * out[5]);
			if (process.env.CAE3_TABLE != null) process.stdout.write(`ピン 2 つのはり n=${n}${uneven ? ' 不ぞろい' : ''}${tilted ? ' 斜め' : ''}: たわみ/理論 ${ratio.toFixed(4)} 曲げ応力/理論 ${(stress / bend).toFixed(4)} つり合い ${s.imbalance.toExponential(1)}\n`);
			expect(Math.abs(ratio - 1)).toBeLessThan(0.01);
			expect(Math.abs(stress / bend - 1)).toBeLessThan(0.02);
			expect(s.imbalance).toBeLessThan(1e-3);
		}
	}, 180_000);

	test('球の外面を垂直だけで止めた内圧は、外面が動かない厚肉球の理論に 1% で合う', () => {
		const [a, b, p, nu, n] = [10, 20, 50, 0.3, 12];
		const soup = hollowSphere(a, b, n);
		const r = runCae3(request(soup, {
			material: { ...material, nu }, cells: 800,
			supports: [...[0, 1, 2].map(d => ({ face: pick(soup, c => Math.abs(c[d]) < 1e-9, 10), fix: 'normal' as const })), { face: { tri: n * n + 3, angle: 30 }, fix: 'normal' }],
			loads: [{ kind: 'pressure', face: { tri: 5, angle: 30 }, p }],
		}));
		if (!r.ok) throw new Error(r.code);
		const [K, G] = [E / (3 * (1 - 2 * nu)), E / (2 * (1 + nu))];
		const theory = p / (3 * K + 4 * G * b ** 3 / a ** 3) * (b ** 3 / a ** 2 - a);
		const out = new Float64Array(9);
		let mean = 0;
		for (let t = 0; t < n * n; t++) {
			const c = [0, 1, 2].map(d => (soup.out[9 * t + d] + soup.out[9 * t + 3 + d] + soup.out[9 * t + 6 + d]) / 3) as P3;
			const dir = c.map(v => v / Math.hypot(...c)) as P3;
			fieldAt(r.solution.grid, r.solution.u, r.solution.field, c, out, dir);
			mean += dot(out.subarray(6), dir) / (n * n);
		}
		expect(Math.abs(mean / theory - 1)).toBeLessThan(0.01);
	}, 30_000);
});

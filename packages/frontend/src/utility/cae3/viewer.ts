/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の形と結果を three.js で描く（Mech-Misskey で追加）。
// three.js は大きいので、MkMechCae3View.vue が図を出すときだけ、このファイルごと動的 import する。
// 描き直すのは、操作したとき・中身か大きさが変わったときだけ

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { caeRgb } from '@/utility/cae-color.js';
import type { Cae3Arrow } from '@/utility/cae3/faces.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import type { Cae3Section, Cae3Surface } from '@/utility/cae3/view.js';

export type Cae3MarkKind = 'support' | 'load' | 'pick' | 'problem';

/** 色を付ける面。後ろのものが前のものの上に塗られる */
export type Cae3Mark = { kind: Cae3MarkKind; tris: ArrayLike<number> };

/** テーマの色（CSS の値） */
export type Cae3Colors = { fg: string; panel: string } & Record<Cae3MarkKind, string>;

export type Cae3Scene = {
	marks: Cae3Mark[];
	arrows: Cae3Arrow[];
	/** 困った所の印 [mm] */
	points: Vec3[];
};

export type Cae3ResultScene = {
	surface: Cae3Surface;
	values: Float32Array;
	range: [number, number];
	/** 変形の倍率 */
	scale: number;
	/** 値が最大の頂点 */
	peak: number | null;
	/** 断面。normal の側を取り除いて、切り口を描く */
	cut: { point: Vec3; normal: Vec3; section: Cae3Section | null; values: Float32Array | null } | null;
};

export type Cae3Viewer = {
	setShape(shape: Cae3Shape, edges: Float32Array): void;
	setScene(scene: Cae3Scene): void;
	/** 結果を描く。null なら形に戻す */
	setResult(result: Cae3ResultScene | null): void;
	setColors(colors: Cae3Colors): void;
	reset(): void;
	/** 視点を回す [rad]。azimuth は Z まわり、polar は見下ろす角（正で上から） */
	rotate(azimuth: number, polar: number): void;
	zoom(factor: number): void;
	/** 物から目へ向かう向きと、画面の上の向き */
	view(): { dir: Vec3; up: Vec3 };
	look(dir: Vec3): void;
	dispose(): void;
};

/** 始めの向き（手前の右上から） */
const HOME = new THREE.Vector3(1.8, -2.4, 1.6).normalize();
/** 押したとみなす、指やマウスの動きの上限 [px] */
const TAP = { mouse: 5, touch: 12 } as const;
/** 稜線を多く描きすぎないための、線の数の上限 */
const MAX_EDGES = 400_000;

export function createCae3Viewer(canvas: HTMLCanvasElement, container: HTMLElement, first: Cae3Colors, on: {
	/** 面を押した。shape の三角形の番号。何も無い所なら null */
	pick: (tri: number | null) => void;
	/** WebGL の文脈が失われた */
	lost: () => void;
}): Cae3Viewer {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.localClippingEnabled = true;

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
	camera.up.set(0, 0, 1);
	// 正面を向いた面で、色がカラーバーと同じになる明るさにする
	scene.add(new THREE.AmbientLight(0xffffff, 0.72 * Math.PI));
	const light = new THREE.DirectionalLight(0xffffff, 0.28 * Math.PI);
	// 目の位置から見ている向きに当てる（形の大きさや、図をずらしたことで、当たる向きが変わらないように）
	light.position.set(0, 0, 0);
	light.target.position.set(0, 0, -1);
	camera.add(light, light.target);
	scene.add(camera);

	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = false;
	// 縦のスワイプは、ページのスクロールに残す
	canvas.style.touchAction = 'pan-y';

	let colors = first;
	let radius = 1;
	/** 形の真ん中。単精度の桁を落とさないよう、ここを原点にして描く */
	let center: Vec3 = [0, 0, 0];
	let shape: Cae3Shape | null = null;
	let content: Cae3Scene = { marks: [], arrows: [], points: [] };
	let result: Cae3ResultScene | null = null;

	//#region 部品

	const bodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
	const edgeMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
	const colorMap = contourTexture();
	const resultMaterial = new THREE.MeshLambertMaterial({ map: colorMap, flatShading: true, side: THREE.DoubleSide });
	const arrowMaterial = new THREE.MeshBasicMaterial();
	const ring = ringTexture();
	const ringMaterial = new THREE.PointsMaterial({ map: ring, size: 16, sizeAttenuation: false, transparent: true, depthTest: false });
	const problemMaterial = new THREE.PointsMaterial({ map: ring, size: 16, sizeAttenuation: false, transparent: true, depthTest: false });
	const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.75, 8).translate(0, 0.375, 0);
	const head = new THREE.ConeGeometry(0.045, 0.25, 12).translate(0, 0.875, 0);

	const body = new THREE.Mesh(new THREE.BufferGeometry(), bodyMaterial);
	const edges = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMaterial);
	const arrows = new THREE.Group();
	const problems = new THREE.Points(new THREE.BufferGeometry(), problemMaterial);
	const setup = new THREE.Group();
	setup.add(body, edges, arrows, problems);
	const contour = new THREE.Mesh(new THREE.BufferGeometry(), resultMaterial);
	const peak = new THREE.Points(new THREE.BufferGeometry(), ringMaterial);
	const solved = new THREE.Group();
	solved.add(contour, peak);
	/** 切り口 */
	let slab: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
	scene.add(setup, solved);
	for (const o of [problems, peak]) o.renderOrder = 1;

	//#endregion

	const render = () => renderer.render(scene, camera);

	function setGeometry(target: { geometry: THREE.BufferGeometry }, positions: Float32Array): THREE.BufferGeometry {
		target.geometry.dispose();
		target.geometry = new THREE.BufferGeometry();
		target.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		return target.geometry;
	}

	/** 位置の列を、形の真ん中が原点の座標にする */
	function local(p: ArrayLike<number>): Float32Array {
		return new Float32Array(p.length).map((_, i) => p[i] - center[i % 3]);
	}

	/** 三角形の頂点ごとの色。形が変わるまで同じ配列を使い、印の付いた所だけを塗り替える */
	let painted = new THREE.BufferAttribute(new Uint8Array(0), 3, true);
	/** いま塗ってある印 */
	let marked: Cae3Mark[] = [];
	const palette: Record<'body' | Cae3MarkKind, number[]> = { body: [], support: [], load: [], pick: [], problem: [] };

	function fill(tris: ArrayLike<number>, color: number[]): void {
		for (let i = 0; i < tris.length; i++) for (let j = 0; j < 9; j++) painted.array[9 * tris[i] + j] = color[j % 3];
	}

	function paintMarks(): void {
		const marks = content.marks;
		if (marks.length === marked.length && marks.every((m, i) => m.kind === marked[i].kind && m.tris === marked[i].tris)) return;
		for (const m of marked) fill(m.tris, palette.body);
		for (const m of marks) fill(m.tris, palette[m.kind]);
		marked = marks;
		painted.needsUpdate = true;
	}

	/** テーマの色を決め直して、全部を塗る */
	function paint(): void {
		const c = {
			body: parseColor(colors.panel, 0xffffff).lerp(parseColor(colors.fg, 0x888888), 0.4),
			support: parseColor(colors.support, 0x444444), load: parseColor(colors.load, 0x86b300),
			pick: parseColor(colors.pick, 0xeecc44), problem: parseColor(colors.problem, 0xec4137),
		};
		edgeMaterial.color = parseColor(colors.fg, 0x888888);
		ringMaterial.color = parseColor(colors.fg, 0x888888);
		problemMaterial.color = c.problem;
		arrowMaterial.color = c.load;
		for (const k of ['body', 'support', 'load', 'pick', 'problem'] as const) palette[k] = [c[k].r, c[k].g, c[k].b].map(x => Math.round(255 * x));
		if (shape == null) return;
		for (let i = 0; i < painted.array.length; i++) painted.array[i] = palette.body[i % 3];
		painted.needsUpdate = true;
		marked = [];
		paintMarks();
	}

	function placeArrows(): void {
		arrows.clear();
		const size = 0.45 * radius;
		const up = new THREE.Vector3(0, 1, 0);
		for (const a of content.arrows) {
			const dir = new THREE.Vector3(...a.dir);
			const g = new THREE.Group();
			g.add(new THREE.Mesh(shaft, arrowMaterial), new THREE.Mesh(head, arrowMaterial));
			g.quaternion.setFromUnitVectors(up, dir);
			g.position.set(a.at[0] - center[0], a.at[1] - center[1], a.at[2] - center[2]);
			if (a.push) g.position.addScaledVector(dir, -size);
			g.scale.setScalar(size);
			arrows.add(g);
		}
	}

	function dropSlab(): void {
		if (slab == null) return;
		solved.remove(slab);
		slab.geometry.dispose();
		slab.material.map?.dispose();
		slab.material.dispose();
		slab = null;
	}

	/** いま描いてある表面。断面の位置だけが変わったときは、作り直さない */
	let drawn: Cae3ResultScene | null = null;

	function placeResult(): void {
		const last = drawn;
		drawn = result;
		dropSlab();
		setup.visible = result == null;
		solved.visible = result != null;
		if (result == null) {
			setGeometry(contour, new Float32Array(0));
			return;
		}
		const { range, cut } = result;
		if (last == null || last.surface !== result.surface || last.values !== result.values || last.range !== range || last.scale !== result.scale || last.peak !== result.peak) placeSurface(result);
		const n = cut == null ? null : new THREE.Vector3(...cut.normal);
		resultMaterial.clippingPlanes = cut == null || n == null ? [] : [new THREE.Plane(n.clone().negate(), n.x * (cut.point[0] - center[0]) + n.y * (cut.point[1] - center[1]) + n.z * (cut.point[2] - center[2]))];
		if (cut?.section != null && cut.values != null) solved.add(slab = buildSlab(cut.section, cut.values, range, center));
	}

	function placeSurface({ surface, values, range, scale, peak: at }: Cae3ResultScene): void {
		const p = new Float32Array(surface.position.length).map((_, i) => surface.position[i] - center[i % 3] + scale * surface.disp[i]);
		const uv = new Float32Array(2 * values.length);
		for (let i = 0; i < values.length; i++) {
			uv[2 * i] = mapCoordinate(values[i], range);
			uv[2 * i + 1] = 0.5;
		}
		const g = setGeometry(contour, p);
		g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
		g.setIndex(new THREE.BufferAttribute(surface.index, 1));
		peak.visible = at != null;
		if (at != null) setGeometry(peak, p.slice(3 * at, 3 * at + 3));
	}

	//#region 視点

	function look(dir: THREE.Vector3): void {
		camera.position.copy(dir).multiplyScalar(3.4 * radius);
		controls.target.set(0, 0, 0);
		controls.update();
	}

	const spherical = new THREE.Spherical();
	const toYUp = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
	const toZUp = toYUp.clone().invert();
	const move = (change: () => void) => {
		const offset = camera.position.clone().sub(controls.target).applyQuaternion(toYUp);
		spherical.setFromVector3(offset);
		change();
		spherical.makeSafe();
		spherical.radius = Math.min(controls.maxDistance, Math.max(controls.minDistance, spherical.radius));
		camera.position.copy(controls.target).add(offset.setFromSpherical(spherical).applyQuaternion(toZUp));
		controls.update();
		render();
	};

	//#endregion

	//#region 押して選ぶ。回したとき・2 本の指のとき・スクロールになったときは選ばない

	const down = new Set<number>();
	let tap: { id: number; x: number; y: number } | null = null;
	const raycaster = new THREE.Raycaster();

	const onDown = (ev: PointerEvent) => {
		// 1 本目の指なら、前に離したことが届かなかった分を忘れる
		if (ev.isPrimary) down.clear();
		down.add(ev.pointerId);
		tap = down.size === 1 && ev.button === 0 ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY } : null;
	};
	const onMove = (ev: PointerEvent) => {
		if (tap?.id === ev.pointerId && Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y) > (ev.pointerType === 'mouse' ? TAP.mouse : TAP.touch)) tap = null;
	};
	const onUp = (ev: PointerEvent) => {
		const hit = tap?.id === ev.pointerId;
		down.delete(ev.pointerId);
		if (!hit) return;
		tap = null;
		if (result != null || shape == null) return;
		const rect = canvas.getBoundingClientRect();
		camera.updateMatrixWorld();
		raycaster.setFromCamera(new THREE.Vector2((ev.clientX - rect.left) / rect.width * 2 - 1, 1 - (ev.clientY - rect.top) / rect.height * 2), camera);
		on.pick(raycaster.intersectObject(body, false).at(0)?.faceIndex ?? null);
	};
	const onCancel = (ev: PointerEvent) => {
		down.delete(ev.pointerId);
		tap = null;
	};
	canvas.addEventListener('pointerdown', onDown);
	window.addEventListener('pointermove', onMove);
	window.addEventListener('pointerup', onUp);
	window.addEventListener('pointercancel', onCancel);

	/** ホイールは、図を選んでいるときだけ拡大に使う（ページのスクロールを止めない） */
	const onWheel = (ev: WheelEvent) => {
		if (window.document.activeElement !== canvas && !ev.ctrlKey) ev.stopPropagation();
	};
	container.addEventListener('wheel', onWheel, { capture: true, passive: true });

	const onLost = (ev: Event) => {
		ev.preventDefault();
		on.lost();
	};
	canvas.addEventListener('webglcontextlost', onLost);

	//#endregion

	controls.addEventListener('change', render);
	const resize = () => {
		const width = Math.max(1, container.clientWidth);
		const height = Math.max(1, container.clientHeight);
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		render();
	};
	const observer = new ResizeObserver(resize);
	observer.observe(container);
	paint();
	look(HOME);
	resize();

	return {
		setShape(next, lines) {
			shape = next;
			result = null;
			center = next.lo.map((v, d) => (v + next.hi[d]) / 2) as Vec3;
			radius = Math.max(1e-9, Math.hypot(...next.hi.map((v, d) => v - next.lo[d])) / 2);
			const p = new Float32Array(3 * next.tri.length);
			for (let i = 0; i < next.tri.length; i++) for (let d = 0; d < 3; d++) p[3 * i + d] = next.vertices[3 * next.tri[i] + d] - center[d];
			painted = new THREE.BufferAttribute(new Uint8Array(9 * next.area.length), 3, true);
			setGeometry(body, p).setAttribute('color', painted);
			setGeometry(edges, local(lines.length > 6 * MAX_EDGES ? lines.subarray(0, 0) : lines));
			camera.near = radius / 100;
			camera.far = radius * 100;
			camera.updateProjectionMatrix();
			controls.minDistance = radius * 0.2;
			controls.maxDistance = radius * 20;
			content = { marks: [], arrows: [], points: [] };
			placeArrows();
			setGeometry(problems, new Float32Array(0));
			placeResult();
			paint();
			look(HOME);
			render();
		},
		setScene(next) {
			content = next;
			placeArrows();
			setGeometry(problems, local(next.points.flat()));
			paintMarks();
			render();
		},
		setResult(next) {
			result = next;
			placeResult();
			render();
		},
		setColors(next) {
			colors = next;
			paint();
			render();
		},
		reset() {
			look(HOME);
			render();
		},
		rotate: (azimuth, polar) => move(() => {
			spherical.theta += azimuth;
			spherical.phi -= polar;
		}),
		zoom: factor => move(() => { spherical.radius *= factor; }),
		view() {
			camera.updateMatrixWorld();
			const dir = camera.position.clone().sub(controls.target).normalize();
			const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
			return { dir: dir.toArray() as Vec3, up: up.toArray() as Vec3 };
		},
		look(dir) {
			look(new THREE.Vector3(...dir).normalize());
			render();
		},
		dispose() {
			canvas.removeEventListener('webglcontextlost', onLost);
			canvas.removeEventListener('pointerdown', onDown);
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onCancel);
			container.removeEventListener('wheel', onWheel, { capture: true });
			observer.disconnect();
			controls.removeEventListener('change', render);
			controls.dispose();
			dropSlab();
			for (const g of [body.geometry, edges.geometry, problems.geometry, contour.geometry, peak.geometry, shaft, head]) g.dispose();
			for (const m of [bodyMaterial, edgeMaterial, resultMaterial, arrowMaterial, ringMaterial, problemMaterial]) m.dispose();
			for (const t of [colorMap, ring]) t.dispose();
			renderer.dispose();
			// WebGL の文脈はブラウザごとに数に限りがあるので、閉じたらすぐ返す
			renderer.forceContextLoss();
		},
	};
}

const MAP_SIZE = 256;

/** 値を、配色の帯の座標にする */
function mapCoordinate(v: number, [lo, hi]: [number, number]): number {
	const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
	return (0.5 + t * (MAP_SIZE - 1)) / MAP_SIZE;
}

/** 値の配色の帯 */
function contourTexture(): THREE.DataTexture {
	const data = new Uint8Array(4 * MAP_SIZE);
	for (let i = 0; i < MAP_SIZE; i++) data.set([...caeRgb(i / (MAP_SIZE - 1)), 255], 4 * i);
	const t = new THREE.DataTexture(data, MAP_SIZE, 1);
	t.colorSpace = THREE.SRGBColorSpace;
	t.minFilter = t.magFilter = THREE.LinearFilter;
	t.needsUpdate = true;
	return t;
}

/** 印に使う丸い輪 */
function ringTexture(): THREE.DataTexture {
	const n = 64;
	const data = new Uint8Array(4 * n * n);
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
		const r = Math.hypot(i + 0.5 - n / 2, j + 0.5 - n / 2);
		const a = Math.max(0, Math.min(1, 5 - Math.abs(r - 25)));
		data.set([255, 255, 255, Math.round(255 * a)], 4 * (i + n * j));
	}
	const t = new THREE.DataTexture(data, n, n);
	t.minFilter = t.magFilter = THREE.LinearFilter;
	t.needsUpdate = true;
	return t;
}

/** 切り口の長方形。形の外（NaN）は透明にする */
function buildSlab(s: Cae3Section, values: Float32Array, range: [number, number], center: Vec3): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
	const data = new Uint8Array(4 * s.nu * s.nv);
	for (let i = 0; i < values.length; i++) {
		if (!Number.isNaN(values[i])) data.set([...caeRgb((values[i] - range[0]) / (range[1] - range[0])), 255], 4 * i);
	}
	const map = new THREE.DataTexture(data, s.nu, s.nv);
	map.colorSpace = THREE.SRGBColorSpace;
	map.needsUpdate = true;
	// 点は画素の真ん中なので、半画素ずつ外へ広げる
	const corner = (i: number, j: number) => s.origin.map((v, d) => v + (i - 0.5) * s.du[d] + (j - 0.5) * s.dv[d] - center[d]);
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from([corner(0, 0), corner(s.nu, 0), corner(s.nu, s.nv), corner(0, s.nv)].flat()), 3));
	g.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1]), 2));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.5 }));
}

function parseColor(css: string, fallback: number): THREE.Color {
	const c = new THREE.Color(fallback);
	const trimmed = css.trim();
	// three.js の setStyle が読める形（#rgb・#rrggbb・rgb()・hsl()）だけ使う
	if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) || /^(rgb|hsl)a?\(/i.test(trimmed)) c.setStyle(trimmed);
	return c;
}

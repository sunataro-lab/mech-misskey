/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造を three.js で描く（Mech-Misskey で追加）。
// three.js は大きいので、MkMediaCif.vue が「3D で見る」を押されたときだけ、このファイルごと動的 import する。
// カメラ・光・操作・片付けは stl-viewer.ts と同じにする

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CrystalModel } from '@/utility/cif.js';
import type { MeshViewer } from '@/utility/stl-viewer.js';

/** ball 球と棒 / space 空間充填（共有結合半径の大きさの球） */
export type CrystalStyle = 'ball' | 'space';

export type CrystalViewer = MeshViewer & {
	/** 描くものを入れ替える（繰り返しを変えたとき）。視点は最初の位置に戻る */
	setModel(model: CrystalModel): void;
	setStyle(style: CrystalStyle): void;
	/** 単位胞の枠の色 */
	setFrameColor(color: string): void;
};

/** 球と棒のときの、共有結合半径に対する球の大きさ */
const BALL_SCALE = 0.4;
/** 球と棒のときの球の半径の下限 [Å]（棒より細くならないように） */
const BALL_MIN = 0.2;
const STICK_RADIUS = 0.1;
/** 半径が表に無い元素の球の半径 [Å] */
const UNKNOWN_RADIUS = 1;
/** a・b・c の矢印の色 */
const AXES = [['a', '#e05050'], ['b', '#3fa34d'], ['c', '#4a7de0']] as const;

type Vec3 = readonly [number, number, number];

export function ballRadius(radius: number | null, style: CrystalStyle): number {
	const r = radius ?? UNKNOWN_RADIUS;
	return style === 'space' ? r : Math.max(BALL_MIN, r * BALL_SCALE);
}

/** 球と円柱の細かさ。数が多いときは粗くする（三角形の合計を 100 万くらいまでに抑える） */
export function crystalDetail(atoms: number): { sphere: [number, number]; stick: number } {
	if (atoms <= 400) return { sphere: [32, 20], stick: 12 };
	if (atoms <= 1500) return { sphere: [20, 12], stick: 8 };
	return { sphere: [12, 8], stick: 6 };
}

/** 単位胞の枠（格子線）の端点。n 個ずつ並べたときは、間の線も引く */
export function latticeLines(axes: readonly [Vec3, Vec3, Vec3], n: number): number[] {
	const out: number[] = [];
	const push = (i: number, j: number, k: number) => {
		for (let q = 0; q < 3; q++) out.push(axes[0][q] * i + axes[1][q] * j + axes[2][q] * k);
	};
	for (let i = 0; i <= n; i++) {
		for (let j = 0; j <= n; j++) {
			push(0, i, j); push(n, i, j);
			push(i, 0, j); push(i, n, j);
			push(i, j, 0); push(i, j, n);
		}
	}
	return out;
}

/** 矢印の先の文字 */
function labelSprite(text: string, color: string): THREE.Sprite {
	const canvas = window.document.createElement('canvas');
	canvas.width = canvas.height = 64;
	const ctx = canvas.getContext('2d');
	if (ctx != null) {
		ctx.font = 'italic bold 52px serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = color;
		ctx.fillText(text, 32, 30);
	}
	const map = new THREE.CanvasTexture(canvas);
	map.colorSpace = THREE.SRGBColorSpace;
	// 原子に隠れても読めるように、いつも手前に描く
	return new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true }));
}

export function createCrystalViewer(canvas: HTMLCanvasElement, container: HTMLElement, first: CrystalModel, frameColor: string): CrystalViewer {
	const scene = new THREE.Scene();
	scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.0));
	const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
	camera.up.set(0, 0, 1);
	// 光はカメラと一緒に動かす（どこから見ても手前が明るい）
	const light = new THREE.DirectionalLight(0xffffff, 2.2);
	light.position.set(1, 1, 2);
	camera.add(light);
	scene.add(camera);

	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = false;
	const render = () => renderer.render(scene, camera);

	const material = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.05, roughness: 0.5 });
	const frameMaterial = new THREE.LineBasicMaterial({ color: safeColor(frameColor), transparent: true, opacity: 0.6 });

	let model = first;
	let style: CrystalStyle = 'ball';
	/** いま描いているもの。描き直すときに丸ごと捨てる */
	let group = new THREE.Group();

	const disposeGroup = () => {
		scene.remove(group);
		group.traverse((obj) => {
			if (obj instanceof THREE.InstancedMesh) obj.dispose();
			if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) obj.geometry.dispose();
			if (obj instanceof THREE.Mesh && obj.material !== material) obj.material.dispose();
			if (obj instanceof THREE.Sprite) {
				obj.material.map?.dispose();
				obj.material.dispose();
			}
		});
	};

	/** 描くものを作り、真ん中から端までの長さを返す */
	const build = (): number => {
		disposeGroup();
		group = new THREE.Group();
		const { axes, positions, elementIndex, bonds, elements, repeat } = model;
		const count = elementIndex.length;
		const detail = crystalDetail(count);
		const colors = elements.map(e => new THREE.Color(e.color));
		const radii = elements.map(e => ballRadius(e.radius, style));
		const vectors = axes.map(v => new THREE.Vector3(...v));
		const center = vectors.reduce((sum, v) => sum.addScaledVector(v, repeat / 2), new THREE.Vector3());

		const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, ...detail.sphere), material, count);
		const matrix = new THREE.Matrix4();
		const at = (i: number) => new THREE.Vector3().fromArray(positions, i * 3);
		let extent = 0;
		for (let i = 0; i < count; i++) {
			const r = radii[elementIndex[i]];
			const p = at(i);
			extent = Math.max(extent, p.distanceTo(center) + r);
			balls.setMatrixAt(i, matrix.makeScale(r, r, r).setPosition(p));
			balls.setColorAt(i, colors[elementIndex[i]]);
		}
		group.add(balls);

		if (style === 'ball' && bonds.length > 0) {
			// 1 本を真ん中で分け、それぞれ近いほうの元素の色にする
			const geometry = new THREE.CylinderGeometry(STICK_RADIUS, STICK_RADIUS, 1, detail.stick, 1, true);
			const sticks = new THREE.InstancedMesh(geometry, material, bonds.length);
			const up = new THREE.Vector3(0, 1, 0);
			const turn = new THREE.Quaternion();
			const scale = new THREE.Vector3(1, 1, 1);
			for (let k = 0; k < bonds.length; k += 2) {
				const from = at(bonds[k]);
				const step = at(bonds[k + 1]).sub(from);
				scale.y = step.length() / 2;
				turn.setFromUnitVectors(up, step.clone().normalize());
				for (const side of [0, 1]) {
					sticks.setMatrixAt(k + side, matrix.compose(from.clone().addScaledVector(step, side === 0 ? 0.25 : 0.75), turn, scale));
					sticks.setColorAt(k + side, colors[elementIndex[bonds[k + side]]]);
				}
			}
			group.add(sticks);
		}

		const frame = new THREE.BufferGeometry();
		frame.setAttribute('position', new THREE.Float32BufferAttribute(latticeLines(axes, repeat), 3));
		group.add(new THREE.LineSegments(frame, frameMaterial));
		for (const [i, j, k] of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [1, 1, 1]]) {
			const corner = new THREE.Vector3().addScaledVector(vectors[0], i * repeat).addScaledVector(vectors[1], j * repeat).addScaledVector(vectors[2], k * repeat);
			extent = Math.max(extent, corner.distanceTo(center));
		}

		// 矢印は、反対の端の原子より外まで伸ばす
		const size = extent * 0.02;
		const beyond = Math.max(...radii) + extent * 0.08;
		for (const [i, [name, color]] of AXES.entries()) {
			const direction = vectors[i].clone().normalize();
			const length = vectors[i].length() * repeat + beyond;
			const paint = new THREE.MeshStandardMaterial({ color, metalness: 0, roughness: 0.7 });
			const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
			const shaft = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.35, size * 0.35, length, 8), paint);
			shaft.quaternion.copy(turn);
			shaft.position.copy(direction).multiplyScalar(length / 2);
			const head = new THREE.Mesh(new THREE.ConeGeometry(size, size * 3, 12), paint);
			head.quaternion.copy(turn);
			head.position.copy(direction).multiplyScalar(length + size * 1.5);
			const label = labelSprite(name, color);
			label.position.copy(direction).multiplyScalar(length + size * 5.5);
			label.scale.setScalar(extent * 0.16);
			group.add(shaft, head, label);
		}
		group.position.copy(center).negate();
		scene.add(group);
		return extent;
	};

	/** 視点を最初の位置に置く。矢印と文字が外へ出る分だけ、少し離れる */
	const place = (extent: number) => {
		const radius = extent * 1.25;
		camera.near = radius / 100;
		camera.far = radius * 100;
		camera.updateProjectionMatrix();
		camera.position.set(radius * 1.8, -radius * 2.4, radius * 1.6);
		controls.target.set(0, 0, 0);
		controls.minDistance = radius * 0.2;
		controls.maxDistance = radius * 20;
		controls.update();
		controls.saveState();
	};

	place(build());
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
	resize();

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

	return {
		reset() {
			controls.reset();
			render();
		},
		rotate: (azimuth, polar) => move(() => {
			spherical.theta += azimuth;
			spherical.phi -= polar;
		}),
		zoom: factor => move(() => { spherical.radius *= factor; }),
		setModel(next) {
			model = next;
			place(build());
			render();
		},
		setStyle(next) {
			if (next === style) return;
			style = next;
			build();
			render();
		},
		setFrameColor(color) {
			frameMaterial.color = safeColor(color);
			render();
		},
		dispose() {
			observer.disconnect();
			controls.removeEventListener('change', render);
			controls.dispose();
			disposeGroup();
			material.dispose();
			frameMaterial.dispose();
			renderer.dispose();
			// WebGL の文脈はブラウザごとに数に限りがあるので、閉じたらすぐ返す
			renderer.forceContextLoss();
		},
	};
}

function safeColor(css: string): THREE.Color {
	const c = new THREE.Color(0x888888);
	const trimmed = css.trim();
	// three.js の setStyle が読める形（#rgb・#rrggbb・rgb()・hsl()）だけ使う。読めなければ灰色
	if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) || /^(rgb|hsl)a?\(/i.test(trimmed)) c.setStyle(trimmed);
	return c;
}

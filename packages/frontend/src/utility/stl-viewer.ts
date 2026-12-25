/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL を three.js で描く（Mech-Misskey で追加）。
// three.js は大きいので、MkMediaModel.vue が「3D で見る」を押されたときだけ、このファイルごと動的 import する。

import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { MeshData } from '@/utility/mesh-file.js';
import { StlFormatError, checkStl } from '@/utility/stl.js';

export type StlViewer = {
	/** 三角形の数 */
	triangles: number;
	/** 外形の寸法（ファイルの座標のまま。x, y, z） */
	size: [number, number, number];
	/** 視点を最初の位置に戻す */
	reset(): void;
	/** 描き直す（テーマの色を変えたときなど） */
	setColor(color: string): void;
	dispose(): void;
};

export type MeshViewer = {
	/** 視点を最初の位置に戻す */
	reset(): void;
	/** 視点を回す [rad]。azimuth は Z まわり、polar は見下ろす角（正で上から） */
	rotate(azimuth: number, polar: number): void;
	/** 近づく（1 より小さい）・離れる（1 より大きい） */
	zoom(factor: number): void;
	dispose(): void;
};

/**
 * canvas に STL を描く。描き直すのは操作したときと大きさが変わったときだけ（動かし続けない）。
 * STL は Z が上のものが多いので、Z を上にして斜め上から見る。
 */
export function createStlViewer(canvas: HTMLCanvasElement, container: HTMLElement, buffer: ArrayBuffer, color: string): StlViewer {
	// 形が中身の大きさと合わないものは読まない（合わないまま読むと、大きな配列を取ろうとするか範囲の外を読む）
	checkStl(buffer);
	const geometry = new STLLoader().parse(buffer);
	if (geometry.getAttribute('position').count === 0) throw new StlFormatError('no triangles');
	// ファイルの法線は 0 や向きの誤りが多いので、三角形の向きから作り直す
	geometry.deleteAttribute('normal');
	geometry.computeVertexNormals();
	geometry.computeBoundingBox();
	const box = geometry.boundingBox ?? new THREE.Box3();
	const sizeVec = box.getSize(new THREE.Vector3());
	geometry.center();
	geometry.computeBoundingSphere();
	const radius = Math.max(geometry.boundingSphere?.radius ?? 1, 1e-6);

	const material = new THREE.MeshStandardMaterial({
		color: safeColor(color),
		metalness: 0.1,
		roughness: 0.65,
		// 面の向きが揃っていない STL でも穴に見えないように、裏も描く
		side: THREE.DoubleSide,
	});
	const stage = mountGeometry(canvas, container, geometry, material, radius);

	return {
		triangles: Math.floor(geometry.getAttribute('position').count / 3),
		size: [sizeVec.x, sizeVec.y, sizeVec.z],
		reset: stage.reset,
		setColor(next: string) {
			material.color = safeColor(next);
			stage.render();
		},
		dispose: stage.dispose,
	};
}

/** 添付の GLB・3MF の形を描く（mech.16）。色の指定が無ければ color で塗る */
export function createMeshViewer(canvas: HTMLCanvasElement, container: HTMLElement, data: MeshData, color: string): MeshViewer {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
	if (data.colors != null) geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3, true));
	const material = new THREE.MeshStandardMaterial({
		color: data.colors != null ? 0xffffff : safeColor(color),
		vertexColors: data.colors != null,
		metalness: 0.1,
		roughness: 0.65,
		side: THREE.DoubleSide,
		// 法線の配列を作らず、面ごとの向きで塗る（STL の見た目と同じ）
		flatShading: true,
	});
	// 形は、真ん中が原点、角までが 1 にそろえてある
	const { camera, controls, reset, render, dispose } = mountGeometry(canvas, container, geometry, material, 1);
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
		reset,
		rotate: (azimuth, polar) => move(() => {
			spherical.theta += azimuth;
			spherical.phi -= polar;
		}),
		zoom: factor => move(() => { spherical.radius *= factor; }),
		dispose,
	};
}

/** 真ん中が原点にある形を置き、カメラ・光・操作を付けて描く */
function mountGeometry(canvas: HTMLCanvasElement, container: HTMLElement, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, radius: number) {
	const mesh = new THREE.Mesh(geometry, material);

	const scene = new THREE.Scene();
	scene.add(mesh);
	scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.0));

	const camera = new THREE.PerspectiveCamera(35, 1, radius / 100, radius * 100);
	camera.up.set(0, 0, 1);
	camera.position.set(radius * 1.8, -radius * 2.4, radius * 1.6);
	camera.lookAt(0, 0, 0);
	// 光はカメラと一緒に動かす（どこから見ても手前が明るい）
	const light = new THREE.DirectionalLight(0xffffff, 2.2);
	light.position.set(1, 1, 2);
	camera.add(light);
	scene.add(camera);

	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = false;
	controls.minDistance = radius * 0.2;
	controls.maxDistance = radius * 20;
	controls.saveState();

	const render = () => renderer.render(scene, camera);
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

	return {
		camera,
		controls,
		render,
		reset() {
			controls.reset();
			render();
		},
		dispose() {
			observer.disconnect();
			controls.removeEventListener('change', render);
			controls.dispose();
			geometry.dispose();
			material.dispose();
			renderer.dispose();
			// WebGL の文脈はブラウザごとに数に限りがあるので、閉じたらすぐ返す
			renderer.forceContextLoss();
		},
	};
}

function safeColor(css: string): THREE.Color {
	const c = new THREE.Color(0x86b300);
	const trimmed = css.trim();
	// three.js の setStyle が読める形（#rgb・#rrggbb・rgb()・hsl()）だけ使う。読めなければ既定の色
	if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) || /^(rgb|hsl)a?\(/i.test(trimmed)) {
		c.setStyle(trimmed);
	}
	return c;
}

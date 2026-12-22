/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の G コードの工具の通り道を three.js で描く（Mech-Misskey で追加。mech.14）。
// three.js は大きいので、MkMediaGcode.vue が「3D で見る」を押されたときだけ、このファイルごと動的 import する。
// 形は STL の stl-viewer.ts に合わせる（Z が上、描き直すのは操作したときと大きさが変わったときだけ）

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { gcodeExtent } from '@/utility/gcode.js';
import type { GcodeResult } from '@/utility/gcode.js';

export type GcodeViewer = {
	/** 視点を最初の位置に戻す */
	reset(): void;
	/** 色を変える（テーマを変えたときなど）。cut は切削、rapid は早送り */
	setColors(cut: string, rapid: string): void;
	dispose(): void;
};

/**
 * canvas に工具の通り道を描く。切削は濃い色の実線、早送りは薄い色の点線。
 * 座標は外形の真ん中を引いてから Float32 に入れる（原点から遠い座標でも線がぶれないように）
 */
export function createGcodeViewer(canvas: HTMLCanvasElement, container: HTMLElement, res: GcodeResult, cutColor: string, rapidColor: string): GcodeViewer {
	const ext = gcodeExtent(res);
	if (ext == null) throw new Error('nothing to draw');
	const center = new THREE.Vector3(
		(ext.min[0] + ext.max[0]) / 2,
		(ext.min[1] + ext.max[1]) / 2,
		(ext.min[2] + ext.max[2]) / 2,
	);
	const half = new THREE.Vector3(
		(ext.max[0] - ext.min[0]) / 2,
		(ext.max[1] - ext.min[1]) / 2,
		(ext.max[2] - ext.min[2]) / 2,
	);
	const radius = Math.max(half.length(), 1e-3);

	const shift = (src: Float32Array): Float32Array => {
		const out = new Float32Array(src.length);
		for (let i = 0; i < src.length; i += 3) {
			out[i] = src[i] - center.x;
			out[i + 1] = src[i + 1] - center.y;
			out[i + 2] = src[i + 2] - center.z;
		}
		return out;
	};

	const scene = new THREE.Scene();
	const disposables: { dispose(): void }[] = [];

	const cutMaterial = new THREE.LineBasicMaterial({ color: safeColor(cutColor, 0x86b300) });
	const rapidMaterial = new THREE.LineDashedMaterial({
		color: safeColor(rapidColor, 0x888888),
		transparent: true,
		opacity: 0.45,
		dashSize: radius / 50,
		gapSize: radius / 70,
	});
	disposables.push(cutMaterial, rapidMaterial);

	if (res.rapid.length > 0) {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(shift(res.rapid), 3));
		const lines = new THREE.LineSegments(g, rapidMaterial);
		// 点線は線の長さの累計が要る
		lines.computeLineDistances();
		scene.add(lines);
		disposables.push(g);
	}
	if (res.cut.length > 0) {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(shift(res.cut), 3));
		scene.add(new THREE.LineSegments(g, cutMaterial));
		disposables.push(g);
	}

	// プログラムの原点（始点）に小さな座標軸（X 赤・Y 緑・Z 青）
	const axes = new THREE.AxesHelper(radius * 0.15);
	axes.position.set(-center.x, -center.y, -center.z);
	scene.add(axes);
	disposables.push(axes);

	const camera = new THREE.PerspectiveCamera(35, 1, radius / 100, radius * 100);
	camera.up.set(0, 0, 1);
	camera.position.set(radius * 1.8, -radius * 2.4, radius * 1.6);
	camera.lookAt(0, 0, 0);
	scene.add(camera);

	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = false;
	controls.minDistance = radius * 0.05;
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
		reset() {
			controls.reset();
			render();
		},
		setColors(cut: string, rapid: string) {
			cutMaterial.color = safeColor(cut, 0x86b300);
			rapidMaterial.color = safeColor(rapid, 0x888888);
			render();
		},
		dispose() {
			observer.disconnect();
			controls.removeEventListener('change', render);
			controls.dispose();
			for (const d of disposables) d.dispose();
			renderer.dispose();
			// WebGL の文脈はブラウザごとに数に限りがあるので、閉じたらすぐ返す
			renderer.forceContextLoss();
		},
	};
}

function safeColor(css: string, fallback: number): THREE.Color {
	const c = new THREE.Color(fallback);
	const trimmed = css.trim();
	// three.js の setStyle が読める形（#rgb・#rrggbb・rgb()・hsl()）だけ使う。読めなければ既定の色
	if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) || /^(rgb|hsl)a?\(/i.test(trimmed)) {
		c.setStyle(trimmed);
	}
	return c;
}

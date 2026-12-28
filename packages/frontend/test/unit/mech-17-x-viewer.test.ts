/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造の 3D の図の組み立ての試験。WebGL が無いので、描く部品だけを差し替えて、置いたものの位置を見る

import * as THREE from 'three';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { CrystalModel } from '@/utility/cif.js';
import { findElement } from '@/utility/cif-elements.js';

const gl = vi.hoisted(() => ({ scene: null as unknown, camera: null as unknown, renders: 0, lost: 0, disposed: 0 }));
vi.mock('three', async importOriginal => ({
	...await importOriginal<typeof import('three')>(),
	WebGLRenderer: class {
		setPixelRatio() {}
		setSize() {}
		render(scene: unknown, camera: unknown) {
			gl.scene = scene;
			gl.camera = camera;
			gl.renders++;
		}
		dispose() { gl.disposed++; }
		forceContextLoss() { gl.lost++; }
	},
}));
const { createCrystalViewer } = await import('@/utility/crystal-viewer.js');

/** 2 つの原子と、その間の結合 1 本。軸の傾いた単位胞 */
const model = (repeat = 1): CrystalModel => ({
	repeat, edges: true, axes: [[4, 0, 0], [-2, 3.464, 0], [0.5, 0.3, 6]],
	elements: [findElement('Ti')!, findElement('O')!], elementIndex: Uint8Array.of(0, 1),
	positions: Float32Array.of(0, 0, 0, 1, 1.2, 0.9), bonds: Uint16Array.of(0, 1),
});

const scene = () => {
	const s = gl.scene as THREE.Scene;
	s.updateMatrixWorld(true);
	return s;
};
const find = <T>(type: abstract new (...args: never[]) => T): T[] => {
	const out: T[] = [];
	scene().traverse((o) => { if (o instanceof type) out.push(o); });
	return out;
};

function start() {
	const canvas = window.document.createElement('canvas');
	const stage = window.document.createElement('div');
	return createCrystalViewer(canvas, stage, model(), '#123456');
}

afterEach(() => { Object.assign(gl, { scene: null, camera: null, renders: 0, lost: 0, disposed: 0 }); });

describe('結晶構造の 3D の図', () => {
	test('球は原子の位置に、棒は 2 つの原子の間に半分ずつ置く', () => {
		start();
		const [balls, sticks] = find<THREE.InstancedMesh>(THREE.InstancedMesh);
		expect([balls.count, sticks.count]).toEqual([2, 2]);
		const m = new THREE.Matrix4();
		balls.getMatrixAt(1, m);
		expect(new THREE.Vector3().setFromMatrixPosition(m).toArray().map(v => +v.toFixed(5))).toEqual([1, 1.2, 0.9]);
		expect(m.getMaxScaleOnAxis()).toBeCloseTo(0.66 * 0.4, 5);
		// 棒の両端（長さ 1 の円柱の ±1/2）
		const ends = [0, 1].flatMap((i) => {
			sticks.getMatrixAt(i, m);
			return [-0.5, 0.5].map(y => new THREE.Vector3(0, y, 0).applyMatrix4(m).toArray().map(v => +v.toFixed(5)));
		});
		expect(ends[0]).toEqual([0, 0, 0]);
		expect(ends[1]).toEqual([0.5, 0.6, 0.45]);
		expect(ends[2]).toEqual([0.5, 0.6, 0.45]);
		expect(ends[3]).toEqual([1, 1.2, 0.9]);
	});

	test('単位胞の真ん中が原点に来て、枠の角と a・b・c の文字が最初の画面に収まる', () => {
		start();
		const camera = gl.camera as THREE.PerspectiveCamera;
		const group = find<THREE.InstancedMesh>(THREE.InstancedMesh)[0].parent!;
		expect(group.position.toArray().map(v => +v.toFixed(4))).toEqual([-1.25, -1.882, -3]);
		const labels = find<THREE.Sprite>(THREE.Sprite);
		expect(labels).toHaveLength(3);
		const frame = find<THREE.LineSegments>(THREE.LineSegments)[0];
		const points = Array.from({ length: 24 }, (_, i) => new THREE.Vector3().fromBufferAttribute(frame.geometry.getAttribute('position'), i).applyMatrix4(frame.matrixWorld));
		camera.updateMatrixWorld(true);
		for (const p of [...points, ...labels.map(l => l.getWorldPosition(new THREE.Vector3()))]) {
			const q = p.clone().project(camera);
			expect(Math.abs(q.x)).toBeLessThan(0.95);
			expect(Math.abs(q.y)).toBeLessThan(0.95);
		}
	});

	test('空間充填では棒を消し、球を共有結合半径にする。繰り返しを変えると枠も増える', () => {
		const viewer = start();
		viewer.setStyle('space');
		expect(find<THREE.InstancedMesh>(THREE.InstancedMesh)).toHaveLength(1);
		const m = new THREE.Matrix4();
		find<THREE.InstancedMesh>(THREE.InstancedMesh)[0].getMatrixAt(0, m);
		expect(m.getMaxScaleOnAxis()).toBeCloseTo(1.6, 5);
		viewer.setModel(model(2));
		expect(find<THREE.LineSegments>(THREE.LineSegments)).toHaveLength(1);
		expect(find<THREE.LineSegments>(THREE.LineSegments)[0].geometry.getAttribute('position').count).toBe(3 * 9 * 2);
	});

	test('回す・近づく・戻す', () => {
		const viewer = start();
		const camera = gl.camera as THREE.PerspectiveCamera;
		const from = camera.position.clone();
		viewer.zoom(0.5);
		expect(camera.position.length()).toBeCloseTo(from.length() / 2, 5);
		viewer.rotate(Math.PI, 0);
		expect(camera.position.x).toBeCloseTo(-from.x / 2, 5);
		expect(camera.position.z).toBeCloseTo(from.z / 2, 5);
		viewer.reset();
		expect(camera.position.distanceTo(from)).toBeCloseTo(0, 5);
	});

	test('閉じると、形・色・WebGL の文脈を返す', () => {
		const viewer = start();
		const gone = vi.fn();
		for (const mesh of [...find<THREE.Mesh>(THREE.Mesh), ...find<THREE.LineSegments>(THREE.LineSegments)]) mesh.geometry.addEventListener('dispose', gone);
		const n = find<THREE.Mesh>(THREE.Mesh).length + find<THREE.LineSegments>(THREE.LineSegments).length;
		viewer.dispose();
		expect(gone).toHaveBeenCalledTimes(n);
		expect([gl.disposed, gl.lost]).toEqual([1, 1]);
		const before = gl.renders;
		window.dispatchEvent(new Event('resize'));
		expect(gl.renders).toBe(before);
	});
});

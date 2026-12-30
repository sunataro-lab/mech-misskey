<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- STL の 3 次元 CAE のページ（Mech-Misskey で追加）。計算は画面の Web Worker だけで、サーバーには送らない（共有はノートに STL と *.mechcae3.json を添えて） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div :class="$style.layout">
			<!-- ファイルと単位 -->
			<div class="_panel" :class="[$style.panel, $style.file]">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-file-3d"></i> {{ i18n.ts._mech._cae3._file.title }}</div>
				<div :class="$style.row">
					<MkButton small :primary="stl == null" :disabled="busy" @click="fileEl?.click()"><i class="ti ti-folder-open"></i> {{ i18n.ts._mech._cae3._file.open }}</MkButton>
					<MkButton v-if="$i != null" small :disabled="busy" @click="openDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._caeEditor.openDrive }}</MkButton>
				</div>
				<input ref="fileEl" type="file" multiple :accept="`.stl,model/stl,${CAE3_FILE_SUFFIX},application/json`" style="display: none;" @change="onFilesChosen"/>
				<div v-if="stl != null" :class="$style.name"><b>{{ stl.name }}</b> <span :class="$style.sub">{{ bytes(stl.bytes, 1) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.tsx._mech._model.triangles({ n: number(stl.triangles.length / 9) }) }}</span></div>
				<div v-else :class="$style.note">{{ i18n.ts._mech._cae3._file.hint }}</div>
				<div v-if="waiting != null" :class="$style.warn" role="status">
					<div><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae3._file.needStl({ name: waiting.stl.name, size: bytes(waiting.stl.bytes, 1) }) }}</div>
					<MkButton small data-act="drop-model" @click="waiting = null; fileError = ''">{{ i18n.ts._mech._cae3._file.dropModel }}</MkButton>
				</div>
				<div v-if="fileError !== ''" :class="$style.error" role="alert"><i class="ti ti-alert-triangle"></i> {{ fileError }}</div>
				<template v-if="stl != null">
					<div :class="$style.label">{{ i18n.ts._mech._cae3.unit }}</div>
					<div :class="$style.units" role="group" :aria-label="i18n.ts._mech._cae3.unit">
						<button v-for="u in UNITS" :key="u" class="_button" :class="[$style.unit, unit === u ? $style.active : null]" type="button" :aria-pressed="unit === u" :disabled="busy" :data-unit="u" @click="setUnit(u)">
							<b>{{ i18n.ts._mech._cae3.units[u] }}</b>
							<span>{{ sizeText(u) }} mm</span>
						</button>
					</div>
					<div v-if="unit == null" :class="$style.warn">{{ i18n.ts._mech._cae3.unitNote }}</div>
				</template>
				<div v-if="busy" :class="$style.note" role="status"><MkLoading :em="true"/> {{ i18n.ts._mech._model.loading }}</div>
			</div>

			<!-- 図と結果 -->
			<div class="_panel" :class="[$style.panel, $style.main]">
				<template v-if="shape != null && edges != null">
					<MkMechCae3View
						ref="viewEl" :shape="shape" :edges="edges" :scene="scene" :result="resultScene" :dir="startDir" :ariaLabel="stl?.name ?? ''"
						:legend="resultScene != null ? { range: resultScene.range, unit: quantity === 'disp' ? 'mm' : 'MPa' } : null" @pick="onPick"
					/>
					<div v-if="problem != null" :class="$style.error" role="alert"><i class="ti ti-alert-triangle"></i> {{ shapeProblemText(problem) }}</div>
					<template v-else>
						<!-- 選んだ面を読み上げで知らせる入れ物は常に置く -->
						<div :class="$style.picked" role="status"><template v-if="pickedInfo != null"><span :class="$style.swatch" aria-hidden="true"></span> <span>{{ i18n.ts._mech._cae3.picked }}: {{ faceText(pickedInfo) }}</span></template></div>
						<MkMechCae3Pick v-if="picked != null && pickedInfo != null" :face="picked" :info="pickedInfo" :full="conditions.length >= CAE3_LIMITS.faces" :roundAngle="roundAngle" @attach="attach" @close="closePick" @widen="a => angle = a"/>
						<div v-else-if="resultScene == null" :class="$style.note">{{ i18n.ts._mech._cae3.pickHint }}</div>
						<div :class="$style.row">
							<!-- 解くと止めるは、フォーカスが残るように 1 つのボタンの中身を替える -->
							<MkButton :primary="!running" :disabled="!running && missing !== ''" :data-act="running ? 'cancel' : 'solve'" @click="solveOrCancel">
								<template v-if="running"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._cae.cancel }}</template>
								<template v-else><i class="ti ti-calculator"></i> {{ result == null ? i18n.ts._mech._cae.solve : i18n.ts._mech._cae.solveAgain }}</template>
							</MkButton>
							<span v-if="missing !== ''" :class="$style.note">{{ missing }}</span>
						</div>
						<progress v-if="running" :class="$style.progress" :value="progress" max="1" :aria-label="i18n.ts._mech._cae3.solving"></progress>
						<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
						<div :class="$style.note" role="status"><template v-if="waitingTurn">{{ i18n.ts._mech._cae.waiting }}</template><template v-else-if="running">{{ i18n.ts._mech._cae3.solving }}</template><template v-else-if="result?.ok">{{ result.stop == null ? i18n.ts._mech._cae3.solved : i18n.ts._mech._cae3.solvedCoarse }}</template></div>
						<div v-if="result != null && !result.ok" :class="$style.error" role="alert"><i class="ti ti-alert-triangle"></i> {{ cae3ErrorText(result) }}</div>
						<MkMechCae3Result
							v-if="result?.ok" v-model:shown="showResult" v-model:quantity="quantity" v-model:scale="scaleKind" v-model:cut="cut" v-model:cutAxis="cutAxis" v-model:cutAt="cutAt" v-model:cutFlip="cutFlip"
							:result="result" :asked="asked" :partial="running" :autoScale="autoScale" :cutMm="cutPoint[cutAxis]" :cutMax="cutMax"
						/>
					</template>
				</template>
				<template v-else>
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._cae3.howTo }}</div>
					<ol :class="$style.howTo">
						<li>{{ i18n.ts._mech._cae3._how.file }}</li>
						<li>{{ i18n.ts._mech._cae3._how.unit }}</li>
						<li>{{ i18n.ts._mech._cae3._how.face }}</li>
						<li>{{ i18n.ts._mech._cae3._how.solve }}</li>
					</ol>
					<div :class="$style.note">{{ i18n.ts._mech._cae3._how.scope }}</div>
				</template>
			</div>

			<div :class="$style.side">
				<!-- 固定と荷重 -->
				<div v-if="shape != null && neighbors != null && problem == null" class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-pointer"></i> {{ i18n.ts._mech._cae3.conditions }}</div>
					<MkMechCae3Conditions ref="conditionsEl" v-model:angle="angle" :shape="shape" :neighbors="neighbors" :conditions="conditions" :infos="infos" :picked="picked" :errors="conditionErrors" @pick="pick" @update="updateCondition" @remove="removeCondition" @error="(key, text) => setFieldError(conditionErrors, key, text)"/>
				</div>

				<div v-if="stl != null" class="_panel" :class="$style.panel">
					<MkMechCae3Settings :key="settingsKey" v-model:material="material" v-model:gravity="gravity" v-model:cells="cells" :errors="settingErrors" @error="(key, text) => setFieldError(settingErrors, key, text)"/>
				</div>

				<!-- 保存と共有 -->
				<div v-if="stl != null" class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-device-floppy"></i> {{ i18n.ts._mech._caeEditor.file }}</div>
					<div :class="$style.row">
						<MkButton small :disabled="unit == null || invalid" data-act="save" @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._cae3._file.save }}</MkButton>
						<MkButton v-if="$i != null" small :disabled="unit == null || sharing || invalid" data-act="drive" @click="uploadToDrive"><i class="ti ti-cloud-upload"></i> {{ i18n.ts._mech._cae3._file.upload }}</MkButton>
						<MkButton v-if="$i != null" small primary :disabled="unit == null || sharing || invalid" data-act="share" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._caeEditor.share }}</MkButton>
					</div>
					<div v-if="invalid" :class="$style.warn">{{ i18n.ts._mech._cae3.fixFields }}</div>
					<div v-if="tooLargeToUpload" :class="$style.warn">{{ i18n.tsx._mech._cae3._file.overLimit({ size: bytes(stl.bytes, 1), max: bytes(uploadLimit, 1) }) }}</div>
					<div v-if="shareError !== ''" :class="$style.error" role="alert"><i class="ti ti-alert-triangle"></i> {{ shareError }}</div>
					<div :class="$style.note">{{ i18n.ts._mech._cae3._file.note }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkMechCae3Conditions from '@/components/MkMechCae3Conditions.vue';
import MkMechCae3Pick from '@/components/MkMechCae3Pick.vue';
import MkMechCae3Result from '@/components/MkMechCae3Result.vue';
import MkMechCae3Settings from '@/components/MkMechCae3Settings.vue';
import MkMechCae3View from '@/components/MkMechCae3View.vue';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import type { CaeMaterial } from '@/utility/cae-model.js';
import { startCae3 } from '@/utility/cae3/client.js';
import type { Cae3Job } from '@/utility/cae3/client.js';
import { faceInfo, featureEdges, loadArrows, roundFaceAngle, sectionMax, surfaceValues, valueRange } from '@/utility/cae3/faces.js';
import type { Cae3Condition, Cae3FaceInfo } from '@/utility/cae3/faces.js';
import { takeCae3Handoff } from '@/utility/cae3/handoff.js';
import type { Cae3Handoff } from '@/utility/cae3/handoff.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { CAE3_FILE_SUFFIX, isSameStl, parseCae3File, serializeCae3Model } from '@/utility/cae3/model.js';
import type { Cae3Load, Cae3Model, Cae3Quantity, Cae3Support } from '@/utility/cae3/model.js';
import { readStlTriangles, sha256Hex } from '@/utility/cae3/read-stl.js';
import type { Cae3Result } from '@/utility/cae3/run.js';
import { CAE3_UNITS, buildNeighbors, buildShape, selectFace, shapeProblem } from '@/utility/cae3/shape.js';
import type { Cae3Face, Cae3Shape, Cae3ShapeProblem, Cae3Unit, Vec3 } from '@/utility/cae3/shape.js';
import { cae3ErrorText, faceText, modelErrorText, shapeProblemText, stlErrorText } from '@/utility/cae3/text.js';
import { sliceField } from '@/utility/cae3/view.js';
import type { Cae3Mark, Cae3ResultScene, Cae3Scene } from '@/utility/cae3/viewer.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { StlTooLargeError, fetchWithLimit, formatDimensions } from '@/utility/stl.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { definePage } from '@/page.js';
import { useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** handoff なら、添付の帯から渡されたファイルを開く。ほかの値では何も読まない */
	open?: string;
}>();

const UNITS = Object.keys(CAE3_UNITS) as Cae3Unit[];
/** 保存した視点が無いときの視点。斜め上から */
const DEFAULT_VIEW = (() => {
	const dir: Vec3 = [1.8, -2.4, 1.6];
	const n = Math.hypot(...dir);
	const h = Math.hypot(dir[0], dir[1]);
	return { dir: dir.map(x => x / n) as Vec3, up: [-dir[0] * dir[2] / (h * n), -dir[1] * dir[2] / (h * n), h / n] as Vec3 };
})();

const router = useRouter();
const fileEl = useTemplateRef('fileEl');
const viewEl = useTemplateRef('viewEl');
const conditionsEl = useTemplateRef('conditionsEl');

/** 長い処理の前に、読み込み中の表示を描かせる */
const paint = () => new Promise<void>(resolve => window.setTimeout(resolve, 20));

//#region 条件

/** 開いている STL。triangles はファイルの順のまま、size はファイルの座標での寸法 */
const stl = shallowRef<{ name: string; bytes: number; sha256: string | null; triangles: Float32Array; size: Vec3; blob: Blob } | null>(null);
/** 自分のドライブにある、同じ STL（あれば、共有のときに上げ直さない） */
const stlDrive = shallowRef<Misskey.entities.DriveFile | null>(null);
const unit = ref<Cae3Unit | null>(null);
const material = shallowRef<CaeMaterial>({ ...CAE_MATERIALS.steel });
const conditions = shallowRef<readonly Cae3Condition[]>([]);
const gravity = shallowRef<Vec3 | null>(null);
const cells = ref<number>(CAE3_LIMITS.cellsDefault);
let nextId = 1;

/** 欄の値をはねた理由。はねた値は使わず、欄には残っているので、直るまで解くことと保存を止める */
const conditionErrors = reactive<Record<string, string>>({});
const settingErrors = reactive<Record<string, string>>({});
const invalid = computed(() => Object.keys(conditionErrors).length + Object.keys(settingErrors).length > 0);
/** 材料や加速度の欄を作り直すための番号 */
const settingsKey = ref(0);

function setFieldError(errors: Record<string, string>, key: string, text: string | null): void {
	if (text == null) delete errors[key]; else errors[key] = text;
}

function clearErrors(errors: Record<string, string>, prefix = ''): void {
	for (const key of Object.keys(errors)) if (key.startsWith(prefix)) delete errors[key];
}

const shape = shallowRef<Cae3Shape | null>(null);
const neighbors = shallowRef<Int32Array | null>(null);
const edges = shallowRef<Float32Array | null>(null);
const problem = shallowRef<Cae3ShapeProblem | null>(null);

function sizeText(u: Cae3Unit): string {
	return stl.value == null ? '' : formatDimensions(stl.value.size.map(x => x * CAE3_UNITS[u]) as Vec3);
}

function dimensions(p: Float32Array): Vec3 {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < p.length; i++) {
		lo[i % 3] = Math.min(lo[i % 3], p[i]);
		hi[i % 3] = Math.max(hi[i % 3], p[i]);
	}
	return lo.map((v, d) => hi[d] - v) as Vec3;
}

/** 選んだ単位で形を作り、解析できるかを確かめる。付けた面は三角形の番号なので、単位を変えても残る */
async function setUnit(u: Cae3Unit): Promise<void> {
	const source = stl.value;
	if (source == null || busy.value) return;
	unit.value = u;
	picked.value = null;
	// 形が無い間は条件の欄も消えるので、はねた値も消える
	clearErrors(conditionErrors);
	shape.value = neighbors.value = edges.value = problem.value = null;
	const mine = begin();
	await paint();
	// ページを離れていたら、戻ったときに作る
	if (stl.value !== source || unit.value !== u || !active) {
		if (mine === turn) busy.value = false;
		return;
	}
	try {
		const s = buildShape(source.triangles, u);
		const n = buildNeighbors(s);
		problem.value = shapeProblem(s, true);
		neighbors.value = n;
		edges.value = featureEdges(s, n);
		shape.value = s;
	} catch (err) {
		console.warn('[mech-cae3]', err);
		unit.value = null;
		fileError.value = i18n.ts._mech._cae3._error.failed;
	} finally {
		if (mine === turn) busy.value = false;
	}
}

//#endregion

//#region 面を選ぶ

const angle = ref(10);
const picked = shallowRef<Cae3Face | null>(null);

function pick(face: Cae3Face | null): void {
	picked.value = face;
	// 選んだ面は、形と条件の図に出る
	if (face != null) showResult.value = false;
}

function onPick(tri: number | null): void {
	if (problem.value == null && shape.value != null) pick(tri == null ? null : { tri: shape.value.origin[tri], angle: angle.value });
}

watch(angle, a => {
	if (picked.value != null) picked.value = { ...picked.value, angle: a };
});

function infoFor(face: Cae3Face): Cae3FaceInfo | null {
	return shape.value == null || neighbors.value == null ? null : faceInfo(shape.value, selectFace(shape.value, neighbors.value, face));
}

const pickedInfo = computed(() => (picked.value == null ? null : infoFor(picked.value)));
/** 丸い面の一部だけを選んでいるらしいとき、その全体を選べる角度 */
const roundAngle = computed(() => (picked.value == null || pickedInfo.value == null || shape.value == null || neighbors.value == null ? null : roundFaceAngle(shape.value, neighbors.value, picked.value, pickedInfo.value.tris)));
const infos = computed(() => {
	const map = new Map<number, Cae3FaceInfo>();
	for (const c of conditions.value) {
		const info = infoFor(faceOf(c));
		if (info != null) map.set(c.id, info);
	}
	return map;
});

function faceOf(c: Cae3Condition): Cae3Face {
	return c.kind === 'support' ? c.support.face : c.load.face;
}

function attach(c: { kind: 'support'; support: Cae3Support } | { kind: 'load'; load: Cae3Load }): void {
	if (conditions.value.length >= CAE3_LIMITS.faces) return;
	conditions.value = [...conditions.value, { ...c, id: nextId++ }];
	closePick();
}

/** 選んだ面の欄を閉じる。押したボタンが消えるので、フォーカスを一覧へ移す */
function closePick(): void {
	picked.value = null;
	nextTick(() => conditionsEl.value?.focus());
}

function updateCondition(c: Cae3Condition): void {
	conditions.value = conditions.value.map(x => (x.id === c.id ? c : x));
}

function removeCondition(id: number): void {
	conditions.value = conditions.value.filter(x => x.id !== id);
	clearErrors(conditionErrors, `${id}.`);
}

const supports = computed(() => conditions.value.flatMap(c => (c.kind === 'support' ? [c.support] : [])));
const loads = computed(() => conditions.value.flatMap(c => (c.kind === 'load' ? [c.load] : [])));

const scene = computed((): Cae3Scene => {
	const s = shape.value;
	if (s == null) return { marks: [], arrows: [], points: [] };
	if (problem.value != null) {
		return { marks: [{ kind: 'problem', tris: problem.value.triangles.map(t => s.fromOrigin[t]).filter(t => t >= 0) }], arrows: [], points: problem.value.at };
	}
	const marks: Cae3Mark[] = conditions.value.flatMap(c => {
		const info = infos.value.get(c.id);
		return info == null ? [] : [{ kind: c.kind, tris: info.tris }];
	});
	if (pickedInfo.value != null) marks.push({ kind: 'pick', tris: pickedInfo.value.tris });
	return {
		marks, points: [],
		arrows: conditions.value.flatMap(c => {
			const info = infos.value.get(c.id);
			return c.kind === 'load' && info != null ? loadArrows(s, info, c.load) : [];
		}),
	};
});

//#endregion

//#region 解く

const running = ref(false);
/** ほかの CAE の計算が終わるのを待っている */
const waitingTurn = ref(false);
const progress = ref(0);
const result = shallowRef<Cae3Result | null>(null);
/** 解いたときの、要素の数のめやす */
const asked = ref<number>(cells.value);
let job: Cae3Job | null = null;
/** 解いた回の番号。条件が変わったあとに届いた結果を捨てるため */
let run = 0;

/** 解くのに足りないもの。無ければ空 */
const missing = computed(() => {
	if (busy.value || shape.value == null || problem.value != null) return i18n.ts._mech._cae3.needShape;
	if (supports.value.length === 0) return i18n.ts._mech._cae3._error.noSupport;
	if (loads.value.length === 0 && gravity.value == null) return i18n.ts._mech._cae3._error.noLoad;
	return invalid.value ? i18n.ts._mech._cae3.fixFields : '';
});

function clearResult(): void {
	run++;
	job?.cancel();
	job = null;
	running.value = false;
	waitingTurn.value = false;
	result.value = null;
	showResult.value = false;
	cut.value = false;
}

function solveOrCancel(ev: PointerEvent): void {
	// 続けて押した 2 回目で、始めたばかりの計算を止めない
	if (ev.detail > 1) return;
	if (running.value) job?.cancel(); else solve();
}

async function solve(): Promise<void> {
	const source = stl.value;
	if (source == null || unit.value == null || missing.value !== '') return;
	const withCut = cut.value;
	clearResult();
	const mine = run;
	picked.value = null;
	running.value = true;
	progress.value = 0;
	asked.value = cells.value;
	job = startCae3({
		triangles: source.triangles,
		model: { unit: unit.value, material: material.value, supports: supports.value, loads: loads.value, gravity: gravity.value, cells: cells.value },
	}, p => {
		if (mine !== run) return;
		progress.value = p.p;
		waitingTurn.value = p.waiting === true;
		if (p.partial != null) show(p.partial, withCut);
	});
	const r = await job.promise;
	if (mine !== run) return;
	job = null;
	running.value = false;
	waitingTurn.value = false;
	// 粗い格子の結果をもう見せていれば、見方を変えずに入れ替える
	if (result.value == null) show(r, withCut); else result.value = r;
}

function show(r: Cae3Result, withCut: boolean): void {
	result.value = r;
	if (!r.ok) return;
	showResult.value = true;
	cut.value = withCut;
}

// 形や条件が変わったら、古い結果は捨てる
watch([stl, unit, material, conditions, gravity, cells], clearResult, { flush: 'sync' });

//#endregion

//#region 結果の図

const showResult = ref(false);
const quantity = ref<Cae3Quantity>('mises');
const scaleKind = ref<'none' | 'real' | 'auto'>('auto');
const cut = ref(false);
const cutAxis = ref(1);
const cutAt = ref(0.5);
const cutFlip = ref(false);
/** 図と断面の値に使う位置。スライダーを動かしている間は、1 フレームに 1 回だけ合わせる */
const cutDrawn = ref(cutAt.value);
let cutFrame: number | null = null;
watch(cutAt, () => {
	cutFrame ??= window.requestAnimationFrame(() => {
		cutFrame = null;
		cutDrawn.value = cutAt.value;
	});
});

const solution = computed(() => (result.value?.ok ? result.value.solution : null));

/** いちばん大きい変位が、形の大きさの 6 % に見える倍率 */
const autoScale = computed(() => {
	const s = shape.value;
	const u = solution.value?.max.disp.value ?? 0;
	return s == null || !(u > 0) ? 0 : 0.06 * Math.max(...s.hi.map((v, d) => v - s.lo[d])) / u;
});

const cutPoint = computed((): Vec3 => {
	const s = shape.value;
	return s == null ? [0, 0, 0] : s.lo.map((v, d) => v + cutDrawn.value * (s.hi[d] - v)) as Vec3;
});

const section = computed(() => {
	const s = shape.value;
	const r = solution.value;
	if (s == null || r == null || !cut.value) return null;
	return sliceField(s, r.grid, r.u, r.field, { point: cutPoint.value, normal: [0, 1, 2].map(d => (d === cutAxis.value ? 1 : 0)) as Vec3 });
});
const cutMax = computed(() => (section.value == null ? null : sectionMax(section.value, quantity.value)));

const contour = computed(() => {
	const r = solution.value;
	if (r == null) return null;
	const values = surfaceValues(r.surface, quantity.value);
	let peak = 0;
	for (let i = 1; i < values.length; i++) if (values[i] > values[peak]) peak = i;
	return { values, range: valueRange(values, quantity.value), peak };
});

const resultScene = computed((): Cae3ResultScene | null => {
	const r = solution.value;
	const c = contour.value;
	if (r == null || c == null || !showResult.value) return null;
	// 始めの視点は −y の側なので、y の断面は手前（−y の側）を取り除く
	const sign = (cutAxis.value === 1) === cutFlip.value ? 1 : -1;
	return {
		surface: r.surface, ...c,
		// 断面は変形の前の形で切るので、まわりの形もそろえる
		scale: cut.value || scaleKind.value === 'none' ? 0 : scaleKind.value === 'real' ? 1 : autoScale.value,
		cut: !cut.value ? null : {
			point: cutPoint.value, normal: [0, 1, 2].map(d => (d === cutAxis.value ? sign : 0)) as Vec3,
			section: section.value, values: section.value?.[quantity.value] ?? null,
		},
	};
});

//#endregion

//#region ファイルを開く

const busy = ref(false);
const fileError = ref('');
/** 条件のファイルを開いたが、その STL がまだ無い */
const waiting = shallowRef<Cae3Model | null>(null);
/** ページが出ているか（KeepAlive で残っている間は false） */
let active = true;
/** まだ中身の出ていない読み込み。途中でページを離れたら、戻ったときに始めからやり直す */
let reading: (() => Promise<void>) | null = null;
let readings = 0;
/** 開いた条件の視点 */
const startDir = shallowRef<Vec3 | null>(null);
/** 読み込みの順番。途中で別のものを開いたか、ページを離れたかの見分け */
let turn = 0;
let abort: AbortController | null = null;

function begin(): number {
	abort?.abort();
	abort = null;
	busy.value = true;
	fileError.value = '';
	return ++turn;
}

function stopReading(): void {
	turn++;
	abort?.abort();
	abort = null;
	busy.value = false;
}

async function read(work: () => Promise<void>): Promise<void> {
	const mine = ++readings;
	reading = work;
	// 選ぶ画面を開いたままページを離れていたら、戻ったときに読む
	if (!active) return;
	await work();
	if (mine === readings) reading = null;
}

type Source = { name: string; size: number; drive: Misskey.entities.DriveFile | null; read: () => Promise<ArrayBuffer> };

/** 選ばれたファイルを開く。条件のファイルがあれば先に読む */
async function openSources(sources: Source[]): Promise<void> {
	const isModel = (s: Source) => /\.json$/i.test(s.name);
	const json = sources.find(isModel);
	const shapes = sources.filter(s => !isModel(s));
	if (json != null && !(await openModel(json))) return;
	await openFirstStl(shapes);
}

/** STL を順に試して、使えたところでやめる */
async function openFirstStl(sources: Source[]): Promise<void> {
	for (const s of sources) {
		const mine = turn;
		if (await openStl(s)) return;
		// 読んでいる間にページを離れたか、別のものを開いた
		if (turn !== mine + 1) return;
	}
}

/** 条件のファイルを開く。このあと STL が要るなら true */
async function openModel(source: Source): Promise<boolean> {
	const mine = begin();
	let model: Cae3Model;
	try {
		if (source.size > CAE3_LIMITS.fileBytes) {
			fileError.value = modelErrorText('tooLarge');
			return false;
		}
		const r = parseCae3File(await source.read());
		if (mine !== turn) return false;
		if (!r.ok) {
			fileError.value = modelErrorText(r.code);
			return false;
		}
		model = r.model;
	} catch (err) {
		console.warn('[mech-cae3]', err);
		if (mine === turn) fileError.value = modelErrorText('broken');
		return false;
	} finally {
		if (mine === turn) busy.value = false;
	}
	if (await reuseStl(model)) return false;
	waiting.value = model;
	return true;
}

/** もう同じ STL を開いていれば、形はそのままで、条件だけを替える。別の STL が要るなら false */
async function reuseStl(m: Cae3Model): Promise<boolean> {
	const current = stl.value;
	if (current?.sha256 == null || !isSameStl(m, { sha256: current.sha256, bytes: current.bytes })) return false;
	const mine = turn;
	const ok = await confirmReplace(m);
	if (mine !== turn) return true;
	reading = null;
	waiting.value = null;
	if (ok) await applyModel(m);
	return true;
}

/** 今の固定と荷重が無くなる前に確かめる。m は、代わりに入る条件（STL だけなら null） */
async function confirmReplace(m: Cae3Model | null): Promise<boolean> {
	if (conditions.value.length === 0 && (m == null || gravity.value == null)) return true;
	const { canceled } = await os.confirm({ type: 'warning', text: m == null ? i18n.ts._mech._cae3._file.replace : i18n.ts._mech._cae3._file.replaceModel });
	return !canceled;
}

/** STL を開く。ほかのファイルを試さなくてよければ true（開けたか、今のままにすると決めた）。読めない・条件の STL と違うときは、今の形を残して理由を出す */
async function openStl(source: Source): Promise<boolean> {
	const mine = begin();
	try {
		if (source.size > CAE3_LIMITS.stlBytes) throw new StlTooLargeError();
		const buffer = await source.read();
		await paint();
		if (mine !== turn) return false;
		const sha256 = await sha256Hex(buffer);
		if (mine !== turn) return false;
		const model = waiting.value;
		if (model != null && (sha256 == null || !isSameStl(model, { sha256, bytes: buffer.byteLength }))) {
			fileError.value = sha256 == null ? i18n.ts._mech._cae3._file.noHash : i18n.ts._mech._cae3._file.otherStl;
			return false;
		}
		const triangles = readStlTriangles(buffer);
		const ok = await confirmReplace(model);
		if (mine !== turn) return false;
		reading = null;
		waiting.value = null;
		if (!ok) return true;
		stl.value = { name: source.name, bytes: buffer.byteLength, sha256, triangles, size: dimensions(triangles), blob: new Blob([buffer], { type: 'model/stl' }) };
		stlDrive.value = source.drive;
		unit.value = null;
		conditions.value = [];
		clearErrors(conditionErrors);
		picked.value = null;
		startDir.value = null;
		shareError.value = '';
		shape.value = neighbors.value = edges.value = problem.value = null;
		busy.value = false;
		if (model != null) await applyModel(model);
		return true;
	} catch (err) {
		if (mine !== turn) return false;
		console.warn('[mech-cae3]', err);
		fileError.value = stlErrorText(err);
		return false;
	} finally {
		if (mine === turn) busy.value = false;
	}
}

async function applyModel(m: Cae3Model): Promise<void> {
	clearErrors(conditionErrors);
	clearErrors(settingErrors);
	settingsKey.value++;
	material.value = m.material;
	gravity.value = m.gravity;
	cells.value = m.cells;
	quantity.value = m.view.quantity;
	startDir.value = m.view.dir;
	conditions.value = [
		...m.supports.map((support): Cae3Condition => ({ id: nextId++, kind: 'support', support })),
		...m.loads.map((load): Cae3Condition => ({ id: nextId++, kind: 'load', load })),
	];
	await setUnit(m.unit);
}

function onFilesChosen(ev: Event): void {
	const input = ev.target as HTMLInputElement;
	const files = [...input.files ?? []];
	input.value = '';
	read(() => openSources(files.map(f => ({ name: f.name, size: f.size, drive: null, read: () => f.arrayBuffer() }))));
}

/** 上限と、途中でやめる印を付けて読む */
function readUrl(url: string, max: number): () => Promise<ArrayBuffer> {
	return () => {
		abort = new AbortController();
		return fetchWithLimit(url, max, abort.signal);
	};
}

async function openDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: true });
	await read(() => openSources(files.map(f => ({ name: f.name, size: f.size, drive: f, read: readUrl(f.url, /\.json$/i.test(f.name) ? CAE3_LIMITS.fileBytes : CAE3_LIMITS.stlBytes) }))));
}

/** 添付の帯から渡されたもの。条件があれば、大きさの合う STL を順に読んで、中身の同じものを探す */
async function openHandoff({ model, stls }: Cae3Handoff): Promise<void> {
	stopReading();
	fileError.value = '';
	if (model != null && await reuseStl(model)) return;
	waiting.value = model;
	const list = model == null ? stls : stls.filter(f => f.size === model.stl.bytes);
	await openFirstStl(list.map(f => ({ name: f.name, size: f.size, drive: null, read: readUrl(f.url, CAE3_LIMITS.stlBytes) })));
}

/** 渡されたものがあれば受け取って開く */
function receive(): boolean {
	if (props.open !== 'handoff') return false;
	const h = takeCae3Handoff();
	if (h == null) return false;
	read(() => openHandoff(h));
	return true;
}

//#endregion

//#region 保存と共有

const sharing = ref(false);
const shareError = ref('');

const uploadLimit = computed(() => Math.min(instance.maxFileSize, ($i?.policies.maxFileSizeMb ?? 0) * 1024 * 1024));
/** STL が、上げられる大きさを超えている */
const tooLargeToUpload = computed(() => $i != null && stl.value != null && stlDrive.value == null && stl.value.bytes > uploadLimit.value);

/** 保存する条件の JSON。作れなければ、理由を出して null */
function modelJson(): string | null {
	const s = stl.value;
	if (s == null || unit.value == null) return null;
	if (s.sha256 == null) {
		os.alert({ type: 'error', text: i18n.ts._mech._cae3._file.noHash });
		return null;
	}
	const json = serializeCae3Model({
		type: 'mech-cae3', version: 1, unit: unit.value, stl: { sha256: s.sha256, bytes: s.bytes, name: s.name },
		material: material.value, supports: supports.value, loads: loads.value, gravity: gravity.value, cells: cells.value,
		view: { quantity: quantity.value, ...(viewEl.value?.view() ?? DEFAULT_VIEW) },
	});
	if (json == null) os.alert({ type: 'error', text: i18n.ts._mech._caeEditor.saveInvalid });
	return json;
}

const modelName = () => `${(stl.value?.name ?? 'model').replace(/\.stl$/i, '')}${CAE3_FILE_SUFFIX}`;

function saveFile(): void {
	const json = modelJson();
	if (json == null) return;
	const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
	const a = window.document.createElement('a');
	a.href = url;
	a.download = modelName();
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** STL と条件をドライブに上げる。STL が大きすぎるときは、確かめてから条件だけを上げる */
async function upload(): Promise<Misskey.entities.DriveFile[] | null> {
	const json = modelJson();
	const s = stl.value;
	if (json == null || s == null) return null;
	const name = modelName();
	if (tooLargeToUpload.value) {
		const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._cae3._file.withoutStl });
		if (canceled) return null;
	}
	sharing.value = true;
	shareError.value = '';
	try {
		const files: Misskey.entities.DriveFile[] = [];
		if (!tooLargeToUpload.value) {
			const drive = stlDrive.value ?? await uploadFile(s.blob, { name: s.name }).filePromise;
			// 待つ間に別の STL を開いていなければ、次からは上げ直さない
			if (stl.value === s) stlDrive.value = drive;
			files.push(drive);
		}
		files.push(await uploadFile(new Blob([json], { type: 'application/json' }), { name }).filePromise);
		return files;
	} catch {
		// 細かい理由は、アップロードの側が知らせる
		shareError.value = i18n.ts._mech._cae3._file.uploadFailed;
		return null;
	} finally {
		sharing.value = false;
	}
}

async function uploadToDrive(): Promise<void> {
	if (await upload() != null) os.toast(i18n.ts._mech._cae3._file.uploaded);
}

async function share(): Promise<void> {
	// 上げている間に条件を変えても、上げたものに合うように、先に見ておく
	const weak = solution.value?.weak === true;
	const files = await upload();
	if (files == null) return;
	// STL が大きくて付けられなければ、条件のファイルだけになる
	const text = files.length > 1 ? i18n.ts._mech._cae3._file.shareText : i18n.ts._mech._cae3._file.shareTextModel;
	os.post({ initialText: `${text}${weak ? `\n${i18n.ts._mech._cae3._file.shareWeak}` : ''}\n#MechCAE`, initialFiles: files, instant: true });
}

//#endregion

/** 計算と読み込みを止める（出ている結果は残す） */
function halt(): void {
	stopReading();
	job?.cancel();
}

onDeactivated(() => {
	active = false;
	// 止めた読み込みを、終わったことにしない
	readings++;
	halt();
});
onActivated(() => {
	if (active) return;
	active = true;
	const again = reading;
	reading = null;
	if (unit.value != null && shape.value == null) setUnit(unit.value);
	if (!receive() && again != null) read(again);
});
onUnmounted(() => {
	halt();
	run++;
	if (cutFrame != null) window.cancelAnimationFrame(cutFrame);
});

// ページを出したまま、もう一度「解析する」を押したとき。アドレスが同じなら same、重ねて開く表示で下のページに戻ったときは change が届く
router.useListener('same', () => {
	if (active) receive();
});
router.useListener('change', ({ resolved }) => {
	if (active && resolved.route.path === '/mech-cae3' && resolved.props.get('open') === props.open) receive();
});
receive();

definePage(() => ({
	title: i18n.ts._mech._cae3.title,
	icon: 'ti ti-cube-3d-sphere',
}));
</script>

<style lang="scss" module>
.layout {
	display: grid;
	grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
	grid-template-rows: auto 1fr;
	grid-template-areas:
		"main file"
		"main side";
	gap: 12px;
	align-items: start;

	// 幅は画面ではなく、ページの入れ物（_spacer）で見る。ウィンドウや横のデッキでも 1 列になる
	@container (max-width: 800px) {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: none;
		grid-template-areas:
			"file"
			"main"
			"side";
	}
}

.file {
	grid-area: file;
}

.main {
	grid-area: main;
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 8px);
	overflow-wrap: anywhere;

	@container (max-width: 800px) {
		position: static;
	}
}

.side {
	grid-area: side;
	display: flex;
	flex-direction: column;
	gap: 12px;
	min-width: 0;
}

.panel {
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.subtitle {
	font-weight: bold;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.name {
	overflow-wrap: anywhere;
}

.label {
	font-size: 85%;
	opacity: 0.8;
}

.units {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
	gap: 6px;
}

.unit {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	font-size: 85%;
	text-align: left;

	&:disabled {
		opacity: 0.5;
	}
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.picked {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 90%;

	// 空の間は、並びのすき間も作らない
	&:empty {
		margin-bottom: -8px;
	}
}

.swatch {
	flex-shrink: 0;
	width: 14px;
	height: 14px;
	border-radius: 4px;
	background: var(--MI_THEME-warn);
}

.progress {
	width: 100%;
	accent-color: var(--MI_THEME-accent);
}

.howTo {
	margin: 0;
	padding-left: 1.5em;
}

.note,
.sub {
	font-size: 80%;
	opacity: 0.75;
}

.warn {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 6px;
	padding: 8px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-infoWarnBg);
	color: var(--MI_THEME-infoWarnFg);
	font-size: 85%;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
	white-space: pre-line;
}
</style>

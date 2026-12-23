<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 2 次元 CAE の編集ページ（Mech-Misskey で追加。mech.5。熱伝導は mech.6）。計算は画面の Web Worker だけで、サーバーには送らない（共有はノートに *.mechcae.json を添えて） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div :class="$style.layout">
			<div class="_panel" :class="[$style.panel, $style.main]">
				<div :class="$style.tabs">
					<button v-for="a in ANALYSES" :key="a" class="_button" :class="[$style.tab, analysis === a ? $style.active : null]" :aria-pressed="analysis === a" type="button" @click="analysis = a">{{ i18n.ts._mech._cae.analysis[a] }}</button>
				</div>
				<MkCaePanel :model="model" :analysis="analysis" :volFrac="volFrac" :highlight="selected" :ariaLabel="i18n.ts._mech._caeEditor.title" :temperature="temperature" canCouple @pick="onPick" @couple="onCouple"/>
				<div :class="$style.hint">{{ i18n.ts._mech._caeEditor.pickHint }}</div>
			</div>

			<div :class="$style.side">
				<!-- 選んだところ -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-pointer"></i> {{ selected == null ? i18n.ts._mech._caeEditor.nothingSelected : targetName(selected) }}</div>
					<MkSelect v-model="selectedKey" :items="targetItems" small>
						<template #label>{{ i18n.ts._mech._caeEditor.pickTarget }}</template>
					</MkSelect>
					<template v-if="selected != null">
						<template v-if="analysis === 'heat'">
							<div :class="$style.row">
								<span :class="$style.label">{{ i18n.ts._mech._caeEditor.heatBc }}</span>
								<button v-for="k in heatKindsFor(selected)" :key="k ?? 'none'" class="_button" :class="[$style.chip, (selectedHeat?.kind ?? null) === k ? $style.active : null]" :aria-pressed="(selectedHeat?.kind ?? null) === k" type="button" @click="setHeatKind(k)">{{ i18n.ts._mech._caeEditor.heatKinds[k ?? 'none'] }}</button>
							</div>
							<div v-if="selectedHeat != null" :class="$style.row">
								<MkInput v-if="selectedHeat.kind === 'temp'" :modelValue="selectedHeat.T" type="number" small :class="$style.num" @update:modelValue="v => setHeatPart('T', v)">
									<template #label>{{ i18n.ts._mech._caeEditor.heatT }}</template>
									<template #suffix>°C</template>
								</MkInput>
								<MkInput v-if="selectedHeat.kind === 'flux'" :modelValue="selectedHeat.q" type="number" small :class="$style.num" @update:modelValue="v => setHeatPart('q', v)">
									<template #label>{{ i18n.ts._mech._caeEditor.heatQ }}</template>
									<template #suffix>W/m²</template>
								</MkInput>
								<template v-if="selectedHeat.kind === 'conv'">
									<MkInput :modelValue="selectedHeat.h" type="number" small :class="$style.num" @update:modelValue="v => setHeatPart('h', v)">
										<template #label>{{ i18n.ts._mech._caeEditor.heatH }}</template>
										<template #suffix>W/(m²·K)</template>
									</MkInput>
									<MkInput :modelValue="selectedHeat.Tinf" type="number" small :class="$style.num" @update:modelValue="v => setHeatPart('Tinf', v)">
										<template #label>{{ i18n.ts._mech._caeEditor.heatTinf }}</template>
										<template #suffix>°C</template>
									</MkInput>
								</template>
							</div>
							<div :class="$style.note">{{ i18n.ts._mech._caeEditor.heatNote }}</div>
						</template>
						<template v-else>
							<div :class="$style.row">
								<span :class="$style.label">{{ i18n.ts._mech._caeEditor.support }}</span>
								<button v-for="f in FIXES" :key="f ?? 'none'" class="_button" :class="[$style.chip, supportOf(model, selected) === f ? $style.active : null]" :aria-pressed="supportOf(model, selected) === f" type="button" @click="setFix(f)">{{ f == null ? i18n.ts._mech._caeEditor.free : i18n.ts._mech._caeEditor.fix[f] }}</button>
							</div>
							<div :class="$style.row">
								<MkInput :modelValue="loadOf(model, selected).fx" type="number" small :class="$style.num" @update:modelValue="v => setLoadPart('fx', v)">
									<template #label>Fx</template>
									<template #suffix>N</template>
								</MkInput>
								<MkInput :modelValue="loadOf(model, selected).fy" type="number" small :class="$style.num" @update:modelValue="v => setLoadPart('fy', v)">
									<template #label>Fy</template>
									<template #suffix>N</template>
								</MkInput>
							</div>
							<div :class="$style.note">{{ selected.kind === 'edge' ? i18n.ts._mech._caeEditor.edgeLoadNote : selected.kind === 'hole' ? i18n.ts._mech._caeEditor.holeLoadNote : i18n.ts._mech._caeEditor.vertexLoadNote }}</div>
						</template>
						<template v-if="selected.kind === 'vertex' && model.outline[selected.i] != null">
							<div :class="$style.row">
								<MkInput :modelValue="model.outline[selected.i][0]" type="number" small :class="$style.num" @update:modelValue="v => setVertex(0, v)">
									<template #label>x</template>
									<template #suffix>mm</template>
								</MkInput>
								<MkInput :modelValue="model.outline[selected.i][1]" type="number" small :class="$style.num" @update:modelValue="v => setVertex(1, v)">
									<template #label>y</template>
									<template #suffix>mm</template>
								</MkInput>
							</div>
							<div :class="$style.row">
								<MkButton small :disabled="model.outline.length >= CAE_LIMITS.outlineVertices" @click="splitEdge(selected.i)"><i class="ti ti-plus"></i> {{ i18n.ts._mech._caeEditor.addVertex }}</MkButton>
								<MkButton small danger :disabled="model.outline.length <= 3" @click="deleteVertex(selected.i)"><i class="ti ti-trash"></i> {{ i18n.ts._mech._caeEditor.removeVertex }}</MkButton>
							</div>
						</template>
						<template v-if="selected.kind === 'edge'">
							<div :class="$style.row">
								<MkButton small :disabled="model.outline.length >= CAE_LIMITS.outlineVertices" @click="splitEdge(selected.i)"><i class="ti ti-plus"></i> {{ i18n.ts._mech._caeEditor.splitEdge }}</MkButton>
							</div>
						</template>
						<template v-if="selected.kind === 'hole' && model.holes[selected.i] != null">
							<div :class="$style.row">
								<MkInput v-for="key in HOLE_KEYS" :key="key" :modelValue="model.holes[selected.i][key]" type="number" small :class="$style.num" @update:modelValue="v => setHole(key, v)">
									<template #label>{{ key }}</template>
									<template #suffix>mm</template>
								</MkInput>
							</div>
							<MkButton small danger @click="deleteHole(selected.i)"><i class="ti ti-trash"></i> {{ i18n.ts._mech._caeEditor.removeHole }}</MkButton>
						</template>
					</template>
					<MkButton small :disabled="model.holes.length >= CAE_LIMITS.holes" @click="newHole"><i class="ti ti-circle-plus"></i> {{ i18n.ts._mech._caeEditor.addHole }}</MkButton>
				</div>

				<!-- 材料と条件 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-atom"></i> {{ i18n.ts._mech._caeEditor.material }}</div>
					<!-- 等方の材料と直交異方性の材料（mech.8）を同じ並びで選ぶ（mech.2、2026-12-16 のユーザーの要望） -->
					<div :class="$style.row">
						<button v-for="(mat, key) in CAE_MATERIALS" :key="key" class="_button" :class="[$style.chip, model.ortho == null && model.material.name === mat.name ? $style.active : null]" :aria-pressed="model.ortho == null && model.material.name === mat.name" type="button" @click="setMaterial(mat)">{{ mat.name }}</button>
						<button v-for="key in ORTHO_KEYS" :key="key" class="_button" :class="[$style.chip, model.ortho?.name === LAMINA_PRESETS[key].name ? $style.active : null]" :aria-pressed="model.ortho?.name === LAMINA_PRESETS[key].name" type="button" @click="setOrtho(key)">{{ key.toUpperCase() }}</button>
						<!-- 材料の定数を自分で入れる（mech.6）。今の材料の値から始め、変えた材料は名前に * が付く。直交異方性の間は使えない -->
						<button v-if="model.ortho == null" class="_button" :class="[$style.chip, matOpen || model.material.name.endsWith(CAE_MATERIAL_EDITED) ? $style.active : null]" :aria-pressed="matOpen || model.material.name.endsWith(CAE_MATERIAL_EDITED)" type="button" @click="toggleMatEdit"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._caeEditor.materialCustom }}</button>
					</div>
					<template v-if="model.ortho == null">
						<div :class="$style.note">{{ model.material.name }}: E = {{ fmt(model.material.E) }} MPa, ν = {{ fmt(model.material.nu) }}, ρ = {{ fmt(model.material.rho) }} kg/m³, α = {{ fmt(model.material.alpha) }} /K, σy = {{ fmt(model.material.sy) }} MPa</div>
						<template v-if="matOpen">
							<div :class="$style.row">
								<MkInput v-for="f in MAT_FIELDS" :key="f.key" :modelValue="matDraft[f.key]" type="number" :step="f.step" small :class="$style.num" @update:modelValue="v => setMatField(f.key, v)">
									<template #label>{{ i18n.ts._mech._caeEditor.materialKeys[f.key] }}</template>
									<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
								</MkInput>
							</div>
							<div v-if="matError != null" :class="$style.error">{{ matError }}</div>
							<div :class="$style.note">{{ i18n.ts._mech._caeEditor.materialNote }}</div>
						</template>
					</template>
					<template v-else>
						<div :class="$style.note">{{ model.ortho.name }}: E1 = {{ fmt(model.ortho.E1) }}, E2 = {{ fmt(model.ortho.E2) }}, G12 = {{ fmt(model.ortho.G12) }} MPa, ν12 = {{ fmt(model.ortho.nu12) }}, α1 = {{ fmt(model.ortho.a1) }}, α2 = {{ fmt(model.ortho.a2) }} /K, Xt = {{ fmt(model.ortho.Xt) }}, Xc = {{ fmt(model.ortho.Xc) }}, Yt = {{ fmt(model.ortho.Yt) }}, Yc = {{ fmt(model.ortho.Yc) }}, S = {{ fmt(model.ortho.S) }} MPa, ρ = {{ fmt(model.ortho.rho) }} kg/m³</div>
						<div :class="$style.row">
							<MkInput :modelValue="model.ortho.angle" type="number" small :class="$style.num" @update:modelValue="v => setOrthoAngle(v)">
								<template #label>{{ i18n.ts._mech._caeEditor.orthoAngle }}</template>
								<template #suffix>°</template>
							</MkInput>
							<!-- 積層（mech.2）。空なら一方向材の 1 枚 -->
							<MkInput :modelValue="layupDraft" type="text" small :class="$style.layup" placeholder="(0/±45/90)s" @update:modelValue="v => setLayup(v)">
								<template #label>{{ i18n.ts._mech._caeEditor.layup }}</template>
							</MkInput>
						</div>
						<div v-if="layupError" :class="$style.error">{{ i18n.ts._mech._caeEditor.layupInvalid }}</div>
						<div v-else-if="layupInfo != null" :class="$style.note">{{ layupInfo }}</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.orthoNote }}</div>
					</template>
					<div :class="$style.row">
						<MkInput :modelValue="model.thickness" type="number" small :class="$style.num" @update:modelValue="v => setNumber('thickness', v, 1e-3, 1e4)">
							<template #label>{{ i18n.ts._mech._caeEditor.thickness }}</template>
							<template #suffix>mm</template>
						</MkInput>
						<MkInput :modelValue="model.dT" type="number" small :class="$style.num" :disabled="temperature != null" @update:modelValue="v => setNumber('dT', v, -2000, 2000)">
							<template #label>ΔT</template>
							<template #suffix>K</template>
						</MkInput>
						<MkInput :modelValue="model.meshSize ?? 0" type="number" small :class="$style.num" @update:modelValue="v => setMeshSize(v)">
							<template #label>{{ i18n.ts._mech._caeEditor.meshSize }}</template>
							<template #suffix>mm</template>
						</MkInput>
					</div>
					<div :class="$style.note">{{ i18n.ts._mech._caeEditor.meshSizeNote }}</div>
					<!-- 熱伝導の温度を熱応力に使う（mech.11）。画面の中だけで、*.mechcae.json には保存しない -->
					<div v-if="thermal != null && analysis === 'static'" :class="$style.coupled">
						<div>{{ thermal.time == null ? i18n.ts._mech._caeEditor.coupledSteady : i18n.tsx._mech._caeEditor.coupledTime({ t: fmt(thermal.time, 3) }) }}</div>
						<div :class="$style.row">
							<MkInput :modelValue="tRef" type="number" small :class="$style.num" @update:modelValue="v => setTRef(v)">
								<template #label>{{ i18n.ts._mech._caeEditor.tRef }}</template>
								<template #suffix>°C</template>
							</MkInput>
							<MkButton small @click="thermal = null"><i class="ti ti-x"></i> {{ i18n.ts._mech._caeEditor.uncouple }}</MkButton>
						</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.coupledNote }}</div>
					</div>
					<div :class="$style.row">
						<span :class="$style.label">{{ i18n.ts._mech._caeEditor.plane }}</span>
						<button v-for="p in PLANES" :key="p" class="_button" :class="[$style.chip, model.plane === p ? $style.active : null]" :aria-pressed="model.plane === p" type="button" :disabled="p === 'strain' && model.ortho != null" @click="change(m => ({ ...m, plane: p }))">{{ i18n.ts._mech._caeEditor.planes[p] }}</button>
					</div>
					<template v-if="analysis === 'heat'">
						<div :class="$style.row">
							<MkInput :modelValue="heat.k" type="number" small :class="$style.num" @update:modelValue="v => setHeatProp('k', v, 1e-3, 1e4)">
								<template #label>{{ i18n.ts._mech._caeEditor.heatK }}</template>
								<template #suffix>W/(m·K)</template>
							</MkInput>
							<MkInput :modelValue="heat.c" type="number" small :class="$style.num" @update:modelValue="v => setHeatProp('c', v, 1, 1e5)">
								<template #label>{{ i18n.ts._mech._caeEditor.heatC }}</template>
								<template #suffix>J/(kg·K)</template>
							</MkInput>
						</div>
						<div :class="$style.row">
							<MkInput :modelValue="heat.time ?? 0" type="number" small :class="$style.num" @update:modelValue="v => setHeatTime(v)">
								<template #label>{{ i18n.ts._mech._caeEditor.heatTime }}</template>
								<template #suffix>s</template>
							</MkInput>
							<MkInput :modelValue="heat.T0" type="number" small :class="$style.num" @update:modelValue="v => setHeatProp('T0', v, -273, 1e4)">
								<template #label>{{ i18n.ts._mech._caeEditor.heatT0 }}</template>
								<template #suffix>°C</template>
							</MkInput>
						</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.heatTimeNote }}</div>
					</template>
					<div v-if="analysis === 'topology'" :class="$style.row">
						<MkInput v-model="volFracPercent" type="number" :min="10" :max="90" small :class="$style.num">
							<template #label>{{ i18n.ts._mech._caeEditor.volFrac }}</template>
							<template #suffix>%</template>
						</MkInput>
					</div>
				</div>

				<!-- ひな形 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-template"></i> {{ i18n.ts._mech._caeEditor.presets }}</div>
					<div :class="$style.row">
						<button v-for="p in CAE_PRESETS" :key="p" class="_button" :class="[$style.chip, presetPick === p ? $style.active : null]" :aria-pressed="presetPick === p" type="button" @click="pickPreset(p)">{{ i18n.ts._mech._cae.presets[p] }}</button>
					</div>
					<!-- 選んだひな形の寸法と荷重を入れて作る（$[cae] と同じ読み方で確かめる） -->
					<template v-if="presetPick != null">
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.presetDims[presetPick] }}</div>
						<div :class="$style.row">
							<MkInput v-for="k in Object.keys(presetDims)" :key="k" v-model="presetDims[k]" type="number" small :class="$style.num">
								<template #label>{{ k }}</template>
								<template #suffix>mm</template>
							</MkInput>
							<MkInput v-if="analysis !== 'heat'" v-model="presetLoad" type="number" small :class="$style.num">
								<template #label>{{ i18n.ts._mech._caeEditor.presetLoad }}</template>
								<template #suffix>N</template>
							</MkInput>
						</div>
						<div v-if="presetError" :class="$style.error">{{ i18n.ts._mech._caeEditor.presetInvalid }}</div>
						<div :class="$style.row">
							<MkButton small primary @click="buildPreset"><i class="ti ti-check"></i> {{ i18n.ts._mech._caeEditor.presetBuild }}</MkButton>
							<MkButton small @click="presetPick = null">{{ i18n.ts.cancel }}</MkButton>
						</div>
					</template>
				</div>

				<!-- 保存と共有 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-device-floppy"></i> {{ i18n.ts._mech._caeEditor.file }}</div>
					<div :class="$style.row">
						<MkButton small @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._caeEditor.save }}</MkButton>
						<MkButton small @click="openFile"><i class="ti ti-upload"></i> {{ i18n.ts._mech._caeEditor.open }}</MkButton>
						<MkButton v-if="$i != null" small @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._caeEditor.openDrive }}</MkButton>
						<MkButton v-if="$i != null" small primary :disabled="sharing || checkGeometry(model) !== 'ok'" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._caeEditor.share }}</MkButton>
					</div>
					<input ref="fileEl" type="file" :accept="`${CAE_FILE_SUFFIX},application/json`" style="display: none;" @change="onFileChosen"/>
					<div :class="$style.note">{{ i18n.ts._mech._caeEditor.fileNote }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { CAE_FILE_SUFFIX, CAE_HANDOFF_KEY, CAE_LIMITS, CAE_MATERIAL_EDITED, CAE_MATERIAL_INPUT_SCALE, CAE_MATERIAL_RANGE, CAE_MATERIALS, checkGeometry, densityOf, draftToMaterial, heatDefaults, materialProblem, materialToDraft, orthoLaminate, orthoPreset, validateCaeModel, withOrtho } from '@/utility/cae-model.js';
import { LAMINA_PRESETS, isSymmetric } from '@/utility/composite.js';
import type { LaminaKey } from '@/utility/composite.js';
import type { CaeHeat, CaeHeatBc, CaeHeatBcSpec, CaeMaterial, CaeMaterialKey, CaeModel, CaeOrtho, CaeTarget } from '@/utility/cae-model.js';
import { CAE_PRESETS, parseCaeMfm, presetDefaults, presetSource } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaePreset } from '@/utility/cae-presets.js';
import { addHole, heatBcOf, heatOf, insertVertex, loadOf, nearestTarget, removeHole, removeVertex, setHeatBc, setLoad, setSupport, supportOf } from '@/utility/cae-edit.js';
import { fmt } from '@/utility/mech-expr.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** MFM の $[cae] の中身（そこから開いたとき） */
	mfm?: string;
	/** handoff なら、添付の帯が sessionStorage に置いたモデルを読む */
	open?: string;
}>();

const ANALYSES: CaeAnalysis[] = ['static', 'modal', 'topology', 'heat'];
const FIXES = [null, 'x', 'y', 'xy'] as const;
const HOLE_KEYS = ['x', 'y', 'r'] as const;
const PLANES = ['stress', 'strain'] as const;

function initial(): { model: CaeModel; analysis: CaeAnalysis } {
	if (props.open === 'handoff') {
		try {
			const raw = window.sessionStorage.getItem(CAE_HANDOFF_KEY);
			window.sessionStorage.removeItem(CAE_HANDOFF_KEY);
			const m = raw != null && raw.length <= CAE_LIMITS.fileBytes ? validateCaeModel(JSON.parse(raw)) : null;
			if (m != null) return { model: m, analysis: 'static' };
		} catch {
			// 読めなければ既定の形
		}
	}
	if (props.mfm != null) {
		const p = parseCaeMfm(props.mfm);
		if (p != null) return { model: p.model, analysis: p.analysis };
	}
	return { model: parseCaeMfm('plate-hole')!.model, analysis: 'static' };
}

const start = initial();
const model = ref<CaeModel>(start.model);
const analysis = ref<CaeAnalysis>(start.analysis);
const selected = ref<CaeTarget | null>(null);
const volFracPercent = ref(50);
const volFrac = computed(() => Math.min(90, Math.max(10, Number(volFracPercent.value) || 50)) / 100);

function change(f: (m: CaeModel) => CaeModel): void {
	model.value = f(model.value);
}

function targetName(t: CaeTarget): string {
	return i18n.tsx._mech._caeEditor.target[t.kind]({ n: t.i + 1 });
}

// 選ぶ欄（キーボード・読み上げ用）。値は "edge:0" の形、空は何も選ばない
const targetItems = computed(() => [
	{ value: '', label: i18n.ts._mech._caeEditor.nothingSelected },
	...model.value.outline.map((_, i) => ({ value: `edge:${i}`, label: targetName({ kind: 'edge', i }) })),
	...model.value.holes.map((_, i) => ({ value: `hole:${i}`, label: targetName({ kind: 'hole', i }) })),
	...model.value.outline.map((_, i) => ({ value: `vertex:${i}`, label: targetName({ kind: 'vertex', i }) })),
]);
const selectedKey = computed<string>({
	get: () => selected.value == null ? '' : `${selected.value.kind}:${selected.value.i}`,
	set: (v) => {
		const m = /^(edge|hole|vertex):(\d+)$/.exec(v);
		selected.value = m == null ? null : { kind: m[1] as CaeTarget['kind'], i: Number(m[2]) };
	},
});

function onPick(p: { x: number; y: number }): void {
	selected.value = nearestTarget(model.value, p.x, p.y);
}

function toNumber(v: unknown): number | null {
	const n = typeof v === 'number' ? v : Number(v);
	return Number.isFinite(n) ? n : null;
}

function setFix(f: 'x' | 'y' | 'xy' | null): void {
	const t = selected.value;
	if (t == null) return;
	change(m => setSupport(m, t, f));
}

function setLoadPart(key: 'fx' | 'fy', v: unknown): void {
	const t = selected.value;
	const n = toNumber(v);
	if (t == null || n == null || Math.abs(n) > CAE_LIMITS.force) return;
	const cur = loadOf(model.value, t);
	change(m => setLoad(m, t, key === 'fx' ? n : cur.fx, key === 'fy' ? n : cur.fy));
}

function setVertex(axis: 0 | 1, v: unknown): void {
	const t = selected.value;
	const n = toNumber(v);
	if (t == null || t.kind !== 'vertex' || n == null || Math.abs(n) > CAE_LIMITS.coord) return;
	change(m => ({ ...m, outline: m.outline.map((p, i) => (i === t.i ? (axis === 0 ? [n, p[1]] : [p[0], n]) : p)) }));
}

function setHole(key: 'x' | 'y' | 'r', v: unknown): void {
	const t = selected.value;
	const n = toNumber(v);
	if (t == null || t.kind !== 'hole' || n == null || Math.abs(n) > CAE_LIMITS.coord || (key === 'r' && !(n > 0))) return;
	change(m => ({ ...m, holes: m.holes.map((h, i) => (i === t.i ? { ...h, [key]: n } : h)) }));
}

function setNumber(key: 'thickness' | 'dT', v: unknown, lo: number, hi: number): void {
	const n = toNumber(v);
	if (n == null || n < lo || n > hi) return;
	change(m => ({ ...m, [key]: n }));
}

//#region 熱の条件（mech.6）

const heat = computed(() => heatOf(model.value));

//#region 熱応力の連成（mech.11）

/** 熱伝導の結果から受け取った温度（画面の中だけ。保存しない）。key は受け取ったときの、温度を決める条件 */
const thermal = shallowRef<{ T: Float64Array; time: number | null; fingerprint: string; key: string } | null>(null);
/** 基準温度（応力が 0 になる温度）[°C]。受け取ったときは熱の初めの温度 */
const tRef = ref(20);

/** 温度の分布を決める条件（形・穴・メッシュの大きさ・熱の条件・密度）。替わったら受け取った温度を捨てる。支えと荷重は温度にもメッシュにも効かない */
const thermalKey = computed(() => JSON.stringify([model.value.outline, model.value.holes, model.value.meshSize, model.value.heat ?? null, densityOf(model.value)]));
watch(thermalKey, (k) => {
	if (thermal.value != null && thermal.value.key !== k) thermal.value = null;
});

function onCouple(t: { T: Float64Array; time: number | null; fingerprint: string }): void {
	thermal.value = { ...t, key: thermalKey.value };
	tRef.value = heat.value.T0;
	analysis.value = 'static';
}

function setTRef(v: unknown): void {
	const n = toNumber(v);
	if (n == null || n < -273 || n > 1e4) return;
	tRef.value = n;
}

/** 静解析に渡す温度の変化（熱伝導の温度 − 基準温度）。一様な ΔT とは足さない */
const temperature = computed(() => {
	const t = thermal.value;
	if (t == null || analysis.value !== 'static') return null;
	const dT = new Float64Array(t.T.length);
	for (let i = 0; i < dT.length; i++) dT[i] = t.T[i] - tRef.value;
	return { dT, fingerprint: t.fingerprint };
});
//#endregion
const selectedHeat = computed(() => (selected.value == null ? null : heatBcOf(model.value, selected.value)));

function heatKindsFor(t: CaeTarget): (CaeHeatBc['kind'] | null)[] {
	// 頂点には温度だけ
	return t.kind === 'vertex' ? [null, 'temp'] : [null, 'temp', 'flux', 'conv'];
}

function setHeatKind(kind: CaeHeatBc['kind'] | null): void {
	const t = selected.value;
	if (t == null) return;
	const cur = heatBcOf(model.value, t);
	if (cur != null && cur.kind === kind) return;
	const bc = kind === 'temp' ? { kind, T: 100 } : kind === 'flux' ? { kind, q: 1000 } : kind === 'conv' ? { kind, h: 25, Tinf: 20 } : null;
	change(m => setHeatBc(m, t, bc));
}

const HEAT_RANGES = { T: [-273, 1e4], q: [-1e9, 1e9], h: [1e-3, 1e6], Tinf: [-273, 1e4] } as const;

function setHeatPart(key: keyof typeof HEAT_RANGES, v: unknown): void {
	const t = selected.value;
	const n = toNumber(v);
	const cur = t == null ? null : heatBcOf(model.value, t);
	if (t == null || cur == null || n == null || n < HEAT_RANGES[key][0] || n > HEAT_RANGES[key][1] || !(key in cur)) return;
	const { target: _target, ...rest } = cur;
	change(m => setHeatBc(m, t, { ...rest, [key]: n } as CaeHeatBcSpec));
}

function setHeatProp(key: 'k' | 'c' | 'T0', v: unknown, lo: number, hi: number): void {
	const n = toNumber(v);
	if (n == null || n < lo || n > hi) return;
	change(m => ({ ...m, heat: { ...heatOf(m), [key]: n } as CaeHeat }));
}

function setHeatTime(v: unknown): void {
	const n = toNumber(v);
	if (n == null || n < 0 || n > 1e7) return;
	// 0 は定常
	change(m => ({ ...m, heat: { ...heatOf(m), time: n < 1e-3 ? null : n } }));
}

function setMaterial(mat: CaeMaterial): void {
	// 熱の条件があれば、熱伝導率と比熱も材料の値にする
	// 直交異方性の材料を選んでいたら外す（同じ並びで切り替える。mech.2）
	change(m => withOrtho({ ...m, material: { ...mat }, ...(m.heat != null ? { heat: { ...m.heat, ...heatDefaults(mat) } } : {}) }, null));
	if (matOpen.value) openMatDraft();
}
//#endregion

//#region 材料の定数を自分で入れる（mech.6）

/** 入れる欄。単位の倍率は CAE_MATERIAL_INPUT_SCALE。step は上下のボタンのステップ（ν は 0.01、α は 0.1。無いものはブラウザの 1）。MkInput は badInput だけを見るので、ステップに合わない値も入れられる */
const MAT_FIELDS: { key: CaeMaterialKey; unit: string; step?: number }[] = [
	{ key: 'E', unit: 'MPa' },
	{ key: 'nu', unit: '', step: 0.01 },
	{ key: 'rho', unit: 'kg/m³' },
	{ key: 'alpha', unit: '10⁻⁶/K', step: 0.1 },
	{ key: 'sy', unit: 'MPa' },
];
const matOpen = ref(false);
const matDraft = ref<Record<CaeMaterialKey, number>>({ E: 0, nu: 0, rho: 0, alpha: 0, sy: 0 });
const matError = ref<string | null>(null);

function openMatDraft(): void {
	matDraft.value = materialToDraft(model.value.material);
	matError.value = null;
}

function toggleMatEdit(): void {
	matOpen.value = !matOpen.value;
	if (matOpen.value) openMatDraft();
}

/**
 * 1 つの欄を変える。下書きの 5 つの欄の全部から材料を作り、成り立てば材料に入れる（名前に * を付ける）。
 * 成り立たなければ理由を出して材料は前のまま。はねた欄が下書きに残っている間は、ほかの欄を変えても理由を出し続ける
 */
function setMatField(key: CaeMaterialKey, v: unknown): void {
	// 欄を空にしたときは 0 と読まず、入っていないものとして理由を出す（Number('') は 0 になる）
	const n = v == null || (typeof v === 'string' && v.trim() === '') ? null : toNumber(v);
	matDraft.value = { ...matDraft.value, [key]: n ?? Number.NaN };
	const cur = model.value.material;
	const next = draftToMaterial(cur, matDraft.value);
	const problem = materialProblem(next);
	if (problem != null) {
		if (problem === 'syE') {
			matError.value = i18n.ts._mech._caeEditor.materialSyE;
		} else {
			const f = MAT_FIELDS.find(x => x.key === problem)!;
			const [lo, hi] = CAE_MATERIAL_RANGE[problem];
			const scale = CAE_MATERIAL_INPUT_SCALE[problem];
			matError.value = i18n.tsx._mech._caeEditor.materialRange({ name: i18n.ts._mech._caeEditor.materialKeys[problem], min: fmt(lo / scale), max: fmt(hi / scale), unit: f.unit });
		}
		return;
	}
	matError.value = null;
	// 何も変わっていなければ（同じ値を入れ直したときなど）、印を付けない
	if (next === cur) return;
	change(m => ({ ...m, material: next }));
}

//#endregion

//#region 直交異方性の材料（mech.8）

const ORTHO_KEYS = Object.keys(LAMINA_PRESETS) as LaminaKey[];

/** 例の材料を付ける。向きと積層は今の値を残す */
function setOrtho(key: LaminaKey): void {
	matOpen.value = false;
	change(m => withOrtho(m, { ...orthoPreset(key, m.ortho?.angle ?? 0), ...(m.ortho?.layup != null ? { layup: m.ortho.layup } : {}) }));
}

/** 積層の欄（mech.2）。読める並びになったときだけモデルに入れる。空にすると一方向材に戻す */
const layupDraft = ref(model.value.ortho?.layup ?? '');
const layupError = ref(false);
watch(() => model.value.ortho?.layup, v => {
	if (!layupError.value) layupDraft.value = v ?? '';
});

function setLayup(v: unknown): void {
	const src = String(v ?? '');
	layupDraft.value = src;
	const o = model.value.ortho;
	if (o == null) return;
	const rest: CaeOrtho = { ...o };
	delete rest.layup;
	if (src.trim() === '') {
		layupError.value = false;
		change(m => withOrtho(m, rest));
		return;
	}
	const next: CaeOrtho = { ...rest, layup: src.trim() };
	layupError.value = orthoLaminate(next) == null;
	if (!layupError.value) change(m => withOrtho(m, next));
}

const layupInfo = computed(() => {
	const o = model.value.ortho;
	if (o?.layup == null) return null;
	const L = orthoLaminate(o);
	if (L == null) return null;
	const sym = isSymmetric(L.r);
	return i18n.tsx._mech._caeEditor.layupInfo({ n: L.plies.length, plies: L.plies.map(a => `${fmt(a)}°`).join(' / ') }) + (sym ? '' : ` ${i18n.ts._mech._caeEditor.layupUnsym}`);
});

function setOrthoAngle(v: unknown): void {
	const n = toNumber(v);
	if (n == null || n < -90 || n > 90) return;
	change(m => (m.ortho != null ? withOrtho(m, { ...m.ortho, angle: n }) : m));
}

//#endregion

function setMeshSize(v: unknown): void {
	const n = toNumber(v);
	if (n == null || n < 0 || n > CAE_LIMITS.coord) return;
	// 0 は自動
	change(m => ({ ...m, meshSize: n === 0 ? null : n }));
}

function splitEdge(k: number): void {
	change(m => insertVertex(m, k));
	selected.value = { kind: 'vertex', i: k + 1 };
}

function deleteVertex(k: number): void {
	change(m => removeVertex(m, k));
	selected.value = null;
}

function newHole(): void {
	const xs = model.value.outline.map(p => p[0]);
	const ys = model.value.outline.map(p => p[1]);
	const size = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
	const x = (Math.max(...xs) + Math.min(...xs)) / 2;
	const y = (Math.max(...ys) + Math.min(...ys)) / 2;
	change(m => addHole(m, x, y, Math.max(size * 0.1, 1e-3)));
	selected.value = { kind: 'hole', i: model.value.holes.length - 1 };
}

function deleteHole(k: number): void {
	change(m => removeHole(m, k));
	selected.value = null;
}

const presetPick = ref<CaePreset | null>(null);
const presetDims = ref<Record<string, number>>({});
const presetLoad = ref(0);
const presetError = ref(false);

function pickPreset(p: CaePreset): void {
	const d = presetDefaults(p);
	presetPick.value = p;
	presetDims.value = d.dims;
	presetLoad.value = d.load;
	presetError.value = false;
}

async function buildPreset(): Promise<void> {
	const p = presetPick.value;
	if (p == null) return;
	// 熱の解析のときは、ひな形の熱の条件も付ける。読めない・形が成り立たない寸法は、今の形を置き換えない
	const src = presetSource(p, presetDims.value, presetLoad.value, analysis.value === 'heat');
	const next = src != null ? parseCaeMfm(src) : null;
	presetError.value = next == null;
	if (next == null) return;
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._caeEditor.presetConfirm });
	if (canceled) return;
	// 材料は今のものを残す（選んだ材料や自分で入れた定数を、形を作り直すたびに失わないように）。熱伝導率と比熱もその材料の値に
	const keep = model.value.material;
	const rebuilt = { ...next.model, material: keep, ...(next.model.heat != null ? { heat: { ...next.model.heat, ...heatDefaults(keep) } } : {}) };
	// 直交異方性の材料も残す（mech.8）
	model.value = model.value.ortho != null ? withOrtho(rebuilt, model.value.ortho) : rebuilt;
	if (matOpen.value) openMatDraft();
	selected.value = null;
	presetPick.value = null;
}

//#region 保存と共有

function saveFile(): void {
	const blob = new Blob([JSON.stringify(model.value, null, '\t')], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = `model${CAE_FILE_SUFFIX}`;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileEl = useTemplateRef('fileEl');

function openFile(): void {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event): Promise<void> {
	const input = ev.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = '';
	if (file == null) return;
	if (file.size > CAE_LIMITS.fileBytes) {
		os.alert({ type: 'error', text: i18n.ts._mech._caeFile.loadFailed });
		return;
	}
	loadText(await file.text());
}

async function loadDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	try {
		const buf = await fetchWithLimit(f.url, CAE_LIMITS.fileBytes);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._caeFile.loadFailed });
	}
}

function loadText(text: string): void {
	let next: CaeModel | null = null;
	try {
		next = validateCaeModel(JSON.parse(text));
	} catch {
		next = null;
	}
	if (next == null) {
		os.alert({ type: 'error', text: i18n.ts._mech._caeFile.loadFailed });
		return;
	}
	model.value = next;
	if (matOpen.value) openMatDraft();
	selected.value = null;
}

const sharing = ref(false);

async function share(): Promise<void> {
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(model.value)], { type: 'application/json' });
		const file = await uploadFile(blob, { name: `model${CAE_FILE_SUFFIX}` }).filePromise;
		os.post({ initialText: `${i18n.ts._mech._caeEditor.shareText}\n#MechCAE`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

definePage(() => ({
	title: i18n.ts._mech._caeEditor.title,
	icon: 'ti ti-chart-dots-3',
}));
</script>

<style lang="scss" module>
.layout {
	display: grid;
	grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
	gap: 12px;
	align-items: start;

	@media (max-width: 860px) {
		grid-template-columns: minmax(0, 1fr);
	}
}

.side {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.panel {
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.main {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 8px);

	@media (max-width: 860px) {
		position: static;
	}
}

.subtitle {
	font-weight: bold;
}

.tabs,
.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.tab,
.chip {
	padding: 3px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	font-size: 85%;
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.label {
	font-size: 85%;
	opacity: 0.8;
}

.num {
	width: 9em;
}

.layup {
	width: 14em;
}

.coupled {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 6px 8px;
	border: solid 1px var(--MI_THEME-accent);
	border-radius: 6px;
	font-size: 85%;
}

.note,
.hint {
	font-size: 80%;
	opacity: 0.75;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>

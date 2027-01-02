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
					<button v-for="a in CAE_ANALYSES" :key="a" class="_button" :class="[$style.tab, analysis === a ? $style.active : null]" :aria-pressed="analysis === a" type="button" @click="analysis = a">{{ i18n.ts._mech._cae.analysis[a] }}</button>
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
					<!-- 選ぶ所や解析を替えたら欄を作り直す（はねた値が、次に選んだ所の欄に残らないように） -->
					<div v-if="selected != null" :key="`${selectedKey}:${formKey}:${axisym}`" :class="$style.fields">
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
							<div v-for="e in errorsOf('heatLimit', 'T', 'q', 'h', 'Tinf')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
							<div :class="$style.note">{{ i18n.ts._mech._caeEditor.heatNote }}</div>
						</template>
						<template v-else>
							<div :class="$style.row">
								<span :class="$style.label">{{ i18n.ts._mech._caeEditor.support }}</span>
								<button v-for="f in FIXES" :key="f ?? 'none'" class="_button" :class="[$style.chip, supportOf(model, selected) === f ? $style.active : null]" :aria-pressed="supportOf(model, selected) === f" type="button" @click="setFix(f)">{{ f == null ? i18n.ts._mech._caeEditor.free : axisym ? i18n.ts._mech._caeEditor.fixAxisym[f] : i18n.ts._mech._caeEditor.fix[f] }}</button>
							</div>
							<div v-for="e in errorsOf('supportLimit')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
							<!-- 軸対称では、穴に荷重はかけられない（残っている荷重は、0 にして外せるように欄を出す。2026.12.0-mech.8） -->
							<div v-if="!axisym || selected.kind !== 'hole' || leftover.load || loadOf(model, selected).fx !== 0 || loadOf(model, selected).fy !== 0" :class="$style.row">
								<MkInput :modelValue="loadOf(model, selected).fx" type="number" small :class="$style.num" @update:modelValue="v => setLoadPart('fx', v)">
									<template #label>F{{ axisName('x') }}</template>
									<template #suffix>N</template>
								</MkInput>
								<MkInput :modelValue="loadOf(model, selected).fy" type="number" small :class="$style.num" @update:modelValue="v => setLoadPart('fy', v)">
									<template #label>F{{ axisName('y') }}</template>
									<template #suffix>N</template>
								</MkInput>
							</div>
							<!-- 圧力（2026.12.0-mech.8）。辺と穴だけ -->
							<div v-if="selected.kind !== 'vertex'" :class="$style.row">
								<MkInput :modelValue="pressureOf(model, selected)" type="number" small :class="$style.num" @update:modelValue="v => setPressureValue(v)">
									<template #label>{{ i18n.ts._mech._caeEditor.pressure }}</template>
									<template #suffix>MPa</template>
								</MkInput>
							</div>
							<div v-for="e in errorsOf('fx', 'fxLimit', 'fy', 'fyLimit', 'pressure', 'pressureLimit')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
							<div v-if="axisym" :class="$style.note">{{ selected.kind === 'hole' ? i18n.ts._mech._caeEditor.holeLoadNoteAxisym : selected.kind === 'edge' ? i18n.ts._mech._caeEditor.edgeLoadNoteAxisym : i18n.ts._mech._caeEditor.vertexLoadNoteAxisym }}</div>
							<div v-else :class="$style.note">{{ selected.kind === 'edge' ? i18n.ts._mech._caeEditor.edgeLoadNote : selected.kind === 'hole' ? i18n.ts._mech._caeEditor.holeLoadNote : i18n.ts._mech._caeEditor.vertexLoadNote }}</div>
							<div v-if="selected.kind !== 'vertex'" :class="$style.note">{{ i18n.ts._mech._caeEditor.pressureNote }}</div>
						</template>
						<template v-if="selected.kind === 'vertex' && model.outline[selected.i] != null">
							<div :class="$style.row">
								<MkInput :modelValue="model.outline[selected.i][0]" type="number" small :class="$style.num" @update:modelValue="v => setVertex(0, v)">
									<template #label>{{ axisName('x') }}</template>
									<template #suffix>mm</template>
								</MkInput>
								<MkInput :modelValue="model.outline[selected.i][1]" type="number" small :class="$style.num" @update:modelValue="v => setVertex(1, v)">
									<template #label>{{ axisName('y') }}</template>
									<template #suffix>mm</template>
								</MkInput>
							</div>
							<div v-for="e in errorsOf('x', 'y')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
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
									<template #label>{{ holeLabel(key) }}</template>
									<template #suffix>mm</template>
								</MkInput>
							</div>
							<div v-for="e in errorsOf('x', 'y', 'r')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
							<MkButton small danger @click="deleteHole(selected.i)"><i class="ti ti-trash"></i> {{ i18n.ts._mech._caeEditor.removeHole }}</MkButton>
						</template>
					</div>
					<MkButton small :disabled="model.holes.length >= CAE_LIMITS.holes" @click="newHole"><i class="ti ti-circle-plus"></i> {{ i18n.ts._mech._caeEditor.addHole }}</MkButton>
				</div>

				<!-- 材料と条件 -->
				<div :key="formKey" class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-atom"></i> {{ i18n.ts._mech._caeEditor.material }}</div>
					<!-- 等方の材料と直交異方性の材料（mech.8）を同じ並びで選ぶ（mech.2、2026-12-16 のユーザーの要望） -->
					<div :class="$style.row">
						<button v-for="(mat, key) in CAE_MATERIALS" :key="key" class="_button" :class="[$style.chip, model.ortho == null && model.material.name === mat.name ? $style.active : null]" :aria-pressed="model.ortho == null && model.material.name === mat.name" type="button" @click="setMaterial(mat)">{{ mat.name }}</button>
						<button v-for="key in ORTHO_KEYS" :key="key" class="_button" :class="[$style.chip, model.ortho?.name === LAMINA_PRESETS[key].name ? $style.active : null]" :aria-pressed="model.ortho?.name === LAMINA_PRESETS[key].name" type="button" :disabled="axisym" @click="setOrtho(key)">{{ key.toUpperCase() }}</button>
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
						<div v-for="e in errorsOf('angle')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
						<div v-if="layupError" :class="$style.error">{{ i18n.ts._mech._caeEditor.layupInvalid }}</div>
						<div v-else-if="layupInfo != null" :class="$style.note">{{ layupInfo }}</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.orthoNote }}</div>
					</template>
					<div :class="$style.row">
						<!-- 軸対称では板の厚さを使わない（2026.12.0-mech.8） -->
						<MkInput v-if="!axisym" :modelValue="model.thickness" type="number" small :class="$style.num" @update:modelValue="v => setNumber('thickness', v, CAE_LENGTH_MIN, 1e4)">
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
					<div v-for="e in errorsOf('thickness', 'dT', 'meshSize')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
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
						<div v-for="e in errorsOf('tRef')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.coupledNote }}</div>
					</div>
					<div :class="$style.row">
						<span :class="$style.label">{{ i18n.ts._mech._caeEditor.plane }}</span>
						<button v-for="p in PLANES" :key="p" class="_button" :class="[$style.chip, model.plane === p ? $style.active : null]" :aria-pressed="model.plane === p" type="button" :disabled="p !== 'stress' && model.ortho != null" @click="setPlane(p)">{{ i18n.ts._mech._caeEditor.planes[p] }}</button>
					</div>
					<template v-if="axisym">
						<div v-if="axisymIssue != null" role="alert" :class="$style.error">{{ axisymIssue }}</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.planeNoteAxisym }}</div>
					</template>
					<template v-if="analysis === 'heat'">
						<div :class="$style.row">
							<MkInput :key="`k${matKey}`" :modelValue="heat.k" type="number" small :class="$style.num" @update:modelValue="v => setHeatProp('k', v, 1e-3, 1e4)">
								<template #label>{{ i18n.ts._mech._caeEditor.heatK }}</template>
								<template #suffix>W/(m·K)</template>
							</MkInput>
							<MkInput :key="`c${matKey}`" :modelValue="heat.c" type="number" small :class="$style.num" @update:modelValue="v => setHeatProp('c', v, 1, 1e5)">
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
						<div v-for="e in errorsOf('k', 'c', 'time', 'T0')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
						<div :class="$style.note">{{ i18n.ts._mech._caeEditor.heatTimeNote }}</div>
					</template>
					<template v-if="analysis === 'topology'">
						<div :class="$style.row">
							<MkInput :modelValue="volFracPercent" type="number" :min="10" :max="90" small :class="$style.num" @update:modelValue="v => setVolFrac(v)">
								<template #label>{{ i18n.ts._mech._caeEditor.volFrac }}</template>
								<template #suffix>%</template>
							</MkInput>
						</div>
						<div v-for="e in errorsOf('volFrac')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
					</template>
				</div>

				<!-- 体積力（2026.12.0-mech.8）。熱伝導では使わない -->
				<div v-if="analysis !== 'heat'" :key="`body${formKey}`" class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-arrow-big-down-lines"></i> {{ i18n.ts._mech._caeEditor.body }}</div>
					<div :class="$style.row">
						<button class="_button" :class="[$style.chip, isGravity ? $style.active : null]" :aria-pressed="isGravity" type="button" @click="toggleGravity">{{ i18n.ts._mech._caeEditor.gravity }}</button>
						<!-- 軸対称で使えるのは、軸の向きの加速度と、軸のまわりの回転だけ。使えない欄は、残っている値を 0 に戻すときだけ出す（2026.12.0-mech.8） -->
						<MkInput v-if="!axisym || leftover.ax || body.ax !== 0" :key="`ax${axisym}`" :modelValue="body.ax" type="number" small :class="$style.num" @update:modelValue="v => setAccel('ax', v)">
							<template #label>{{ i18n.ts._mech._caeEditor.accelX }}</template>
							<template #suffix>m/s²</template>
						</MkInput>
						<MkInput :key="`ay${gravityKey}`" :modelValue="body.ay" type="number" small :class="$style.num" @update:modelValue="v => setAccel('ay', v)">
							<template #label>{{ axisym ? i18n.ts._mech._caeEditor.accelZ : i18n.ts._mech._caeEditor.accelY }}</template>
							<template #suffix>m/s²</template>
						</MkInput>
					</div>
					<div :class="$style.row">
						<MkInput :modelValue="rpmOf(body.omega)" type="number" small :class="$style.num" @update:modelValue="v => setRpm(v)">
							<template #label>{{ i18n.ts._mech._caeEditor.spin }}</template>
							<template #suffix>min⁻¹</template>
						</MkInput>
						<template v-if="body.omega !== 0">
							<MkInput v-if="!axisym || leftover.cx || body.cx !== 0" :key="`cx${axisym}`" :modelValue="body.cx" type="number" small :class="$style.num" @update:modelValue="v => setSpinCenter('cx', v)">
								<template #label>{{ i18n.ts._mech._caeEditor.spinX }}</template>
								<template #suffix>mm</template>
							</MkInput>
							<MkInput v-if="!axisym" :modelValue="body.cy" type="number" small :class="$style.num" @update:modelValue="v => setSpinCenter('cy', v)">
								<template #label>{{ i18n.ts._mech._caeEditor.spinY }}</template>
								<template #suffix>mm</template>
							</MkInput>
						</template>
					</div>
					<div v-for="e in errorsOf('ax', 'ay', 'rpm', 'cx', 'cy')" :key="e" role="alert" :class="$style.error">{{ e }}</div>
					<div :class="$style.note">{{ axisym ? i18n.ts._mech._caeEditor.bodyNoteAxisym : i18n.ts._mech._caeEditor.bodyNote }}</div>
				</div>

				<!-- ひな形 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-template"></i> {{ i18n.ts._mech._caeEditor.presets }}</div>
					<div :class="$style.row">
						<button v-for="p in presetsHere" :key="p" class="_button" :class="[$style.chip, presetPick === p ? $style.active : null]" :aria-pressed="presetPick === p" type="button" @click="pickPreset(p)">{{ i18n.ts._mech._cae.presets[p] }}</button>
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
								<template #label>{{ PRESET_LOADS[presetPick].key === 'rpm' ? i18n.ts._mech._caeEditor.spin : PRESET_LOADS[presetPick].key === 'pin' ? i18n.ts._mech._cae.loadPin : i18n.ts._mech._caeEditor.presetLoad }}</template>
								<template #suffix>{{ PRESET_LOADS[presetPick].unit }}</template>
							</MkInput>
						</div>
						<div v-if="presetError" :class="$style.error">{{ presetOrtho === 'skewed' ? i18n.ts._mech._caeEditor.presetSkewed : presetOrtho === 'axisym' ? i18n.ts._mech._caeEditor.presetAxisymOrtho : i18n.ts._mech._caeEditor.presetInvalid }}</div>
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
					<div v-if="modelVersion(model) === 3" :class="$style.note">{{ i18n.ts._mech._caeEditor.version3Note }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { CAE_FILE_SUFFIX, CAE_HANDOFF_KEY, CAE_LENGTH_MIN, CAE_LIMITS, CAE_MATERIAL_EDITED, CAE_MATERIAL_INPUT_SCALE, CAE_MATERIAL_RANGE, CAE_MATERIALS, axisymProblem, checkGeometry, draftToMaterial, finalizeModel, heatDefaults, isAxisym, isNewerCaeModel, materialProblem, materialToDraft, modelVersion, orthoLaminate, orthoPreset, tooSmallLengths, validateCaeModel, withOrtho, withPlane } from '@/utility/cae-model.js';
import { LAMINA_PRESETS, isSymmetric } from '@/utility/composite.js';
import type { LaminaKey } from '@/utility/composite.js';
import type { CaeHeat, CaeHeatBc, CaeHeatBcSpec, CaeMaterial, CaeMaterialKey, CaeModel, CaeOrtho, CaePlane, CaeTarget } from '@/utility/cae-model.js';
import { CAE_ANALYSES, CAE_PRESETS, EDITOR_LOAD, PRESET_ANALYSES, PRESET_LOADS, analysisProblem, parseCaeMfm, presetDefaults, presetOrthoProblem, presetSource } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaePreset } from '@/utility/cae-presets.js';
import { addHole, bodyOf, canHeatBc, canSupport, heatBcOf, heatOf, insertVertex, loadCount, loadOf, nearestTarget, pressureOf, removeHole, removeVertex, setBody, setHeatBc, setLoad, setPressure, setSupport, supportOf, thermalKey } from '@/utility/cae-edit.js';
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

const FIXES = [null, 'x', 'y', 'xy'] as const;
const HOLE_KEYS = ['x', 'y', 'r'] as const;
const PLANES = ['stress', 'strain', 'axisym'] as const satisfies readonly CaePlane[];

/** ほかの画面が sessionStorage に置いたモデルを受け取る（1 回だけ）。無いか読めなければ null */
function takeHandoff(): CaeModel | null {
	if (props.open !== 'handoff') return null;
	try {
		const raw = window.sessionStorage.getItem(CAE_HANDOFF_KEY);
		window.sessionStorage.removeItem(CAE_HANDOFF_KEY);
		return raw != null && raw.length <= CAE_LIMITS.fileBytes ? validateCaeModel(JSON.parse(raw)) : null;
	} catch {
		return null;
	}
}

function initial(): { model: CaeModel; analysis: CaeAnalysis } {
	const m = takeHandoff();
	if (m != null) return { model: m, analysis: 'static' };
	if (props.mfm != null) {
		const p = parseCaeMfm(props.mfm);
		if (p != null) return { model: p.model, analysis: p.analysis };
	}
	return { model: parseCaeMfm(`plate-hole load=${EDITOR_LOAD['plate-hole']}`)!.model, analysis: 'static' };
}

const start = initial();
const model = ref<CaeModel>(start.model);
/** 開いたときのままの形。直していなければ、別の形を受け取っても確認しない */
let untouched = JSON.stringify(start.model);
const analysis = ref<CaeAnalysis>(start.analysis);
const selected = ref<CaeTarget | null>(null);
const volFracPercent = ref(50);
const volFrac = computed(() => volFracPercent.value / 100);

function change(f: (m: CaeModel) => CaeModel): void {
	model.value = f(model.value);
}

//#region 軸対称（2026.12.0-mech.8）

const axisym = computed(() => isAxisym(model.value));
/** 軸対称として解けない理由の文。材料と条件の欄にも出す（計算の側と同じもの。条件は、いまの計算で使うものだけ） */
const axisymIssue = computed(() => {
	if (!axisym.value || checkGeometry(model.value) === 'target') return null;
	const shape = axisymProblem(model.value);
	if (shape != null) return i18n.ts._mech._cae.geometry[shape];
	const problem = analysisProblem(model.value, analysis.value);
	return problem == null || problem === 'axisymOnly' ? null : i18n.ts._mech._cae.errors[problem];
});

/** 座標と力の向きの名前。軸対称では x が半径 r、y が軸 z */
function axisName(axis: 'x' | 'y'): string {
	if (!axisym.value) return axis;
	return axis === 'x' ? 'r' : 'z';
}

/** 穴の欄の名前。軸対称では、座標の r と穴の半径がまぎれないようにする */
function holeLabel(key: 'x' | 'y' | 'r'): string {
	if (key !== 'r') return axisName(key);
	return axisym.value ? i18n.ts._mech._caeEditor.holeRadius : key;
}

function setPlane(plane: CaePlane): void {
	if (isAxisym({ plane }) !== axisym.value) {
		// 出なくなる欄と、向きの名前が替わる欄の理由を消す（欄も作り直すので、はねた値も消える）。
		// パネルごと作り直すと、押したボタンの焦点が消えるので、formKey は使わない
		clearErrors('supportLimit', 'heatLimit', 'thickness', 'fx', 'fxLimit', 'fy', 'fyLimit', 'pressure', 'pressureLimit', 'x', 'y', 'r', 'T', 'q', 'h', 'Tinf', 'ax', 'ay', 'cx', 'cy');
		gravityKey.value++;
	}
	change(m => withPlane(m, plane));
}

//#endregion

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

//#region 数の欄の確かめ

/** 欄ごとの、はねた理由（はねた値は使わず、前の値のまま） */
const fieldErrors = ref<Record<string, string>>({});
/** 欄を作り直すための番号。はねた値が欄に残ったまま、理由だけが消えないように、両方を一緒に消す */
const formKey = ref(0);
/** 材料を選ぶと値が変わる欄だけを作り直すための番号（パネルごと作り直すと、押したボタンの焦点が消える） */
const matKey = ref(0);

function resetFields(): void {
	fieldErrors.value = {};
	formKey.value++;
}

function clearErrors(...keys: string[]): void {
	fieldErrors.value = Object.fromEntries(Object.entries(fieldErrors.value).filter(([k]) => !keys.includes(k)));
}

function errorsOf(...keys: string[]): string[] {
	return keys.flatMap(k => (k in fieldErrors.value ? [fieldErrors.value[k]] : []));
}

/**
 * 欄の値を数にして範囲を確かめる。数でない（空を含む）か範囲の外なら、理由を出して null。
 * 範囲はファイルを読むとき（validateCaeModel）と同じにする（ここで入れられた値が、保存したファイルで読めなくならないように）。
 * zero は、下限より小さくても 0 だけは特別な意味（自動・定常）で許す欄
 */
function readField(key: string, name: string, v: unknown, lo: number, hi: number, unit: string, zero = false): number | null {
	const n = v == null || (typeof v === 'string' && v.trim() === '') ? null : toNumber(v);
	const ok = n != null && ((n >= lo && n <= hi) || (zero && n === 0));
	if (ok) {
		clearErrors(key);
		return n;
	}
	const range = { name, min: fmt(lo), max: fmt(hi), unit };
	fieldErrors.value = { ...fieldErrors.value, [key]: zero ? i18n.tsx._mech._caeEditor.fieldRangeZero(range) : i18n.tsx._mech._caeEditor.fieldRange(range) };
	return null;
}

function setVolFrac(v: unknown): void {
	const n = readField('volFrac', i18n.ts._mech._caeEditor.volFrac, v, 10, 90, '%');
	if (n != null) volFracPercent.value = n;
}

watch(analysis, resetFields);
// 選んだところの欄だけ作り直すので、その理由だけを消す
watch(selectedKey, () => clearErrors('supportLimit', 'heatLimit', 'fx', 'fxLimit', 'fy', 'fyLimit', 'pressure', 'pressureLimit', 'x', 'y', 'r', 'T', 'q', 'h', 'Tinf'));

//#endregion

function setFix(f: 'x' | 'y' | 'xy' | null): void {
	const t = selected.value;
	if (t == null) return;
	if (f != null && !canSupport(model.value, t)) {
		fieldErrors.value = { ...fieldErrors.value, supportLimit: i18n.tsx._mech._caeEditor.supportLimit({ max: CAE_LIMITS.supports }) };
		return;
	}
	clearErrors('supportLimit');
	change(m => setSupport(m, t, f));
}

function setLoadPart(key: 'fx' | 'fy', v: unknown): void {
	const t = selected.value;
	if (t == null) return;
	const name = `F${axisName(key === 'fx' ? 'x' : 'y')}`;
	const n = readField(key, name, v, -CAE_LIMITS.force, CAE_LIMITS.force, 'N');
	if (n == null) return;
	const cur = loadOf(model.value, t);
	const isNew = cur.fx === 0 && cur.fy === 0;
	if (!checkLoadRoom(`${key}Limit`, name, isNew && n !== 0)) return;
	change(m => setLoad(m, t, key === 'fx' ? n : cur.fx, key === 'fy' ? n : cur.fy));
}

/** 荷重と圧力を足せる数が残っているか（残っていなければ理由を出す。理由は欄ごとに分け、自分の欄が通ったときだけ消す。2026.12.0-mech.8） */
function checkLoadRoom(key: 'fxLimit' | 'fyLimit' | 'pressureLimit', name: string, adding: boolean): boolean {
	if (adding && loadCount(model.value) >= CAE_LIMITS.loads) {
		fieldErrors.value = { ...fieldErrors.value, [key]: i18n.tsx._mech._caeEditor.loadLimit({ name, max: CAE_LIMITS.loads }) };
		return false;
	}
	clearErrors(key);
	return true;
}

//#region 圧力と体積力（2026.12.0-mech.8）

const body = computed(() => bodyOf(model.value));
/**
 * 軸対称では使えない値が、欄を出したときに残っていたか。0 に直した瞬間に欄が消えると焦点が失われるので、
 * 選ぶ所・考え方・形を替えるまでは欄を残す
 */
const leftover = ref({ load: false, ax: false, cx: false });
watch([axisym, selectedKey, formKey], () => {
	const l = selected.value == null ? null : loadOf(model.value, selected.value);
	leftover.value = { load: l != null && (l.fx !== 0 || l.fy !== 0), ax: body.value.ax !== 0, cx: body.value.cx !== 0 };
}, { immediate: true });

function setPressureValue(v: unknown): void {
	const t = selected.value;
	if (t == null || t.kind === 'vertex') return;
	const n = readField('pressure', i18n.ts._mech._caeEditor.pressure, v, -CAE_LIMITS.pressure, CAE_LIMITS.pressure, 'MPa');
	if (n == null) return;
	if (!checkLoadRoom('pressureLimit', i18n.ts._mech._caeEditor.pressure, pressureOf(model.value, t) === 0 && n !== 0)) return;
	change(m => setPressure(m, t, n));
}

/** 重力加速度の標準の値 [m/s²] */
const STANDARD_GRAVITY = 9.80665;
const isGravity = computed(() => body.value.ay === -STANDARD_GRAVITY);
/** ay の欄だけを作り直すための番号（はねた値が欄に残ったまま、理由だけが消えないように） */
const gravityKey = ref(0);

/** ay だけを重力にする・0 に戻す（横の加速度は残す） */
function toggleGravity(): void {
	clearErrors('ay');
	gravityKey.value++;
	const on = isGravity.value;
	change(m => setBody(m, { ay: on ? 0 : -STANDARD_GRAVITY }));
}

function setAccel(key: 'ax' | 'ay', v: unknown): void {
	const n = readField(key, key === 'ax' ? i18n.ts._mech._caeEditor.accelX : axisym.value ? i18n.ts._mech._caeEditor.accelZ : i18n.ts._mech._caeEditor.accelY, v, -CAE_LIMITS.accel, CAE_LIMITS.accel, 'm/s²');
	if (n != null) change(m => setBody(m, { [key]: n }));
}

/** 角速度 [rad/s] を欄の回転数 [min⁻¹] にする（12 桁で丸めて、端の数を見せない） */
function rpmOf(omega: number): number {
	return Number((omega * 60 / (2 * Math.PI)).toPrecision(12));
}

function setRpm(v: unknown): void {
	// 上限は角速度の上限を切り捨てた値
	const max = Math.floor(CAE_LIMITS.omega * 60 / (2 * Math.PI) / 1e4) * 1e4;
	const n = readField('rpm', i18n.ts._mech._caeEditor.spin, v, -max, max, 'min⁻¹');
	if (n == null) return;
	if (n === 0) clearErrors('cx', 'cy');
	change(m => setBody(m, { omega: n * 2 * Math.PI / 60 }));
}

function setSpinCenter(key: 'cx' | 'cy', v: unknown): void {
	const n = readField(key, key === 'cx' ? i18n.ts._mech._caeEditor.spinX : i18n.ts._mech._caeEditor.spinY, v, -CAE_LIMITS.coord, CAE_LIMITS.coord, 'mm');
	if (n != null) change(m => setBody(m, { [key]: n }));
}

//#endregion

function setVertex(axis: 0 | 1, v: unknown): void {
	const t = selected.value;
	if (t == null || t.kind !== 'vertex') return;
	const key = axis === 0 ? 'x' : 'y';
	const n = readField(key, axisName(key), v, -CAE_LIMITS.coord, CAE_LIMITS.coord, 'mm');
	if (n == null) return;
	change(m => ({ ...m, outline: m.outline.map((p, i) => (i === t.i ? (axis === 0 ? [n, p[1]] : [p[0], n]) : p)) }));
}

function setHole(key: 'x' | 'y' | 'r', v: unknown): void {
	const t = selected.value;
	if (t == null || t.kind !== 'hole') return;
	const n = readField(key, holeLabel(key), v, key === 'r' ? CAE_LENGTH_MIN : -CAE_LIMITS.coord, CAE_LIMITS.coord, 'mm');
	if (n == null) return;
	change(m => ({ ...m, holes: m.holes.map((h, i) => (i === t.i ? { ...h, [key]: n } : h)) }));
}

function setNumber(key: 'thickness' | 'dT', v: unknown, lo: number, hi: number): void {
	const n = readField(key, key === 'dT' ? 'ΔT' : i18n.ts._mech._caeEditor.thickness, v, lo, hi, key === 'dT' ? 'K' : 'mm');
	if (n == null) return;
	change(m => ({ ...m, [key]: n }));
}

//#region 熱の条件（mech.6）

const heat = computed(() => heatOf(model.value));

//#region 熱応力の連成（mech.11）

/** 熱伝導の結果から受け取った温度（画面の中だけ。保存しない）。key は受け取ったときの、温度を決める条件 */
const thermal = shallowRef<{ T: Float64Array; time: number | null; fingerprint: string; key: string } | null>(null);
/** 基準温度（応力が 0 になる温度）[°C]。受け取ったときは熱の初めの温度 */
const tRef = ref(20);

/** 温度の分布を決める条件の印。替わったら受け取った温度を捨てる（平面で解いた温度を、軸対称の応力に使わないためにも） */
const currentThermalKey = computed(() => thermalKey(model.value));
watch(currentThermalKey, (k) => {
	if (thermal.value != null && thermal.value.key !== k) thermal.value = null;
});

function onCouple(t: { T: Float64Array; time: number | null; fingerprint: string }): void {
	thermal.value = { ...t, key: currentThermalKey.value };
	tRef.value = heat.value.T0;
	analysis.value = 'static';
}

function setTRef(v: unknown): void {
	const n = readField('tRef', i18n.ts._mech._caeEditor.tRef, v, -273, 1e4, '°C');
	if (n != null) tRef.value = n;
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
	if (kind != null && !canHeatBc(model.value, t)) {
		fieldErrors.value = { ...fieldErrors.value, heatLimit: i18n.tsx._mech._caeEditor.heatBcLimit({ max: CAE_LIMITS.heatBcs }) };
		return;
	}
	clearErrors('heatLimit', 'T', 'q', 'h', 'Tinf');
	const bc = kind === 'temp' ? { kind, T: 100 } : kind === 'flux' ? { kind, q: 1000 } : kind === 'conv' ? { kind, h: 25, Tinf: 20 } : null;
	change(m => setHeatBc(m, t, bc));
}

const HEAT_RANGES = { T: [-273, 1e4], q: [-1e9, 1e9], h: [1e-3, 1e6], Tinf: [-273, 1e4] } as const;
const HEAT_LABELS = { T: ['heatT', '°C'], q: ['heatQ', 'W/m²'], h: ['heatH', 'W/(m²·K)'], Tinf: ['heatTinf', '°C'] } as const;

function setHeatPart(key: keyof typeof HEAT_RANGES, v: unknown): void {
	const t = selected.value;
	const cur = t == null ? null : heatBcOf(model.value, t);
	if (t == null || cur == null || !(key in cur)) return;
	const [label, unit] = HEAT_LABELS[key];
	const n = readField(key, i18n.ts._mech._caeEditor[label], v, HEAT_RANGES[key][0], HEAT_RANGES[key][1], unit);
	if (n == null) return;
	const { target: _target, ...rest } = cur;
	change(m => setHeatBc(m, t, { ...rest, [key]: n } as CaeHeatBcSpec));
}

function setHeatProp(key: 'k' | 'c' | 'T0', v: unknown, lo: number, hi: number): void {
	const name = key === 'k' ? i18n.ts._mech._caeEditor.heatK : key === 'c' ? i18n.ts._mech._caeEditor.heatC : i18n.ts._mech._caeEditor.heatT0;
	const n = readField(key, name, v, lo, hi, key === 'k' ? 'W/(m·K)' : key === 'c' ? 'J/(kg·K)' : '°C');
	if (n == null) return;
	change(m => ({ ...m, heat: { ...heatOf(m), [key]: n } as CaeHeat }));
}

function setHeatTime(v: unknown): void {
	// 0 は定常
	const n = readField('time', i18n.ts._mech._caeEditor.heatTime, v, 1e-3, 1e7, 's', true);
	if (n == null) return;
	change(m => ({ ...m, heat: { ...heatOf(m), time: n === 0 ? null : n } }));
}

function setMaterial(mat: CaeMaterial): void {
	clearErrors('k', 'c', 'angle');
	matKey.value++;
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
	const n = readField('angle', i18n.ts._mech._caeEditor.orthoAngle, v, -90, 90, '°');
	if (n == null) return;
	change(m => (m.ortho != null ? withOrtho(m, { ...m.ortho, angle: n }) : m));
}

//#endregion

function setMeshSize(v: unknown): void {
	// 0 は自動
	const n = readField('meshSize', i18n.ts._mech._caeEditor.meshSize, v, CAE_LENGTH_MIN, CAE_LIMITS.coord, 'mm', true);
	if (n == null) return;
	change(m => ({ ...m, meshSize: n === 0 ? null : n }));
}

function splitEdge(k: number): void {
	// 圧力のある辺は両方の半分に圧力をかけるので、枠が要る（足りないと合力が黙って半分になる）
	if (!checkLoadRoom('pressureLimit', i18n.ts._mech._caeEditor.pressure, pressureOf(model.value, { kind: 'edge', i: k }) !== 0)) return;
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
	change(m => addHole(m, x, y, Math.max(size * 0.1, CAE_LENGTH_MIN)));
	selected.value = { kind: 'hole', i: model.value.holes.length - 1 };
}

function deleteHole(k: number): void {
	change(m => removeHole(m, k));
	selected.value = null;
}

const presetPick = ref<CaePreset | null>(null);
/** いまの計算の種類で使えるひな形（2026.12.0-mech.8） */
const presetsHere = computed(() => CAE_PRESETS.filter(p => PRESET_ANALYSES[p].includes(analysis.value)));
watch(presetsHere, list => {
	if (presetPick.value != null && !list.includes(presetPick.value)) presetPick.value = null;
});
const presetDims = ref<Record<string, number>>({});
const presetLoad = ref(0);
const presetError = ref(false);
/** 今の直交異方性の材料では、そのひな形を作れない理由（2026.12.0-mech.8） */
const presetOrtho = ref<ReturnType<typeof presetOrthoProblem>>(null);

function pickPreset(p: CaePreset): void {
	const d = presetDefaults(p);
	presetPick.value = p;
	presetDims.value = d.dims;
	presetLoad.value = EDITOR_LOAD[p];
	presetError.value = false;
}

async function buildPreset(): Promise<void> {
	const p = presetPick.value;
	if (p == null) return;
	// 熱の解析のときは、ひな形の熱の条件も付ける。読めない・形が成り立たない寸法は、今の形を置き換えない
	const src = presetSource(p, presetDims.value, presetLoad.value, analysis.value === 'heat');
	let next = src != null ? parseCaeMfm(src) : null;
	// 保存したファイルで読めない寸法（小さすぎる穴など）も断る
	if (next != null && validateCaeModel(next.model) == null) next = null;
	// 4 分の 1 だけを解く形と軸対称の形には、使えない直交異方性の材料がある（2026.12.0-mech.8）
	presetOrtho.value = presetOrthoProblem(p, model.value.ortho);
	presetError.value = next == null || presetOrtho.value != null;
	if (next == null || presetOrtho.value != null) return;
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
	resetFields();
}

//#region 保存と共有

/** 保存・共有するモデル。保存しても開けないもの（成り立たない形や、範囲の外の値）は、理由を出して null */
function modelForFile(): CaeModel | null {
	const shape = checkGeometry(model.value);
	const m = finalizeModel(model.value);
	if (shape === 'ok' && validateCaeModel(m) != null) return m;
	const small = tooSmallLengths(m);
	os.alert({
		type: 'error',
		text: shape !== 'ok' ? i18n.ts._mech._cae.geometry[shape]
			: small.length > 0 ? i18n.tsx._mech._caeEditor.saveTooSmall({ names: small.map(k => i18n.ts._mech._caeEditor[k]).join(i18n.ts._mech._punct.sep), min: CAE_LENGTH_MIN })
			: i18n.ts._mech._caeEditor.saveInvalid,
	});
	return null;
}

function saveFile(): void {
	const m = modelForFile();
	if (m == null) return;
	const blob = new Blob([JSON.stringify(m, null, '\t')], { type: 'application/json' });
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
	let newer = false;
	try {
		const json: unknown = JSON.parse(text);
		newer = isNewerCaeModel(json);
		next = validateCaeModel(json);
	} catch {
		next = null;
	}
	if (next == null) {
		os.alert({ type: 'error', text: newer ? i18n.ts._mech._caeFile.newer : i18n.ts._mech._caeFile.loadFailed });
		return;
	}
	openModel(next);
}

function openModel(next: CaeModel): void {
	model.value = next;
	untouched = JSON.stringify(next);
	if (matOpen.value) openMatDraft();
	selected.value = null;
	resetFields();
}

// ページは KeepAlive で残るので、別の形を受け渡して開き直したときは、ここで受け取る
onActivated(async () => {
	const next = takeHandoff();
	if (next == null) return;
	if (JSON.stringify(model.value) !== untouched) {
		const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._caeEditor.handoffConfirm });
		if (canceled) return;
	}
	analysis.value = 'static';
	openModel(next);
});

const sharing = ref(false);

async function share(): Promise<void> {
	const m = modelForFile();
	if (m == null) return;
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(m)], { type: 'application/json' });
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

.fields {
	display: flex;
	flex-direction: column;
	gap: 8px;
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

	&:disabled {
		opacity: 0.5;
	}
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

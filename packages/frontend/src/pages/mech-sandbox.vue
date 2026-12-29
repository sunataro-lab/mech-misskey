<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 歯車の砂場と歯車のパズル（Mech-Misskey で追加）。計算は画面だけで、サーバーには送らない（共有はノートに JSON のファイルを添えて） -->
<template>
<PageWithHeader @pointerdown.capture="keyScreen.claim" @focusin.capture="keyScreen.claim" @keydown.capture="keyScreen.claim">
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div class="_gaps">
			<!-- パズルの課題 -->
			<div v-if="puzzleDef != null" class="_panel" :class="$style.panel">
				<div :class="$style.puzzleHead">
					<div>
						<div :class="$style.puzzleTitle"><i class="ti ti-puzzle"></i> {{ puzzleIndex + 1 }}. {{ puzzleText(puzzleDef.key).title }}</div>
						<div :class="$style.puzzleDesc">{{ puzzleText(puzzleDef.key).description }}</div>
						<div :class="$style.puzzleTarget">{{ targetText }}</div>
						<div v-if="puzzleDef.par != null" :class="$style.small">
							{{ i18n.tsx._mech._sandbox.parText({ used: partsUsed.toString(), par: puzzleDef.par.toString() }) }}
						</div>
					</div>
					<div :class="$style.puzzleNav">
						<MkButton small rounded :disabled="puzzleIndex <= 0" @click="gotoPuzzle(puzzleIndex - 1)"><i class="ti ti-chevron-left"></i></MkButton>
						<span>{{ puzzleIndex + 1 }} / {{ GEAR_PUZZLES.length }}</span>
						<MkButton small rounded :disabled="puzzleIndex >= GEAR_PUZZLES.length - 1" @click="gotoPuzzle(puzzleIndex + 1)"><i class="ti ti-chevron-right"></i></MkButton>
					</div>
				</div>
				<div v-if="stock.length > 0" :class="$style.stock">
					<span :class="$style.stockLabel">{{ i18n.ts._mech._sandbox.stock }}</span>
					<button
						v-for="(s, i) in stock" :key="i" class="_button"
						:class="[$style.stockChip, s.count <= 0 ? $style.stockEmpty : null, isStockActive(s) ? $style.active : null]"
						:disabled="s.count <= 0"
						@click="pickStock(s)"
					>
						{{ stockLabel(s) }} × {{ s.count }}
					</button>
				</div>
				<!-- 解けた・解けていないの表示は、全部の形を同じ升に重ねて今のものだけ見せる（出し入れで下の画面が上下に揺れないよう） -->
				<div :class="$style.status">
					<div v-for="st in statusStates" :key="st" :class="[$style.statusLayer, st === 'pending' ? $style.pending : $style.solved]" :style="{ visibility: st === statusNow ? 'visible' : 'hidden' }" :aria-hidden="st !== statusNow">
						<template v-if="st === 'pending'">
							<i class="ti ti-target"></i> {{ i18n.ts._mech._sandbox.notSolvedYet }}
						</template>
						<template v-else>
							<i class="ti ti-circle-check"></i> {{ i18n.ts._mech._sandbox.solved }}
							<span v-if="st === 'star'" :class="$style.star">★ {{ i18n.ts._mech._sandbox.starEarned }}</span>
							<span v-else-if="st === 'hint' && puzzleDef.par != null" :class="$style.small">{{ i18n.tsx._mech._sandbox.starHint({ par: puzzleDef.par.toString() }) }}</span>
							<MkButton v-if="puzzleIndex < GEAR_PUZZLES.length - 1" primary small rounded :disabled="st !== statusNow" @click="gotoPuzzle(puzzleIndex + 1)">{{ i18n.ts._mech._sandbox.nextPuzzle }}</MkButton>
						</template>
					</div>
				</div>
			</div>

			<!-- 道具 -->
			<div class="_panel" :class="[$style.panel, $style.toolbar]">
				<div :class="$style.segment">
					<button
						v-for="t in availableTools" :key="t.tool" class="_button"
						:class="[$style.toolButton, tool === t.tool ? $style.active : null]"
						:title="t.label" :aria-label="t.label" :aria-pressed="tool === t.tool"
						@click="setTool(t.tool)"
					>
						<i :class="t.icon"></i><span :class="$style.toolText">{{ t.label }}</span>
					</button>
				</div>
				<div :class="$style.segment" :aria-label="i18n.ts._mech._sandbox.layer">
					<span :class="$style.segmentLabel">{{ i18n.ts._mech._sandbox.layer }}</span>
					<button
						v-for="l in SANDBOX_LIMITS.layers" :key="l" class="_button"
						:class="[$style.toolButton, layer === l - 1 ? $style.active : null]"
						:aria-pressed="layer === l - 1"
						@click="layer = l - 1"
					>
						<span :class="$style.layerDot" :style="{ background: LAYER_COLORS[l - 1] }"></span>{{ l }}
					</button>
				</div>
				<div :class="$style.segment">
					<MkButton small rounded :disabled="undoStack.length === 0" :title="i18n.ts._mech._sandbox.undo" @click="undo"><i class="ti ti-arrow-back-up"></i></MkButton>
					<MkButton small rounded :disabled="redoStack.length === 0" :title="i18n.ts._mech._sandbox.redo" @click="redo"><i class="ti ti-arrow-forward-up"></i></MkButton>
					<MkButton small rounded :title="i18n.ts._mech._sandbox.fit" @click="fitView"><i class="ti ti-zoom-reset"></i></MkButton>
					<MkButton small rounded :primary="playing" @click="togglePlay"><i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._sandbox.pause : i18n.ts._mech._sandbox.play }}</MkButton>
				</div>
			</div>

			<!-- 置く部品の大きさ -->
			<div v-if="tool === 'gear' || tool === 'ring' || tool === 'pulley'" class="_panel" :class="[$style.panel, $style.params]">
				<template v-if="tool !== 'pulley'">
					<MkInput v-model="newZ" type="number" :min="SANDBOX_LIMITS.teeth[0]" :max="SANDBOX_LIMITS.teeth[1]" :step="1" small :disabled="puzzleDef != null" :class="$style.paramInput">
						<template #label>{{ i18n.ts._mech._sandbox.teeth }}</template>
					</MkInput>
					<div :class="$style.paramGroup">
						<div :class="$style.paramLabel">{{ i18n.ts._mech._sandbox.module }}</div>
						<div :class="$style.segment">
							<button
								v-for="m in MODULES" :key="m" class="_button"
								:class="[$style.toolButton, newM === m ? $style.active : null]"
								:disabled="puzzleDef != null"
								@click="newM = m"
							>
								{{ m }}
							</button>
						</div>
					</div>
				</template>
				<MkInput v-else v-model="newD" type="number" :min="SANDBOX_LIMITS.pulley[0]" :max="SANDBOX_LIMITS.pulley[1]" :step="1" small :disabled="puzzleDef != null" :class="$style.paramInput">
					<template #label>{{ i18n.ts._mech._sandbox.diameter }}</template>
					<template #suffix>mm</template>
				</MkInput>
				<div :class="$style.hint">{{ i18n.ts._mech._sandbox.placeHint }}</div>
			</div>
			<div v-else-if="tool !== 'select'" class="_panel" :class="[$style.panel, $style.hint]">
				{{ toolHint }}
			</div>

			<!-- 画面 -->
			<div ref="stageEl" :class="$style.stage">
				<svg
					ref="svgEl"
					:class="[$style.svg, tool !== 'select' ? $style.placing : null]"
					:viewBox="viewBox"
					role="application"
					tabindex="0"
					:aria-label="i18n.ts._mech._sandbox.title"
					:aria-describedby="kbdHelpId"
					@keydown="onStageKeydown"
					@blur="hideCursor"
					@pointerdown="onPointerDown"
					@pointermove="onPointerMove"
					@pointerup="onPointerUp"
					@pointercancel="onPointerCancel"
					@pointerleave="hover = null"
					@wheel.prevent="onWheel"
				>
					<!-- 方眼 -->
					<g :class="$style.grid">
						<line v-for="g in grid" :key="g.key" :x1="g.x1" :y1="g.y1" :x2="g.x2" :y2="g.y2" :class="g.major ? $style.gridMajor : null"/>
					</g>

					<!-- ベルト -->
					<g v-for="b in beltShapes" :key="b.id" :class="[$style.belt, isSelected('belt', b.id) ? $style.selectedStroke : null, b.culprit ? $style.culpritStroke : null]">
						<line v-for="(l, i) in b.lines" :key="i" :x1="l[0][0]" :y1="l[0][1]" :x2="l[1][0]" :y2="l[1][1]"/>
					</g>

					<!-- 層ごとの部品（選んでいる層を最後に、濃く描く） -->
					<g v-for="l in layerOrder" :key="l" :opacity="l === layer ? 1 : 0.4">
						<template v-for="p in partsOnLayer(l)" :key="p.id">
							<g v-if="p.kind === 'rack'">
								<path :d="rackShape(p)" :fill="LAYER_COLORS[l]" :class="[$style.part, isSelected('part', p.id) ? $style.selectedStroke : null, isColliding(p.id) ? $style.collideStroke : null]"/>
							</g>
							<g v-else-if="p.kind === 'carrier'">
								<line
									v-for="arm in carrierArms(p)" :key="arm.id"
									:x1="arm.from[0]" :y1="arm.from[1]" :x2="arm.to[0]" :y2="arm.to[1]"
									:class="[$style.carrier, isSelected('part', p.id) ? $style.selectedStroke : null]"
								/>
							</g>
							<g v-else :transform="partTransform(p)">
								<path
									:d="partShape(p)"
									:fill="LAYER_COLORS[l]"
									:fill-rule="p.kind === 'ring' ? 'evenodd' : undefined"
									:class="[$style.part, isSelected('part', p.id) ? $style.selectedStroke : null, isColliding(p.id) ? $style.collideStroke : null]"
								/>
								<!-- 回っているのが分かるよう、中心から 1 本の印 -->
								<line v-if="p.kind !== 'ring'" x1="0" y1="0" :x2="pitchRadius(p) * 0.7" y2="0" :class="$style.spoke"/>
							</g>
						</template>
					</g>

					<!-- 固着の原因のかみ合い -->
					<g v-for="c in culpritMarks" :key="c.key">
						<circle :cx="c.x" :cy="c.y" :r="12 / scale" :class="$style.culpritMark"/>
					</g>

					<!-- 軸 -->
					<g v-for="s in doc.shafts" :key="s.id" :transform="`translate(${shaftPos(s)[0]} ${shaftPos(s)[1]})`">
						<circle :r="4 / scale" :class="[$style.shaft, isSelected('shaft', s.id) ? $style.selectedShaft : null]"/>
						<g v-if="s.motor != null || s.brake || s.output" :transform="`scale(${1 / scale})`">
							<g v-if="s.brake" transform="translate(8 -18)"><rect x="-7" y="-7" width="14" height="14" rx="3" :class="$style.badgeBrake"/><text :class="$style.badgeText" y="4">B</text></g>
							<g v-else-if="s.motor != null" transform="translate(8 -18)"><circle r="8" :class="$style.badgeMotor"/><text :class="$style.badgeText" y="4">M</text></g>
							<g v-if="s.output" transform="translate(-10 -18)"><circle r="8" :class="$style.badgeOutput"/><text :class="$style.badgeText" y="4">★</text></g>
						</g>
					</g>

					<!-- 置く前の影 -->
					<g v-if="ghost != null" :transform="`translate(${ghost.x} ${ghost.y})`" :class="$style.ghost">
						<path v-if="ghost.path != null" :d="ghost.path" :fill-rule="tool === 'ring' ? 'evenodd' : undefined"/>
						<circle v-else :r="ghost.r"/>
					</g>
					<!-- キーボードで動かす十字 -->
					<path v-if="cursor != null" :d="`M${cursor[0] - 10 / scale} ${cursor[1]} h${20 / scale} M${cursor[0]} ${cursor[1] - 10 / scale} v${20 / scale}`" :class="$style.cursor"/>
					<line v-if="beltStart != null && hover != null && beltStartPos != null" :x1="beltStartPos[0]" :y1="beltStartPos[1]" :x2="hover.x" :y2="hover.y" :class="$style.beltDraft"/>
				</svg>
				<div :class="$style.zoomButtons">
					<button class="_button" :class="$style.zoomButton" :aria-label="i18n.ts._mech._sandbox.zoomIn" @click="zoomBy(1.25)"><i class="ti ti-plus"></i></button>
					<button class="_button" :class="$style.zoomButton" :aria-label="i18n.ts._mech._sandbox.zoomOut" @click="zoomBy(0.8)"><i class="ti ti-minus"></i></button>
				</div>
				<div :id="kbdHelpId" :class="$style.srOnly">{{ i18n.ts._mech._sandbox.kbdHelp }}</div>
				<div :class="$style.srOnly" aria-live="polite">{{ announce }}</div>
				<div v-if="doc.parts.length === 0" :class="$style.empty">{{ i18n.ts._mech._sandbox.emptyHint }}</div>
			</div>

			<!-- 結果 -->
			<div class="_panel _gaps_s" :class="$style.panel">
				<div v-if="sol.jammed" :class="$style.error">
					<i class="ti ti-lock"></i> {{ i18n.ts._mech._sandbox.jammed }}
					<div v-if="culpritTexts.length > 0" :class="$style.small">{{ i18n.ts._mech._sandbox.jammedCulprits }} {{ culpritTexts.join(' / ') }}</div>
				</div>
				<div v-if="sol.collisions.length > 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._sandbox.collision }}</div>
				<div v-if="hasFree" :class="$style.warn"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._sandbox.free }}</div>
				<div v-if="motorShafts.length === 0 && doc.parts.length > 0" :class="$style.small">{{ i18n.ts._mech._sandbox.noMotor }}</div>
				<div v-for="o in outputs" :key="o.id" :class="$style.output">
					<div :class="$style.outputMain">
						<span :class="$style.badgeInline">★</span>
						<b>{{ o.rpmText }}</b>
						<span v-if="o.torqueText != null">{{ o.torqueText }}</span>
					</div>
					<div v-if="o.ratioText != null" :class="$style.small">{{ o.ratioText }}</div>
				</div>
				<div v-if="rackOutput != null" :class="$style.output">
					<div :class="$style.outputMain"><span :class="$style.badgeInline">★</span><b>{{ rackOutput }}</b></div>
				</div>
				<div v-if="outputs.length === 0 && rackOutput == null && doc.parts.length > 0" :class="$style.small">{{ i18n.ts._mech._sandbox.noOutput }}</div>
			</div>

			<!-- 選んだもの -->
			<div v-if="selectedInfo != null" class="_panel _gaps_m" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2">{{ selectedInfo.title }}</div>
				<div v-if="selectedInfo.speed != null" :class="$style.small">{{ selectedInfo.speed }}</div>

				<template v-if="selectedShaft != null && puzzleDef == null">
					<MkSwitch :modelValue="selectedShaft.motor != null" @update:modelValue="v => setMotor(v)">{{ i18n.ts._mech._sandbox.motor }}</MkSwitch>
					<div v-if="selectedShaft.motor != null" :class="$style.params">
						<MkInput :modelValue="selectedShaft.motor.rpm" type="number" :min="-SANDBOX_LIMITS.rpm" :max="SANDBOX_LIMITS.rpm" small :class="$style.paramInput" @update:modelValue="v => setMotorValue('rpm', v)">
							<template #label>{{ i18n.ts._mech._sandbox.motorRpm }}</template>
							<template #suffix>rpm</template>
						</MkInput>
						<MkInput :modelValue="selectedShaft.motor.torque" type="number" :min="0" :max="SANDBOX_LIMITS.torque" small :class="$style.paramInput" @update:modelValue="v => setMotorValue('torque', v)">
							<template #label>{{ i18n.ts._mech._sandbox.motorTorque }}</template>
							<template #suffix>N·m</template>
						</MkInput>
					</div>
					<MkSwitch :modelValue="selectedShaft.output" @update:modelValue="v => setShaftFlag('output', v)">{{ i18n.ts._mech._sandbox.output }}</MkSwitch>
				</template>
				<MkSwitch v-if="selectedShaft != null && canBrake(selectedShaft.id)" :modelValue="selectedShaft.brake" @update:modelValue="v => setShaftFlag('brake', v)">{{ i18n.ts._mech._sandbox.brake }}</MkSwitch>

				<template v-if="selectedPart != null && !isFixedPart(selectedPart.id) && puzzleDef == null">
					<div v-if="selectedPart.kind === 'gear' || selectedPart.kind === 'ring'" :class="$style.params">
						<MkInput :modelValue="selectedPart.z" type="number" :min="SANDBOX_LIMITS.teeth[0]" :max="SANDBOX_LIMITS.teeth[1]" :step="1" small :class="$style.paramInput" @update:modelValue="v => setPartValue('z', v)">
							<template #label>{{ i18n.ts._mech._sandbox.teeth }}</template>
						</MkInput>
						<div :class="$style.paramGroup">
							<div :class="$style.paramLabel">{{ i18n.ts._mech._sandbox.module }}</div>
							<div :class="$style.segment">
								<button v-for="m in MODULES" :key="m" class="_button" :class="[$style.toolButton, selectedPart.m === m ? $style.active : null]" @click="setPartValue('m', m)">{{ m }}</button>
							</div>
						</div>
					</div>
					<MkInput v-else-if="selectedPart.kind === 'pulley'" :modelValue="selectedPart.d" type="number" :min="SANDBOX_LIMITS.pulley[0]" :max="SANDBOX_LIMITS.pulley[1]" small :class="$style.paramInput" @update:modelValue="v => setPartValue('d', v)">
						<template #label>{{ i18n.ts._mech._sandbox.diameter }}</template>
						<template #suffix>mm</template>
					</MkInput>
					<div v-else-if="selectedPart.kind === 'rack'" :class="$style.params">
						<MkInput :modelValue="selectedPart.length" type="number" :min="SANDBOX_LIMITS.rackLength[0]" :max="SANDBOX_LIMITS.rackLength[1]" small :class="$style.paramInput" @update:modelValue="v => setPartValue('length', v)">
							<template #label>{{ i18n.ts._mech._sandbox.rackLength }}</template>
							<template #suffix>mm</template>
						</MkInput>
						<MkInput :modelValue="Math.round(selectedPart.angle * 180 / Math.PI)" type="number" :min="-180" :max="180" small :class="$style.paramInput" @update:modelValue="v => setPartValue('angle', v)">
							<template #label>{{ i18n.ts._mech._sandbox.rackAngle }}</template>
							<template #suffix>°</template>
						</MkInput>
					</div>
					<div :class="$style.paramGroup">
						<div :class="$style.paramLabel">{{ i18n.ts._mech._sandbox.layer }}</div>
						<div :class="$style.segment">
							<button v-for="l in SANDBOX_LIMITS.layers" :key="l" class="_button" :class="[$style.toolButton, selectedPart.layer === l - 1 ? $style.active : null]" @click="setPartValue('layer', l - 1)">{{ l }}</button>
						</div>
					</div>
				</template>
				<MkSwitch v-if="selectedBelt != null" :modelValue="selectedBelt.crossed" @update:modelValue="v => setBeltCrossed(v)">{{ i18n.ts._mech._sandbox.crossed }}</MkSwitch>
				<div v-if="canDeleteSelected">
					<MkButton danger small rounded @click="deleteSelected"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
				</div>
			</div>

			<!-- 保存と共有 -->
			<div class="_panel" :class="[$style.panel, $style.buttons]">
				<template v-if="puzzleDef == null">
					<MkButton small rounded @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._sandbox.saveFile }}</MkButton>
					<MkButton small rounded @click="openFile"><i class="ti ti-file-upload"></i> {{ i18n.ts._mech._sandbox.loadFile }}</MkButton>
					<MkButton v-if="$i != null" small rounded @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._sandbox.loadDrive }}</MkButton>
					<MkButton v-if="$i != null" small rounded :disabled="doc.parts.length === 0 || sharing" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._sandbox.share }}</MkButton>
					<MkButton small rounded danger :disabled="doc.parts.length === 0 && doc.shafts.length === 0" @click="clearAll"><i class="ti ti-eraser"></i> {{ i18n.ts._mech._sandbox.clear }}</MkButton>
				</template>
				<template v-else>
					<MkButton small rounded @click="resetPuzzle"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._sandbox.resetPuzzle }}</MkButton>
					<MkButton v-if="$i != null && solved" small rounded @click="sharePuzzle"><i class="ti ti-share"></i> {{ i18n.ts._mech._sandbox.share }}</MkButton>
				</template>
				<input ref="fileEl" type="file" accept=".json,application/json" style="display: none;" @change="onFileChosen"/>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._sandbox.howToUse }}</div>
				<ul :class="$style.howTo">
					<li>{{ i18n.ts._mech._sandbox.howTo1 }}</li>
					<li>{{ i18n.ts._mech._sandbox.howTo2 }}</li>
					<li>{{ i18n.ts._mech._sandbox.howTo3 }}</li>
					<li>{{ i18n.ts._mech._sandbox.howTo4 }}</li>
				</ul>
				<div :class="$style.small">{{ i18n.ts._mech._sandbox.model }}</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { Belt, Link, RackPart, SandboxDoc, SandboxPart, SandboxSolution, Shaft } from '@/utility/gear-sandbox.js';
import type { PuzzleStock } from '@/utility/gear-puzzles.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { useKeyScreen } from '@/composables/use-key-screen.js';
import { SANDBOX_LIMITS, clampCoord, emptyDoc, outputTorque, pitchRadius, ratioPath, snapShaftToMesh, snapToMesh, solveSandbox, validateDoc } from '@/utility/gear-sandbox.js';
import { beltLines, meshPhases, outerRadius, rackPath, ringOutlinePath } from '@/utility/gear-sandbox-view.js';
import { GEAR_PUZZLES, puzzleSolved, remainingStock, usedParts } from '@/utility/gear-puzzles.js';
import { gearOutlinePath } from '@/utility/gear.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { genId } from '@/utility/id.js';
import { useRouter } from '@/router.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	puzzle?: string;
}>();

const router = useRouter();

type Tool = 'select' | 'gear' | 'ring' | 'pulley' | 'rack' | 'belt' | 'planetary';
type Selection = { type: 'part' | 'shaft' | 'belt'; id: string };
type ShaftSol = SandboxSolution['shafts'][string];
type RackSol = SandboxSolution['racks'][string];

const LAYER_COLORS = ['#f0a830', '#4ca3f0', '#62c462', '#d27ce0'] as const;
const MODULES = [0.5, 1, 1.5, 2, 3, 4, 5] as const;
const RPM_TO_RAD = 2 * Math.PI / 60;
const STORAGE_KEY = 'miux:mechSandbox';
/** 読めなかった保存の退避先（空の砂場で上書きして消さないため。次に読めないものが来たら置き換わる） */
const UNREADABLE_KEY = 'miux:mechSandboxUnreadable';
const SOLVED_KEY = 'miux:mechGearPuzzle';
/** 目安の数以内で解いた課題（星） */
const STAR_KEY = 'miux:mechGearPuzzleStar';
/** 読み込む JSON の大きさの上限（部品の上限に収まるものは、これより十分小さい） */
const MAX_FILE_BYTES = 256 * 1024;
const UNDO_LIMIT = 100;

//#region 状態

const puzzleIndex = computed(() => GEAR_PUZZLES.findIndex(p => p.key === props.puzzle));
// 指定が無い・知らない課題なら砂場（at(-1) で最後の課題にならないよう、番号を確かめる）
const puzzleDef = computed(() => puzzleIndex.value >= 0 ? GEAR_PUZZLES[puzzleIndex.value] : null);

/** 退避先にまだ移せていない、読めない保存 */
let unmoved: string | null = null;
/** 最後に知らせた、保存できない理由。保存できたら null */
let notSavedShown: string | null = null;

/** 保存できないことを知らせる（保存できるようになるまで、同じ理由は 1 回だけ） */
function warnNotSaved(text = i18n.ts._mech._storage.notSaved) {
	if (notSavedShown !== text) os.toast(text);
	notSavedShown = text;
}

function moveUnreadable() {
	if (unmoved == null) return;
	miLocalStorage.setItem(UNREADABLE_KEY, unmoved);
	unmoved = null;
}

function loadInitial(): SandboxDoc {
	if (puzzleDef.value != null) return puzzleDef.value.start();
	const saved = miLocalStorage.getItem(STORAGE_KEY);
	if (saved == null) return emptyDoc();
	let loaded: SandboxDoc | null = null;
	try {
		loaded = validateDoc(JSON.parse(saved));
	} catch {
		loaded = null;
	}
	if (loaded != null) return loaded;
	// 読めなければ、元の文を別のキーに移してから空で始める。移せなければ、次に保存するときにもう一度
	unmoved = saved;
	try {
		moveUnreadable();
	} catch {
		// 編集したものを保存できないのは別のことなので、そのときはもう一度知らせる
		os.toast(i18n.ts._mech._storage.notSaved);
	}
	return emptyDoc();
}

const doc = ref<SandboxDoc>(loadInitial());
const sol = computed(() => solveSandbox(doc.value));
const phases = computed(() => meshPhases(doc.value, sol.value.links));

const tool = ref<Tool>('select');
const layer = ref(0);
const newZ = ref<number | null>(20);
const newM = ref<number>(2);
const newD = ref<number | null>(60);
const selected = ref<Selection | null>(null);
const beltStart = ref<string | null>(null);

const undoStack = shallowRef<string[]>([]);
const redoStack = shallowRef<string[]>([]);

/** 変える。取り消せるよう前の形を控えてから */
function change(fn: (d: SandboxDoc) => void) {
	undoStack.value = [...undoStack.value.slice(-UNDO_LIMIT + 1), JSON.stringify(doc.value)];
	redoStack.value = [];
	fn(doc.value);
	afterChange();
}

function save() {
	// 読み直せない形（範囲の外など）は保存しない。前の保存が残る
	if (validateDoc(doc.value) == null) {
		warnNotSaved(i18n.ts._mech._sandbox.notSaved);
		return;
	}
	try {
		moveUnreadable();
		miLocalStorage.setItem(STORAGE_KEY, JSON.stringify(doc.value));
	} catch {
		warnNotSaved();
		return;
	}
	notSavedShown = null;
}

function afterChange() {
	time.value = 0;
	if (puzzleDef.value == null) save();
	if (selected.value != null && !exists(selected.value)) selected.value = null;
}

function exists(s: Selection): boolean {
	if (s.type === 'part') return doc.value.parts.some(p => p.id === s.id);
	if (s.type === 'shaft') return doc.value.shafts.some(p => p.id === s.id);
	return doc.value.belts.some(p => p.id === s.id);
}

function undo() {
	const prev = undoStack.value.at(-1);
	if (prev == null) return;
	undoStack.value = undoStack.value.slice(0, -1);
	redoStack.value = [...redoStack.value, JSON.stringify(doc.value)];
	doc.value = JSON.parse(prev);
	afterChange();
}

function redo() {
	const next = redoStack.value.at(-1);
	if (next == null) return;
	redoStack.value = redoStack.value.slice(0, -1);
	undoStack.value = [...undoStack.value, JSON.stringify(doc.value)];
	doc.value = JSON.parse(next);
	afterChange();
}

function newId(prefix: string): string {
	for (;;) {
		const id = prefix + Math.random().toString(36).slice(2, 9);
		if (!doc.value.shafts.some(s => s.id === id) && !doc.value.parts.some(p => p.id === id) && !doc.value.belts.some(b => b.id === id)) return id;
	}
}

//#endregion

//#region パズル

function loadKeys(key: typeof SOLVED_KEY | typeof STAR_KEY): string[] {
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

function rememberKey(storageKey: typeof SOLVED_KEY | typeof STAR_KEY, key: string) {
	const keys = loadKeys(storageKey);
	if (keys.includes(key)) return;
	try {
		miLocalStorage.setItem(storageKey, JSON.stringify([...keys, key]));
	} catch {
		// 容量が足りなければ残せないが、結果は出す
	}
}

const solved = computed(() => puzzleDef.value != null && puzzleSolved(puzzleDef.value, sol.value));
type StatusState = 'pending' | 'star' | 'hint' | 'done';
/** 重ねて置く形（目安のある問題は ★ と「もっと少なく」の 2 つ） */
const statusStates = computed<StatusState[]>(() => (puzzleDef.value?.par != null ? ['pending', 'star', 'hint'] : ['pending', 'done']));
const statusNow = computed<StatusState>(() => {
	if (!solved.value) return 'pending';
	const par = puzzleDef.value?.par;
	return par == null ? 'done' : partsUsed.value <= par ? 'star' : 'hint';
});
const partsUsed = computed(() => puzzleDef.value == null ? 0 : usedParts(puzzleDef.value, doc.value));
// 解いたあとに余分な部品を外して目安の数に収めた場合も ★ を記録するよう、状態も見る
watch([solved, statusNow], ([v, st]) => {
	const p = puzzleDef.value;
	if (!v || p == null) return;
	rememberKey(SOLVED_KEY, p.key);
	if (st === 'star') rememberKey(STAR_KEY, p.key);
});

const targetText = computed(() => {
	const p = puzzleDef.value;
	if (p == null) return '';
	if (p.outputKind === 'rack') return i18n.tsx._mech._sandbox.puzzleTargetRack({ speed: fmt(Math.abs(p.target)), direction: rackDirectionText(p.target) });
	return i18n.tsx._mech._sandbox.puzzleTarget({ rpm: Math.abs(p.target).toString(), direction: directionText(p.target) });
});

/** 課題の出力がラックのとき、その速さ（課題のラックは右向きに置いてある） */
const rackOutput = computed(() => {
	const p = puzzleDef.value;
	if (p?.outputKind !== 'rack') return null;
	const st = sol.value.racks[p.output] as RackSol | undefined;
	if (st == null) return null;
	if (sol.value.jammed) return i18n.ts._mech._sandbox.stateJammed;
	if (st.state === 'free') return i18n.ts._mech._sandbox.stateFree;
	if (st.state === 'idle' || st.speed === 0) return i18n.ts._mech._sandbox.stateStopped;
	return i18n.tsx._mech._sandbox.speedWithDirection({ speed: fmt(Math.abs(st.speed)), direction: rackDirectionText(st.speed) });
});

function rackDirectionText(v: number): string {
	return v >= 0 ? i18n.ts._mech._sandbox.rackRight : i18n.ts._mech._sandbox.rackLeft;
}

const stock = computed(() => puzzleDef.value == null ? [] : remainingStock(puzzleDef.value, doc.value));

function puzzleText(key: string): { title: string; description: string } {
	const t = (i18n.ts._mech._gearPuzzle as unknown as Record<string, { title: string; description: string } | undefined>)[key];
	return t ?? { title: key, description: '' };
}

function stockLabel(s: PuzzleStock): string {
	if (s.kind === 'gear') return `z${s.z}`;
	if (s.kind === 'pulley') return `φ${s.d}`;
	return i18n.ts._mech._sandbox.toolBelt;
}

function isStockActive(s: PuzzleStock): boolean {
	if (s.kind === 'gear') return tool.value === 'gear' && newZ.value === s.z;
	if (s.kind === 'pulley') return tool.value === 'pulley' && newD.value === s.d;
	return tool.value === 'belt';
}

function pickStock(s: PuzzleStock) {
	if (s.kind === 'gear') {
		newZ.value = s.z;
		setTool('gear');
	} else if (s.kind === 'pulley') {
		newD.value = s.d;
		setTool('pulley');
	} else {
		setTool('belt');
	}
}

function stockAllows(kind: 'gear' | 'pulley' | 'belt', size?: number): boolean {
	if (puzzleDef.value == null) return true;
	return stock.value.some(s => s.kind === kind && s.count > 0 && (s.kind === 'belt' || (s.kind === 'gear' ? s.z : s.d) === size));
}

function gotoPuzzle(i: number) {
	const p = i >= 0 ? GEAR_PUZZLES.at(i) : undefined;
	if (p != null) router.pushByPath(`/mech-sandbox?puzzle=${p.key}`);
}

function resetPuzzle() {
	if (puzzleDef.value == null) return;
	const start = puzzleDef.value.start();
	change(d => Object.assign(d, start));
}

const isFixed = (shaftId: string) => puzzleDef.value?.fixed.includes(shaftId) ?? false;
const isFixedPart = (partId: string) => puzzleDef.value?.start().parts.some(p => p.id === partId) ?? false;
const canBrake = (shaftId: string) => puzzleDef.value == null ? !isFixed(shaftId) : (puzzleDef.value.brakeable?.includes(shaftId) ?? false);

// 課題を変えたら、始めの形から
watch(() => props.puzzle, () => {
	doc.value = loadInitial();
	undoStack.value = [];
	redoStack.value = [];
	selected.value = null;
	tool.value = 'select';
	newM.value = puzzleDef.value?.module ?? 2;
	time.value = 0;
	hideCursor();
	lastCursor = null;
	announce.value = '';
	fitView();
});

//#endregion

//#region 道具

const availableTools = computed(() => {
	const all: { tool: Tool; icon: string; label: string }[] = [
		{ tool: 'select', icon: 'ti ti-pointer', label: i18n.ts._mech._sandbox.toolSelect },
		{ tool: 'gear', icon: 'ti ti-settings', label: i18n.ts._mech._sandbox.toolGear },
		{ tool: 'ring', icon: 'ti ti-circle-dashed', label: i18n.ts._mech._sandbox.toolRing },
		{ tool: 'pulley', icon: 'ti ti-circle', label: i18n.ts._mech._sandbox.toolPulley },
		{ tool: 'belt', icon: 'ti ti-link', label: i18n.ts._mech._sandbox.toolBelt },
		{ tool: 'rack', icon: 'ti ti-ruler-2', label: i18n.ts._mech._sandbox.toolRack },
		{ tool: 'planetary', icon: 'ti ti-sun', label: i18n.ts._mech._sandbox.toolPlanetary },
	];
	const p = puzzleDef.value;
	if (p == null) return all;
	const kinds = new Set(p.stock.map(s => s.kind));
	return all.filter(t => t.tool === 'select' || (kinds.has(t.tool as PuzzleStock['kind'])));
});

function setTool(t: Tool) {
	tool.value = t;
	beltStart.value = null;
	if (puzzleDef.value != null) newM.value = puzzleDef.value.module;
}

const toolHint = computed(() => {
	switch (tool.value) {
		case 'belt': return beltStart.value == null ? i18n.ts._mech._sandbox.beltHint1 : i18n.ts._mech._sandbox.beltHint2;
		case 'rack': return i18n.ts._mech._sandbox.rackHint;
		case 'planetary': return i18n.ts._mech._sandbox.planetaryHint;
		default: return '';
	}
});

//#endregion

//#region 見る範囲

const stageEl = useTemplateRef('stageEl');
const svgEl = useTemplateRef('svgEl');
const width = ref(800);
const height = ref(440);
const center = ref<[number, number]>([0, 0]);
/** 1 mm あたりの画面の px */
const scale = ref(2);

const viewBox = computed(() => {
	const w = width.value / scale.value;
	const h = height.value / scale.value;
	return `${center.value[0] - w / 2} ${center.value[1] - h / 2} ${w} ${h}`;
});

const grid = computed(() => {
	const w = width.value / scale.value;
	const h = height.value / scale.value;
	const step = scale.value > 3 ? 10 : scale.value > 0.8 ? 50 : 250;
	const x0 = Math.floor((center.value[0] - w / 2) / step) * step;
	const y0 = Math.floor((center.value[1] - h / 2) / step) * step;
	const lines: { key: string; x1: number; y1: number; x2: number; y2: number; major: boolean }[] = [];
	for (let x = x0; x <= center.value[0] + w / 2 && lines.length < 300; x += step) {
		lines.push({ key: `x${x}`, x1: x, y1: center.value[1] - h / 2, x2: x, y2: center.value[1] + h / 2, major: Math.round(x / step) % 5 === 0 });
	}
	for (let y = y0; y <= center.value[1] + h / 2 && lines.length < 600; y += step) {
		lines.push({ key: `y${y}`, x1: center.value[0] - w / 2, y1: y, x2: center.value[0] + w / 2, y2: y, major: Math.round(y / step) % 5 === 0 });
	}
	return lines;
});

function zoomBy(f: number, at?: [number, number]) {
	const next = Math.min(40, Math.max(0.05, scale.value * f));
	const real = next / scale.value;
	if (at != null) {
		// 指した点が動かないよう、中心を寄せる
		center.value = [at[0] + (center.value[0] - at[0]) / real, at[1] + (center.value[1] - at[1]) / real];
	}
	scale.value = next;
}

function fitView() {
	const d = doc.value;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	const grow = (x: number, y: number, r: number) => {
		minX = Math.min(minX, x - r);
		maxX = Math.max(maxX, x + r);
		minY = Math.min(minY, y - r);
		maxY = Math.max(maxY, y + r);
	};
	for (const p of d.parts) {
		if (p.kind === 'rack') {
			grow(p.x, p.y, 10);
			grow(p.x + Math.cos(p.angle) * p.length, p.y + Math.sin(p.angle) * p.length, 10);
		} else if (p.kind !== 'carrier') {
			const s = d.shafts.find(t => t.id === p.shaft);
			if (s != null) grow(s.x, s.y, outerRadius(p));
		}
	}
	for (const s of d.shafts) grow(s.x, s.y, 20);
	if (!Number.isFinite(minX)) {
		center.value = [0, 0];
		scale.value = 2;
		return;
	}
	center.value = [(minX + maxX) / 2, (minY + maxY) / 2];
	scale.value = Math.min(40, Math.max(0.05, Math.min(width.value / (maxX - minX + 40), height.value / (maxY - minY + 40))));
}

function toWorld(ev: PointerEvent | WheelEvent): [number, number] {
	const svg = svgEl.value;
	const ctm = svg?.getScreenCTM();
	if (svg == null || ctm == null) return [0, 0];
	const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
	return [p.x, p.y];
}

//#endregion

//#region 動き

const playing = ref(false);
/** 動かし始めてからの時間 [s]（形を変えたら 0 に戻す） */
const time = ref(0);
let rafId: number | null = null;
let lastFrame = 0;

function togglePlay() {
	playing.value = !playing.value;
	if (playing.value) {
		lastFrame = performance.now();
		rafId = window.requestAnimationFrame(frame);
	} else if (rafId != null) {
		window.cancelAnimationFrame(rafId);
		rafId = null;
	}
}

function frame(now: number) {
	// タブを離れていたときなどに飛ばない
	time.value += Math.min(0.1, (now - lastFrame) / 1000);
	lastFrame = now;
	rafId = window.requestAnimationFrame(frame);
}

/** 軸の角度 [rad]（時計回りが正） */
function shaftAngle(id: string): number {
	const s = sol.value.shafts[id] as ShaftSol | undefined;
	return s == null ? 0 : s.rpm * RPM_TO_RAD * time.value;
}

/** 軸の今の位置（遊星はキャリアと一緒に回る） */
function shaftPos(s: Shaft): [number, number] {
	if (s.mount == null) return [s.x, s.y];
	const carrier = doc.value.parts.find(p => p.id === s.mount);
	const pivot = carrier?.kind === 'carrier' ? doc.value.shafts.find(t => t.id === carrier.shaft) : undefined;
	if (pivot == null) return [s.x, s.y];
	const th = shaftAngle(pivot.id);
	const dx = s.x - pivot.x;
	const dy = s.y - pivot.y;
	return [pivot.x + dx * Math.cos(th) - dy * Math.sin(th), pivot.y + dx * Math.sin(th) + dy * Math.cos(th)];
}

function shaftById(id: string): Shaft | undefined {
	return doc.value.shafts.find(s => s.id === id);
}

//#endregion

//#region 描く

const shapeCache = new Map<string, string>();

function partShape(p: SandboxPart): string {
	const key = p.kind === 'gear' || p.kind === 'ring' ? `${p.kind}:${p.z}:${p.m}` : p.kind === 'pulley' ? `pulley:${p.d}` : '';
	let path = shapeCache.get(key);
	if (path == null) {
		if (p.kind === 'gear') path = gearOutlinePath(p.z, p.m, 20, 0, 0, p.z > 80 ? 3 : 5);
		else if (p.kind === 'ring') path = ringOutlinePath(p.z, p.m, 0);
		else if (p.kind === 'pulley') {
			const r = p.d / 2;
			const h = r * 0.82;
			// ベルトの溝が分かるよう、2 重の円
			path = `M ${r} 0 A ${r} ${r} 0 1 1 ${-r} 0 A ${r} ${r} 0 1 1 ${r} 0 Z M ${h} 0 A ${h} ${h} 0 1 0 ${-h} 0 A ${h} ${h} 0 1 0 ${h} 0 Z`;
		} else path = '';
		shapeCache.set(key, path);
	}
	return path;
}

function partTransform(p: SandboxPart): string {
	if (p.kind === 'rack' || p.kind === 'carrier') return '';
	const s = shaftById(p.shaft);
	if (s == null) return '';
	const [x, y] = shaftPos(s);
	const deg = ((phases.value.gears[p.id] ?? 0) + shaftAngle(s.id)) * 180 / Math.PI;
	return `translate(${x} ${y}) rotate(${deg})`;
}

function rackShape(p: RackPart): string {
	const st = sol.value.racks[p.id] as RackSol | undefined;
	const moved = st == null ? 0 : st.speed * time.value;
	const pitch = Math.PI * p.m;
	const base = phases.value.racks[p.id] ?? pitch / 2;
	// 歯の位置を 1 ピッチの中に収めて描く（ラックそのものは動かさず、歯だけ流す）
	const offset = ((base + moved) % pitch + pitch) % pitch;
	return rackPath(p, offset);
}

function carrierArms(p: SandboxPart): { id: string; from: [number, number]; to: [number, number] }[] {
	if (p.kind !== 'carrier') return [];
	const pivot = shaftById(p.shaft);
	if (pivot == null) return [];
	return doc.value.shafts.filter(s => s.mount === p.id).map(s => ({ id: s.id, from: [pivot.x, pivot.y], to: shaftPos(s) }));
}

const layerOrder = computed(() => [...Array(SANDBOX_LIMITS.layers).keys()].filter(l => l !== layer.value).concat(layer.value));

function partsOnLayer(l: number): SandboxPart[] {
	// 内歯車とキャリアを先に（歯車が上に乗って見えるよう）
	const order = { ring: 0, carrier: 1, pulley: 2, rack: 3, gear: 4 } as const;
	return doc.value.parts.filter(p => p.layer === l).sort((a, b) => order[a.kind] - order[b.kind]);
}

const beltShapes = computed(() => {
	const culprit = new Set(sol.value.culprits.links.map(i => sol.value.links[i]).filter((l): l is Extract<Link, { kind: 'belt' }> => l.kind === 'belt').map(l => l.belt));
	return doc.value.belts.map(b => {
		const pa = doc.value.parts.find(p => p.id === b.a);
		const pb = doc.value.parts.find(p => p.id === b.b);
		if (pa?.kind !== 'pulley' || pb?.kind !== 'pulley') return { id: b.id, lines: [], culprit: false };
		const sa = shaftById(pa.shaft);
		const sb = shaftById(pb.shaft);
		if (sa == null || sb == null) return { id: b.id, lines: [], culprit: false };
		return { id: b.id, lines: beltLines(shaftPos(sa), pa.d / 2, shaftPos(sb), pb.d / 2, b.crossed), culprit: culprit.has(b.id) };
	});
});

const culpritMarks = computed(() => {
	const out: { key: string; x: number; y: number }[] = [];
	for (const i of sol.value.culprits.links) {
		const l = sol.value.links[i];
		if (l.kind !== 'mesh') continue;
		const a = doc.value.parts.find(p => p.id === l.a);
		const b = doc.value.parts.find(p => p.id === l.b);
		if (a == null || b == null || a.kind === 'rack' || b.kind === 'rack') continue;
		const sa = shaftById(a.shaft);
		const sb = shaftById(b.shaft);
		if (sa == null || sb == null) continue;
		const [ax, ay] = shaftPos(sa);
		const [bx, by] = shaftPos(sb);
		const d = Math.hypot(bx - ax, by - ay) || 1;
		const ra = pitchRadius(a);
		// かみ合いの点（内歯車は外側の向き）
		const sign = l.internal && a.kind === 'ring' ? -1 : 1;
		out.push({ key: `${i}`, x: ax + (bx - ax) / d * ra * sign, y: ay + (by - ay) / d * ra * sign });
	}
	return out;
});

const collidingIds = computed(() => new Set(sol.value.collisions.flatMap(c => [c.a, c.b])));
const isColliding = (id: string) => collidingIds.value.has(id);
const isSelected = (type: Selection['type'], id: string) => selected.value?.type === type && selected.value.id === id;

//#endregion

//#region 結果

const motorShafts = computed(() => doc.value.shafts.filter(s => s.motor != null && !s.brake));
const hasFree = computed(() => Object.values(sol.value.shafts).some(s => s.state === 'free'));

function directionText(rpm: number): string {
	return rpm >= 0 ? i18n.ts._mech._sandbox.clockwise : i18n.ts._mech._sandbox.counterClockwise;
}

function rpmText(id: string): string {
	const s = sol.value.shafts[id] as ShaftSol | undefined;
	if (s == null) return '';
	if (sol.value.jammed) return i18n.ts._mech._sandbox.stateJammed;
	if (s.state === 'free') return i18n.ts._mech._sandbox.stateFree;
	if (s.state === 'idle' || s.rpm === 0) return i18n.ts._mech._sandbox.stateStopped;
	return i18n.tsx._mech._sandbox.rpmWithDirection({ rpm: fmt(Math.abs(s.rpm)), direction: directionText(s.rpm) });
}

function fmt(v: number): string {
	return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
}

const outputs = computed(() => doc.value.shafts.filter(s => s.output).map(s => {
	const torque = outputTorque(sol.value, s.id);
	let ratioText: string | null = null;
	const motor = motorShafts.value.length === 1 ? motorShafts.value[0] : null;
	const st = sol.value.shafts[s.id] as ShaftSol | undefined;
	if (motor?.motor != null && motor.motor.rpm !== 0 && st?.state === 'driven' && !sol.value.jammed) {
		const ratio = st.rpm / motor.motor.rpm;
		const path = ratioPath(doc.value, sol.value, motor.id, s.id);
		ratioText = `${i18n.ts._mech._sandbox.ratio} = ${path != null && path.length > 0 ? `${path.join(' × ')} = ` : ''}${ratio.toFixed(4).replace(/\.?0+$/, '')}`;
	}
	return {
		id: s.id,
		rpmText: rpmText(s.id),
		torqueText: torque == null ? null : `${fmt(Math.abs(torque))} N·m`,
		ratioText,
	};
}));

const culpritTexts = computed(() => {
	const out: string[] = [];
	const name = (id: string) => {
		const p = doc.value.parts.find(q => q.id === id);
		if (p == null) return '?';
		if (p.kind === 'gear') return `z${p.z}`;
		if (p.kind === 'ring') return i18n.tsx._mech._sandbox.ringName({ z: p.z.toString() });
		if (p.kind === 'pulley') return `φ${p.d}`;
		return i18n.ts._mech._sandbox.toolRack;
	};
	for (const i of sol.value.culprits.links) {
		const l = sol.value.links[i];
		if (l.kind === 'mesh') out.push(i18n.tsx._mech._sandbox.culpritMesh({ a: name(l.a), b: name(l.b) }));
		else if (l.kind === 'belt') out.push(i18n.tsx._mech._sandbox.culpritBelt({ a: name(l.a), b: name(l.b) }));
		else out.push(i18n.tsx._mech._sandbox.culpritMesh({ a: name(l.gear), b: name(l.rack) }));
	}
	for (const id of sol.value.culprits.shafts) {
		const s = shaftById(id);
		out.push(s?.brake ? i18n.ts._mech._sandbox.brake : i18n.ts._mech._sandbox.motor);
	}
	return out.slice(0, 8);
});

//#endregion

//#region 選んだもの

const selectedPart = computed(() => selected.value?.type === 'part' ? doc.value.parts.find(p => p.id === selected.value?.id) ?? null : null);
const selectedShaft = computed(() => {
	if (selected.value?.type === 'shaft') return shaftById(selected.value.id) ?? null;
	const p = selectedPart.value;
	return p != null && p.kind !== 'rack' ? shaftById(p.shaft) ?? null : null;
});
const selectedBelt = computed(() => selected.value?.type === 'belt' ? doc.value.belts.find(b => b.id === selected.value?.id) ?? null : null);

function partTitle(p: SandboxPart): string {
	const t = i18n.ts._mech._sandbox;
	return p.kind === 'gear' ? `${t.toolGear} — m${p.m} · z${p.z} · d ${fmt(p.m * p.z)} mm`
		: p.kind === 'ring' ? `${t.toolRing} — m${p.m} · z${p.z}`
		: p.kind === 'pulley' ? `${t.toolPulley} — φ${p.d} mm`
		: p.kind === 'carrier' ? t.carrier
		: `${t.toolRack} — m${p.m}`;
}

const selectedInfo = computed(() => {
	const p = selectedPart.value;
	const t = i18n.ts._mech._sandbox;
	if (p != null) {
		const title = partTitle(p);
		let speed: string | null = null;
		if (p.kind === 'rack') {
			const st = sol.value.racks[p.id] as RackSol | undefined;
			speed = st?.state === 'driven' && !sol.value.jammed ? `${fmt(Math.abs(st.speed))} mm/s` : t.stateStopped;
		} else {
			speed = rpmText(p.shaft);
		}
		return { title, speed };
	}
	if (selectedShaft.value != null) return { title: t.shaft, speed: rpmText(selectedShaft.value.id) };
	if (selectedBelt.value != null) return { title: t.toolBelt, speed: null };
	return null;
});

const canDeleteSelected = computed(() => {
	const s = selected.value;
	if (s == null) return false;
	if (s.type === 'belt') return true;
	if (s.type === 'shaft') return !isFixed(s.id);
	return !isFixedPart(s.id);
});

function setMotor(on: boolean) {
	const id = selectedShaft.value?.id;
	if (id == null) return;
	change(d => {
		const s = d.shafts.find(t => t.id === id);
		if (s != null) s.motor = on ? { rpm: 100, torque: 1 } : null;
	});
}

function setMotorValue(key: 'rpm' | 'torque', v: number | string | null) {
	const n = Number(v);
	const id = selectedShaft.value?.id;
	if (id == null || !Number.isFinite(n)) return;
	const limit = key === 'rpm' ? SANDBOX_LIMITS.rpm : SANDBOX_LIMITS.torque;
	if (n > limit || n < (key === 'rpm' ? -limit : 0)) return;
	change(d => {
		const s = d.shafts.find(t => t.id === id);
		if (s?.motor != null) s.motor[key] = n;
	});
}

function setShaftFlag(key: 'brake' | 'output', v: boolean) {
	const id = selectedShaft.value?.id;
	if (id == null) return;
	change(d => {
		const s = d.shafts.find(t => t.id === id);
		if (s != null) s[key] = v;
	});
}

function setPartValue(key: 'z' | 'm' | 'd' | 'layer' | 'length' | 'angle', v: number | string | null) {
	const n = Number(v);
	const p = selectedPart.value;
	if (p == null || !Number.isFinite(n)) return;
	const L = SANDBOX_LIMITS;
	if (key === 'z' && (!Number.isInteger(n) || n < L.teeth[0] || n > L.teeth[1])) return;
	if (key === 'd' && (n < L.pulley[0] || n > L.pulley[1])) return;
	if (key === 'length' && (n < L.rackLength[0] || n > L.rackLength[1])) return;
	if (key === 'angle' && (n < -180 || n > 180)) return;
	if (key === 'layer') {
		// 同じ軸の同じ層には 1 つだけ
		if (p.kind !== 'rack' && doc.value.parts.some(q => q.id !== p.id && q.kind !== 'rack' && q.shaft === p.shaft && q.layer === n)) {
			os.toast(i18n.ts._mech._sandbox.layerTaken);
			return;
		}
	}
	change(d => {
		const q = d.parts.find(x => x.id === p.id) as Record<string, unknown> | undefined;
		if (q == null || !(key in q)) return;
		q[key] = key === 'angle' ? n * Math.PI / 180 : n;
	});
	if (key === 'layer') layer.value = n;
}

function setBeltCrossed(v: boolean) {
	const id = selectedBelt.value?.id;
	if (id == null) return;
	change(d => {
		const b = d.belts.find(x => x.id === id);
		if (b != null) b.crossed = v;
	});
}

/** 消す。部品を消して軸に何も残らなければ軸も、キャリアを消せば載っていた遊星も、ベルト車を消せばベルトも */
function deleteSelected() {
	const s = selected.value;
	if (s == null || !canDeleteSelected.value) return;
	change(d => {
		if (s.type === 'belt') {
			d.belts = d.belts.filter(b => b.id !== s.id);
			return;
		}
		const removeShafts = new Set<string>();
		const removeParts = new Set<string>();
		if (s.type === 'shaft') removeShafts.add(s.id);
		else removeParts.add(s.id);
		// 消えた軸の部品、消えたキャリアに載っていた軸、を繰り返し広げる
		for (let changed = true; changed;) {
			changed = false;
			for (const p of d.parts) {
				if (!removeParts.has(p.id) && p.kind !== 'rack' && removeShafts.has(p.shaft)) {
					removeParts.add(p.id);
					changed = true;
				}
			}
			for (const t of d.shafts) {
				if (!removeShafts.has(t.id) && t.mount != null && removeParts.has(t.mount)) {
					removeShafts.add(t.id);
					changed = true;
				}
			}
		}
		d.parts = d.parts.filter(p => !removeParts.has(p.id));
		// 部品が無くなった軸（モーターなども無いもの）は消す
		d.shafts = d.shafts.filter(t => !removeShafts.has(t.id) && (isFixed(t.id) || d.parts.some(p => p.kind !== 'rack' && p.shaft === t.id)));
		const pulleys = new Set(d.parts.filter(p => p.kind === 'pulley').map(p => p.id));
		d.belts = d.belts.filter(b => pulleys.has(b.a) && pulleys.has(b.b));
	});
	selected.value = null;
}

//#endregion

//#region 置く・選ぶ・動かす

type Hit = Selection;

/** 指した所にあるもの（選んでいる層を先に、小さいものを先に） */
function hitTest(x: number, y: number): Hit | null {
	const tol = pickTolerance(6);
	// 同じ中心に軸がいくつもある（遊星の太陽・キャリア・内歯車）ときは、選んでいる層に部品がある軸を先に
	const near = doc.value.shafts.map(s => {
		const [sx, sy] = shaftPos(s);
		return { id: s.id, d: Math.hypot(x - sx, y - sy) };
	}).filter(s => s.d < tol).sort((a, b) => a.d - b.d);
	for (const s of near) {
		const onLayer = doc.value.parts.find(p => p.kind !== 'rack' && p.shaft === s.id && p.layer === layer.value);
		if (onLayer != null) return { type: 'part', id: onLayer.id };
	}
	if (near.length > 0) return { type: 'shaft', id: near[0].id };
	const candidates: { hit: Hit; size: number; onLayer: boolean }[] = [];
	for (const p of doc.value.parts) {
		const onLayer = p.layer === layer.value;
		if (p.kind === 'rack') {
			const ux = Math.cos(p.angle);
			const uy = Math.sin(p.angle);
			const along = (x - p.x) * ux + (y - p.y) * uy;
			const side = -(x - p.x) * uy + (y - p.y) * ux;
			if (along >= 0 && along <= p.length && side > -4 * p.m && side < 1.5 * p.m) candidates.push({ hit: { type: 'part', id: p.id }, size: 4 * p.m, onLayer });
			continue;
		}
		if (p.kind === 'carrier') {
			// 腕（中心から遊星の軸への線）の近く
			if (carrierArms(p).some(arm => distToSegment(x, y, arm.from, arm.to) < tol)) {
				candidates.push({ hit: { type: 'part', id: p.id }, size: Math.max(...carrierArms(p).map(arm => Math.hypot(arm.to[0] - arm.from[0], arm.to[1] - arm.from[1]))), onLayer });
			}
			continue;
		}
		const s = shaftById(p.shaft);
		if (s == null) continue;
		const [sx, sy] = shaftPos(s);
		const d = Math.hypot(x - sx, y - sy);
		const r = outerRadius(p);
		if (p.kind === 'ring' ? d < r && d > pitchRadius(p) - p.m : d < r) candidates.push({ hit: { type: 'part', id: p.id }, size: r, onLayer });
	}
	candidates.sort((a, b) => (a.onLayer === b.onLayer ? a.size - b.size : a.onLayer ? -1 : 1));
	if (candidates.length > 0) return candidates[0].hit;
	for (const b of beltShapes.value) {
		for (const [p, q] of b.lines) {
			if (distToSegment(x, y, p, q) < tol) return { type: 'belt', id: b.id };
		}
	}
	return null;
}

function distToSegment(x: number, y: number, p: [number, number], q: [number, number]): number {
	const dx = q[0] - p[0];
	const dy = q[1] - p[1];
	const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy);
}

const hover = ref<{ x: number; y: number } | null>(null);

/** 置く大きさ（歯数・直径が範囲の外なら null） */
function newSize(): { z: number; m: number; r: number } | { d: number; r: number } | null {
	if (tool.value === 'pulley') {
		const d = Number(newD.value);
		return Number.isFinite(d) && d >= SANDBOX_LIMITS.pulley[0] && d <= SANDBOX_LIMITS.pulley[1] ? { d, r: d / 2 } : null;
	}
	const z = Number(newZ.value);
	if (!Number.isInteger(z) || z < SANDBOX_LIMITS.teeth[0] || z > SANDBOX_LIMITS.teeth[1]) return null;
	return { z, m: newM.value, r: newM.value * z / 2 };
}

/** 軸の近さの幅 [mm]。キーボードの十字は 5 mm の方眼の上だけを動くので、拡大していても方眼から外れた軸に届くようにする */
function pickTolerance(px: number): number {
	return cursor.value != null ? Math.max(px / scale.value, 3.6) : px / scale.value;
}

/** 置く位置: 近くの軸があればその軸、かみ合う位置が近ければそこ、ほかは 5 mm の方眼 */
function placement(x: number, y: number): { x: number; y: number; shaft: string | null } | null {
	const size = newSize();
	if (size == null) return null;
	const tol = pickTolerance(8);
	for (const s of doc.value.shafts) {
		if (s.mount == null && Math.hypot(x - s.x, y - s.y) < tol) return { x: s.x, y: s.y, shaft: s.id };
	}
	if (tool.value === 'gear' && 'z' in size) {
		const snap = snapToMesh(doc.value, x, y, size.z, size.m, layer.value);
		if (snap != null) return { x: clampCoord(snap.x), y: clampCoord(snap.y), shaft: null };
	}
	return { x: clampCoord(Math.round(x / 5) * 5), y: clampCoord(Math.round(y / 5) * 5), shaft: null };
}

const ghost = computed(() => {
	const h = hover.value;
	if (h == null) return null;
	if (tool.value !== 'gear' && tool.value !== 'ring' && tool.value !== 'pulley') return null;
	const pos = placement(h.x, h.y);
	const size = newSize();
	if (pos == null || size == null) return null;
	let path: string | null = null;
	if ('z' in size) path = tool.value === 'ring' ? ringOutlinePath(size.z, size.m, 0) : gearOutlinePath(size.z, size.m, 20, 0, 0, 3);
	return { x: pos.x, y: pos.y, path, r: size.r };
});

function place(x: number, y: number) {
	const pos = placement(x, y);
	const size = newSize();
	if (pos == null || size == null) {
		os.toast(i18n.ts._mech._sandbox.invalidSize);
		return;
	}
	const kind = tool.value as 'gear' | 'ring' | 'pulley';
	if (!stockAllows(kind === 'pulley' ? 'pulley' : 'gear', 'z' in size ? size.z : size.d) || (puzzleDef.value != null && kind === 'ring')) {
		os.toast(i18n.ts._mech._sandbox.noStock);
		return;
	}
	if (pos.shaft != null && doc.value.parts.some(p => p.kind !== 'rack' && p.shaft === pos.shaft && p.layer === layer.value)) {
		os.toast(i18n.ts._mech._sandbox.layerTaken);
		return;
	}
	if (doc.value.parts.length >= SANDBOX_LIMITS.parts || (pos.shaft == null && doc.value.shafts.length >= SANDBOX_LIMITS.shafts)) {
		os.toast(i18n.ts._mech._sandbox.tooMany);
		return;
	}
	const partId = newId('p');
	change(d => {
		let shaftId = pos.shaft;
		if (shaftId == null) {
			shaftId = newId('s');
			d.shafts.push({ id: shaftId, x: pos.x, y: pos.y, mount: null, motor: null, brake: false, output: false });
		}
		if (kind === 'pulley' && 'd' in size) d.parts.push({ id: partId, kind: 'pulley', shaft: shaftId, layer: layer.value, d: size.d });
		else if ('z' in size) d.parts.push({ id: partId, kind, shaft: shaftId, layer: layer.value, z: size.z, m: size.m } as SandboxPart);
	});
	selected.value = { type: 'part', id: partId };
}

function placeRack(x: number, y: number) {
	if (doc.value.parts.length >= SANDBOX_LIMITS.parts) return;
	const id = newId('p');
	change(d => {
		d.parts.push({ id, kind: 'rack', x: clampCoord(Math.round(x / 5) * 5 - 100), y: clampCoord(Math.round(y / 5) * 5), angle: 0, length: 200, layer: layer.value, m: newM.value });
	});
	selected.value = { type: 'part', id };
}

/** 遊星歯車のひとそろい（太陽 z24・遊星 z18 が 3 つ・内歯車 z60、m は選んでいるもの）。キャリアは 1 つ上の層に */
function placePlanetary(x: number, y: number) {
	if (doc.value.parts.length + 6 > SANDBOX_LIMITS.parts || doc.value.shafts.length + 6 > SANDBOX_LIMITS.shafts) {
		os.toast(i18n.ts._mech._sandbox.tooMany);
		return;
	}
	const m = newM.value;
	const a = m * (24 + 18) / 2;
	// 遊星の軸も範囲に入るよう、腕の長さぶん内側に寄せる
	const cx = clampCoord(Math.round(x / 5) * 5, a);
	const cy = clampCoord(Math.round(y / 5) * 5, a);
	const l = layer.value;
	const carrierLayer = Math.min(SANDBOX_LIMITS.layers - 1, l + 1) === l ? Math.max(0, l - 1) : l + 1;
	const ids = { sun: newId('s'), arm: newId('s'), ring: newId('s'), k: newId('p') };
	change(d => {
		d.shafts.push(
			{ id: ids.sun, x: cx, y: cy, mount: null, motor: { rpm: 100, torque: 1 }, brake: false, output: false },
			{ id: ids.arm, x: cx, y: cy, mount: null, motor: null, brake: false, output: true },
			{ id: ids.ring, x: cx, y: cy, mount: null, motor: null, brake: true, output: false },
		);
		d.parts.push(
			{ id: newId('p'), kind: 'gear', shaft: ids.sun, layer: l, z: 24, m },
			{ id: ids.k, kind: 'carrier', shaft: ids.arm, layer: carrierLayer },
			{ id: newId('p'), kind: 'ring', shaft: ids.ring, layer: l, z: 60, m },
		);
		for (let i = 0; i < 3; i++) {
			const th = i * 2 * Math.PI / 3;
			const sid = newId('s');
			d.shafts.push({ id: sid, x: cx + a * Math.cos(th), y: cy + a * Math.sin(th), mount: ids.k, motor: null, brake: false, output: false });
			d.parts.push({ id: newId('p'), kind: 'gear', shaft: sid, layer: l, z: 18, m });
		}
	});
}

const beltStartPos = computed<[number, number] | null>(() => {
	const p = doc.value.parts.find(q => q.id === beltStart.value);
	if (p?.kind !== 'pulley') return null;
	const s = shaftById(p.shaft);
	return s == null ? null : shaftPos(s);
});

function pickBelt(hit: Hit | null) {
	const p = hit?.type === 'part' ? doc.value.parts.find(q => q.id === hit.id) : undefined;
	if (p?.kind !== 'pulley' || shaftById(p.shaft)?.mount != null) {
		os.toast(i18n.ts._mech._sandbox.beltNeedsPulley);
		return;
	}
	if (beltStart.value == null || beltStart.value === p.id) {
		beltStart.value = p.id;
		return;
	}
	const a = beltStart.value;
	const startPart = doc.value.parts.find(q => q.id === a);
	if (startPart?.kind === 'pulley' && startPart.shaft === p.shaft) {
		os.toast(i18n.ts._mech._sandbox.beltSameShaft);
		return;
	}
	if (!stockAllows('belt') || doc.value.belts.length >= SANDBOX_LIMITS.belts) {
		os.toast(i18n.ts._mech._sandbox.noStock);
		return;
	}
	const id = newId('b');
	change(d => {
		d.belts.push({ id, a, b: p.id, crossed: false } satisfies Belt);
	});
	beltStart.value = null;
	selected.value = { type: 'belt', id };
}

type Drag =
	| { kind: 'pan'; startClient: [number, number]; startCenter: [number, number] }
	| { kind: 'move'; start: [number, number]; shafts: { id: string; x: number; y: number }[]; snapShaft: string; snapshot: string; moved: boolean }
	| { kind: 'rack'; start: [number, number]; id: string; x: number; y: number; snapshot: string; moved: boolean };

let drag: Drag | null = null;
const pointers = new Map<number, [number, number]>();
let pinchDistance: number | null = null;
/** 置く道具で押している指。離したときに置く（2 本目の指が来たら、拡大とみなして置かない） */
let placing: number | null = null;

/** 道具で 1 点を押したときの処理（ポインターとキーボードの両方から）。「選ぶ」の道具なら何もせず false */
function applyTool(x: number, y: number): boolean {
	switch (tool.value) {
		case 'gear':
		case 'ring':
		case 'pulley':
			place(x, y);
			return true;
		case 'rack':
			placeRack(x, y);
			return true;
		case 'planetary':
			placePlanetary(x, y);
			return true;
		case 'belt':
			pickBelt(hitTest(x, y));
			return true;
		default:
			return false;
	}
}

function onPointerDown(ev: PointerEvent) {
	hideCursor();
	svgEl.value?.setPointerCapture(ev.pointerId);
	pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
	if (pointers.size === 2) {
		// 2 本指は拡大縮小だけ
		const [a, b] = [...pointers.values()];
		pinchDistance = Math.hypot(a[0] - b[0], a[1] - b[1]);
		cancelDrag();
		placing = null;
		hover.value = null;
		return;
	}
	const [x, y] = toWorld(ev);
	if (tool.value !== 'select') {
		if (pointers.size === 1 && ev.button === 0) {
			placing = ev.pointerId;
			// 指でも、離す前に置く位置の影が見えるように
			hover.value = { x, y };
		}
		return;
	}
	const hit = hitTest(x, y);
	selected.value = hit;
	const part = hit?.type === 'part' ? doc.value.parts.find(p => p.id === hit.id) : undefined;
	if (part?.kind === 'rack') {
		if (puzzleDef.value == null || !isFixedPart(part.id)) drag = { kind: 'rack', start: [x, y], id: part.id, x: part.x, y: part.y, snapshot: JSON.stringify(doc.value), moved: false };
		return;
	}
	const shaftId = hit?.type === 'shaft' ? hit.id : part != null ? part.shaft : null;
	if (shaftId != null) {
		const group = moveGroup(shaftId);
		if (group.length > 0) {
			drag = { kind: 'move', start: [x, y], shafts: group.map(s => ({ id: s.id, x: s.x, y: s.y })), snapShaft: shaftId, snapshot: JSON.stringify(doc.value), moved: false };
		}
		return;
	}
	drag = { kind: 'pan', startClient: [ev.clientX, ev.clientY], startCenter: [...center.value] };
}

/** 一緒に動かす軸: 同じ位置に重なった地面の軸と、それをキャリアの軸にした遊星。動かせない軸が入っていれば動かさない */
function moveGroup(shaftId: string): Shaft[] {
	const s = shaftById(shaftId);
	if (s == null) return [];
	let group: Shaft[];
	if (s.mount != null) {
		group = [s];
	} else {
		group = doc.value.shafts.filter(t => t.mount == null && Math.hypot(t.x - s.x, t.y - s.y) < 1e-6);
		const ids = new Set(group.map(t => t.id));
		const carriers = new Set(doc.value.parts.filter(p => p.kind === 'carrier' && ids.has(p.shaft)).map(p => p.id));
		group = group.concat(doc.value.shafts.filter(t => t.mount != null && carriers.has(t.mount)));
	}
	return group.some(t => isFixed(t.id)) ? [] : group;
}

function onPointerMove(ev: PointerEvent) {
	if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
	if (pointers.size === 2 && pinchDistance != null) {
		const [a, b] = [...pointers.values()];
		const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
		if (dist > 0) zoomBy(dist / pinchDistance);
		pinchDistance = dist;
		return;
	}
	const [x, y] = toWorld(ev);
	hover.value = { x, y };
	if (drag == null) return;
	if (drag.kind === 'pan') {
		center.value = [drag.startCenter[0] - (ev.clientX - drag.startClient[0]) / scale.value, drag.startCenter[1] - (ev.clientY - drag.startClient[1]) / scale.value];
		return;
	}
	let dx = x - drag.start[0];
	let dy = y - drag.start[1];
	if (!drag.moved && Math.hypot(dx, dy) * scale.value < 3) return;
	drag.moved = true;
	if (drag.kind === 'rack') {
		const rd = drag;
		const r = doc.value.parts.find(p => p.id === rd.id);
		if (r?.kind === 'rack') {
			r.x = clampCoord(Math.round(rd.x + dx));
			r.y = clampCoord(Math.round(rd.y + dy));
		}
		time.value = 0;
		return;
	}
	// 掴んだ軸の歯車を、層ごとにかみ合いに吸い付ける（段歯車は 2 つの層が両方かみ合う点を先に選ぶ）
	const md = drag;
	const lead = md.shafts.find(s => s.id === md.snapShaft);
	if (lead != null) {
		const moving = new Set(drag.shafts.map(s => s.id));
		const gears = doc.value.parts.flatMap(p => (p.kind === 'gear' && p.shaft === lead.id ? [{ z: p.z, m: p.m, layer: p.layer }] : []));
		let tx = Math.round((lead.x + dx) / 5) * 5;
		let ty = Math.round((lead.y + dy) / 5) * 5;
		if (gears.length > 0) {
			const others = { ...doc.value, parts: doc.value.parts.filter(p => p.kind === 'rack' || !moving.has(p.shaft)) };
			const snap = snapShaftToMesh(others, lead.x + dx, lead.y + dy, gears);
			if (snap != null) {
				tx = snap.x;
				ty = snap.y;
			}
		}
		dx = tx - lead.x;
		dy = ty - lead.y;
	}
	// まとめて動かす軸（遊星のひとそろいなど）の形を崩さないよう、ずらす量のほうを範囲に収める
	const lim = SANDBOX_LIMITS.coord;
	for (const m of drag.shafts) {
		dx = Math.max(-lim - m.x, Math.min(lim - m.x, dx));
		dy = Math.max(-lim - m.y, Math.min(lim - m.y, dy));
	}
	for (const m of drag.shafts) {
		const s = shaftById(m.id);
		if (s == null) continue;
		s.x = clampCoord(m.x + dx);
		s.y = clampCoord(m.y + dy);
	}
	time.value = 0;
}

function onPointerUp(ev: PointerEvent) {
	pointers.delete(ev.pointerId);
	if (pointers.size < 2) pinchDistance = null;
	if (placing === ev.pointerId) {
		placing = null;
		const box = svgEl.value?.getBoundingClientRect();
		// 図の外で離したら置かない
		if (box != null && ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom) applyTool(...toWorld(ev));
	}
	if (drag != null && drag.kind !== 'pan' && drag.moved) {
		undoStack.value = [...undoStack.value.slice(-UNDO_LIMIT + 1), drag.snapshot];
		redoStack.value = [];
		afterChange();
	}
	drag = null;
}

function onPointerCancel(ev: PointerEvent) {
	placing = null;
	onPointerUp(ev);
}

function cancelDrag() {
	if (drag != null && drag.kind !== 'pan' && drag.moved) {
		doc.value = JSON.parse(drag.snapshot);
	}
	drag = null;
}

function onWheel(ev: WheelEvent) {
	zoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15, toWorld(ev));
}

//#region 図のキーボード操作（矢印で十字を動かし、Enter・Space で押す、Delete で十字の下のものを消す。Esc と Ctrl+Z は下の onKeydown）

const kbdHelpId = `mk-mech-sandbox-${genId()}`;
/** 十字の位置（キーボードで動かしている間だけ）と、隠したときの位置 */
const cursor = ref<[number, number] | null>(null);
let lastCursor: [number, number] | null = null;
/** 読み上げの 1 行 */
const announce = ref('');

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function hideCursor() {
	if (cursor.value == null) return;
	cursor.value = null;
	hover.value = null;
}

function setCursor(at: [number, number]) {
	cursor.value = lastCursor = at;
	// 画面の外に出たら、ついていく
	const hw = width.value / 2 / scale.value * 0.9;
	const hh = height.value / 2 / scale.value * 0.9;
	const [cx, cy] = center.value;
	center.value = [Math.min(at[0] + hw, Math.max(at[0] - hw, cx)), Math.min(at[1] + hh, Math.max(at[1] - hh, cy))];
	hover.value = { x: at[0], y: at[1] };
}

function hitName(hit: Hit | null): string | null {
	if (hit == null) return null;
	const p = hit.type === 'part' ? doc.value.parts.find(q => q.id === hit.id) : undefined;
	return p != null ? partTitle(p) : hit.type === 'belt' ? i18n.ts._mech._sandbox.toolBelt : i18n.ts._mech._sandbox.shaft;
}

function onStageKeydown(ev: KeyboardEvent) {
	if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const dir = Object.hasOwn(ARROWS, ev.key) ? ARROWS[ev.key] : null;
	const isPress = ev.key === 'Enter' || ev.key === ' ';
	const isDelete = ev.key === 'Delete' || ev.key === 'Backspace';
	if (dir == null && !isPress && !(isDelete && cursor.value != null)) return;
	const at = cursor.value ?? lastCursor ?? [clampCoord(Math.round(center.value[0] / 5) * 5), clampCoord(Math.round(center.value[1] / 5) * 5)];
	if (dir != null) {
		// 方眼 1 目（5 mm）ずつ。Shift で 10 目
		const step = ev.shiftKey ? 50 : 5;
		const next: [number, number] = cursor.value == null ? at : [clampCoord(at[0] + dir[0] * step), clampCoord(at[1] + dir[1] * step)];
		setCursor(next);
		const what = hitName(hitTest(...next));
		const pos = i18n.tsx._mech._sandbox.kbdAt({ x: next[0].toString(), y: next[1].toString() });
		announce.value = what == null ? pos : `${pos} ${what}`;
	} else if (isDelete) {
		const hit = hitTest(...at);
		// 十字の下に何も無ければ、選んでいるものを消す（下の onKeydown に任せる）
		if (hit == null) return;
		const name = hitName(hit) ?? '';
		selected.value = hit;
		const ok = canDeleteSelected.value;
		if (ok) deleteSelected();
		announce.value = ok ? i18n.tsx._mech._sandbox.kbdDeleted({ name }) : i18n.ts._mech._sandbox.kbdFixed;
	} else if (!ev.repeat) {
		setCursor(at);
		const before = JSON.stringify(doc.value);
		if (!applyTool(...at)) {
			const hit = hitTest(...at);
			selected.value = hit;
			announce.value = hit == null ? i18n.ts._mech._sandbox.kbdNothing : i18n.tsx._mech._sandbox.kbdSelected({ name: hitName(hit) ?? '' });
		} else if (JSON.stringify(doc.value) !== before) {
			announce.value = i18n.tsx._mech._sandbox.kbdPlaced({ name: tool.value === 'planetary' ? i18n.ts._mech._sandbox.toolPlanetary : hitName(selected.value) ?? '' });
		} else {
			announce.value = tool.value === 'belt' && beltStart.value != null ? i18n.ts._mech._sandbox.beltHint2 : i18n.ts._mech._sandbox.kbdNotPlaced;
		}
	}
	ev.preventDefault();
	ev.stopPropagation();
}

//#endregion

function onKeydown(ev: KeyboardEvent) {
	if (!keyScreen.isMine()) return;
	const target = ev.target as HTMLElement | null;
	if (target != null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
	if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
		ev.preventDefault();
		if (ev.shiftKey) redo(); else undo();
	} else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
		ev.preventDefault();
		redo();
	} else if (ev.key === 'Delete' || ev.key === 'Backspace') {
		if (selected.value != null) {
			ev.preventDefault();
			deleteSelected();
		}
	} else if (ev.key === 'Escape') {
		setTool('select');
		selected.value = null;
		hideCursor();
	}
}

//#endregion

//#region 保存と共有

function saveFile() {
	const blob = new Blob([JSON.stringify(doc.value, null, '\t')], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = 'gear-sandbox.json';
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileEl = useTemplateRef('fileEl');

function openFile() {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event) {
	const input = ev.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = '';
	if (file == null) return;
	if (file.size > MAX_FILE_BYTES) {
		os.alert({ type: 'error', text: i18n.ts._mech._sandbox.loadFailed });
		return;
	}
	loadText(await file.text());
}

async function loadDrive() {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	try {
		const buf = await fetchWithLimit(f.url, MAX_FILE_BYTES);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._sandbox.loadFailed });
	}
}

function loadText(text: string) {
	let next: SandboxDoc | null = null;
	try {
		next = validateDoc(JSON.parse(text));
	} catch {
		next = null;
	}
	if (next == null) {
		os.alert({ type: 'error', text: i18n.ts._mech._sandbox.loadFailed });
		return;
	}
	const loaded = next;
	change(d => Object.assign(d, loaded));
	selected.value = null;
	fitView();
}

async function clearAll() {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._sandbox.clearConfirm });
	if (canceled) return;
	change(d => Object.assign(d, emptyDoc()));
}

const sharing = ref(false);

async function share() {
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(doc.value)], { type: 'application/json' });
		const file = await uploadFile(blob, { name: 'gear-sandbox.json' }).filePromise;
		const out = outputs.value.at(0);
		const text = out != null ? i18n.tsx._mech._sandbox.shareTextWithOutput({ output: out.rpmText }) : i18n.ts._mech._sandbox.shareText;
		os.post({ initialText: `${text}\n#MechSandbox`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

function sharePuzzle() {
	const p = puzzleDef.value;
	if (p == null) return;
	const parts = partsUsed.value;
	os.post({
		initialText: `${i18n.tsx._mech._sandbox.sharePuzzleText({ n: (puzzleIndex.value + 1).toString(), title: puzzleText(p.key).title, parts: parts.toString() })}\n#MechGearPuzzle`,
		instant: true,
	});
}

//#endregion

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
	const el = stageEl.value;
	if (el != null) {
		resizeObserver = new ResizeObserver(() => {
			width.value = el.clientWidth;
			height.value = el.clientHeight;
		});
		resizeObserver.observe(el);
		width.value = el.clientWidth;
		height.value = el.clientHeight;
	}
	if (puzzleDef.value != null) newM.value = puzzleDef.value.module;
	fitView();
	listen(true);
});

/** キー操作を受けるか。ほかのページに移ってページが残っている間（KeepAlive）は受けない */
let listening = false;

const keyScreen = useKeyScreen();

function listen(on: boolean) {
	if (on === listening) return;
	listening = on;
	if (on) {
		keyScreen.open();
		window.addEventListener('keydown', onKeydown);
	} else {
		keyScreen.close();
		window.removeEventListener('keydown', onKeydown);
	}
}

/** 描き直しを止める（動かしている状態は残し、戻ったら続きから動かす） */
function pauseFrames() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
}

onActivated(() => {
	listen(true);
	if (playing.value && rafId == null) {
		lastFrame = performance.now();
		rafId = window.requestAnimationFrame(frame);
	}
});

onDeactivated(() => {
	listen(false);
	pauseFrames();
});

onUnmounted(() => {
	resizeObserver?.disconnect();
	pauseFrames();
	listen(false);
});

definePage(() => ({
	title: puzzleDef.value != null ? i18n.ts._mech._gearPuzzle.title : i18n.ts._mech._sandbox.title,
	icon: puzzleDef.value != null ? 'ti ti-puzzle' : 'ti ti-settings',
}));
</script>

<style module lang="scss">
.panel {
	padding: 12px 16px;
}

.toolbar {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 16px;
	align-items: center;
}

.segment {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	align-items: center;
}

.segmentLabel, .paramLabel {
	font-size: 0.85em;
	opacity: 0.75;
	margin-right: 4px;
}

.paramLabel {
	margin-bottom: 4px;
}

.toolButton {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 6px 10px;
	border-radius: 8px;
	background: var(--MI_THEME-buttonBg);
	font-size: 0.9em;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}
}

.active {
	background: var(--MI_THEME-accent) !important;
	color: var(--MI_THEME-fgOnAccent);
}

@media (max-width: 600px) {
	.toolText {
		display: none;
	}
}

.layerDot {
	display: inline-block;
	width: 10px;
	height: 10px;
	border-radius: 50%;
}

.params {
	display: flex;
	flex-wrap: wrap;
	gap: 12px;
	align-items: flex-end;
}

.paramInput {
	width: 9em;
}

.hint {
	font-size: 0.9em;
	opacity: 0.8;
}

.stage {
	position: relative;
	height: min(62vh, 560px);
	border-radius: var(--MI-radius);
	overflow: hidden;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
}

.svg {
	display: block;
	width: 100%;
	height: 100%;
	touch-action: none;
	user-select: none;
	cursor: grab;
}

.svg:focus-visible {
	outline: solid 2px var(--MI_THEME-focus);
	outline-offset: -2px;
}

.cursor {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 2.5;
	vector-effect: non-scaling-stroke;
	pointer-events: none;
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.placing {
	cursor: crosshair;
}

.grid line {
	stroke: var(--MI_THEME-fg);
	stroke-opacity: 0.06;
	vector-effect: non-scaling-stroke;
}

.grid .gridMajor {
	stroke-opacity: 0.14;
}

.part {
	stroke: #1b1f2a;
	stroke-width: 1;
	stroke-linejoin: round;
	vector-effect: non-scaling-stroke;
}

.spoke {
	stroke: #1b1f2a;
	stroke-opacity: 0.55;
	stroke-width: 2;
	stroke-linecap: round;
	vector-effect: non-scaling-stroke;
}

.carrier {
	stroke: #8a8f9c;
	stroke-width: 7;
	stroke-linecap: round;
	vector-effect: non-scaling-stroke;
}

.belt line {
	stroke: color-mix(in srgb, var(--MI_THEME-fg) 75%, var(--MI_THEME-panel));
	stroke-width: 3;
	stroke-linecap: round;
	vector-effect: non-scaling-stroke;
}

.beltDraft {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
	stroke-dasharray: 6 4;
	vector-effect: non-scaling-stroke;
}

.selectedStroke, .belt.selectedStroke line {
	stroke: var(--MI_THEME-accent) !important;
	stroke-width: 3 !important;
}

.collideStroke {
	stroke: #ff3b5c !important;
	stroke-width: 3 !important;
	stroke-dasharray: 5 3;
}

.culpritStroke line {
	stroke: #ff3b5c !important;
}

.culpritMark {
	fill: #ff3b5c;
	fill-opacity: 0.35;
	stroke: #ff3b5c;
	stroke-width: 2;
	vector-effect: non-scaling-stroke;
}

.shaft {
	fill: #fff;
	stroke: #1b1f2a;
	stroke-width: 1.5;
	vector-effect: non-scaling-stroke;
}

.selectedShaft {
	fill: var(--MI_THEME-accent);
}

.badgeMotor {
	fill: #ff7a2f;
}

.badgeBrake {
	fill: #8a8f9c;
}

.badgeOutput {
	fill: #2fb36b;
}

.badgeText {
	fill: #fff;
	font-size: 11px;
	font-weight: bold;
	text-anchor: middle;
}

.ghost {
	fill: var(--MI_THEME-accent);
	fill-opacity: 0.25;
	stroke: var(--MI_THEME-accent);
	stroke-dasharray: 4 3;
	vector-effect: non-scaling-stroke;
	pointer-events: none;

	* {
		vector-effect: non-scaling-stroke;
	}
}

.zoomButtons {
	position: absolute;
	right: 8px;
	bottom: 8px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.zoomButton {
	width: 32px;
	height: 32px;
	border-radius: 8px;
	background: var(--MI_THEME-buttonBg);
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 24px;
	text-align: center;
	opacity: 0.6;
	pointer-events: none;
}

.error {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.warn {
	color: var(--MI_THEME-warn);
}

.small {
	font-size: 0.85em;
	opacity: 0.8;
	font-weight: normal;
}

.output {
	padding: 6px 0;
}

.outputMain {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 12px;
	align-items: baseline;
	font-size: 1.1em;
}

.badgeInline {
	display: inline-block;
	width: 1.4em;
	height: 1.4em;
	line-height: 1.4em;
	border-radius: 50%;
	background: #2fb36b;
	color: #fff;
	text-align: center;
	font-size: 0.8em;
}

.subtitle {
	font-weight: bold;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.howTo {
	margin: 8px 0;
	padding-left: 1.4em;
	line-height: 1.7;
}

.puzzleHead {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: space-between;
	align-items: flex-start;
}

.puzzleTitle {
	font-weight: bold;
	font-size: 1.15em;
}

.puzzleDesc {
	margin-top: 4px;
	opacity: 0.85;
}

.puzzleTarget {
	margin-top: 6px;
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.puzzleNav {
	display: flex;
	gap: 6px;
	align-items: center;
}

.stock {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	align-items: center;
	margin-top: 10px;
}

.stockLabel {
	font-size: 0.85em;
	opacity: 0.75;
}

.stockChip {
	padding: 4px 10px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-size: 0.9em;
}

.stockEmpty {
	opacity: 0.4;
}

.star {
	color: color-mix(in srgb, #e09a00 75%, var(--MI_THEME-fg));
}

.status {
	display: grid;
	margin-top: 10px;
}

.statusLayer {
	grid-area: 1 / 1;
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	align-items: center;
	padding: 8px 12px;
	border-radius: 8px;
}

.pending {
	background: var(--MI_THEME-bg);
	opacity: 0.8;
}

.solved {
	background: rgba(47, 179, 107, 0.15);
	color: color-mix(in srgb, #2fb36b 55%, var(--MI_THEME-fg));
	font-weight: bold;
}
</style>

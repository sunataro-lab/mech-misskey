<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 粒子法の工房（バードストライクとデブリの衝突。Mech-Misskey で追加。mech.9）。計算は「計算する」を押してから画面の Web Worker だけで行い、サーバーには送らない（共有はノートに *.mechsph.json か、書き出した動画を添えて） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div :class="$style.layout">
			<div class="_panel" :class="[$style.panel, $style.main]">
				<div :class="$style.row">
					<MkButton small :primary="kase === 'bird'" :aria-pressed="kase === 'bird'" :disabled="state === 'running'" @click="setCase('bird')"><i class="ti ti-feather"></i> {{ i18n.ts._mech._sphLab.caseBird }}</MkButton>
					<MkButton small :primary="kase === 'debris'" :aria-pressed="kase === 'debris'" :disabled="state === 'running'" @click="setCase('debris')"><i class="ti ti-meteor"></i> {{ i18n.ts._mech._sphLab.caseDebris }}</MkButton>
				</div>
				<div :class="$style.note">{{ kase === 'bird' ? i18n.ts._mech._sphLab.intro : i18n.ts._mech._sphLab.introDebris }}</div>
				<div :class="$style.note">
					{{ i18n.ts._mech._sphLab.caveat }}
					<button class="_textButton" :aria-expanded="openNotes.limits" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._sphLab.limits })" @click="openNotes.limits = !openNotes.limits"><i :class="openNotes.limits ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button>
				</div>
				<div v-if="openNotes.limits" :class="[$style.note, $style.lines]">{{ kase === 'bird' ? i18n.ts._mech._sphLab.note : i18n.ts._mech._sphLab.noteDebris }}</div>
				<div ref="boxEl" :class="$style.box">
					<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="kase === 'bird' ? i18n.ts._mech._sphLab.scene : i18n.ts._mech._sphLab.sceneDebris"></canvas>
				</div>
				<!-- mech.2: 塗る値を選ぶ（速さと応力を混ぜない）。スケールと数値つきのカラーバーは絵の中に描く -->
				<div :class="$style.row">
					<MkSelect v-model="colorBy" :items="colorItems" small>
						<template #label>{{ i18n.ts._mech._sphLab.colorBy }}</template>
					</MkSelect>
				</div>
				<div v-if="colorBy === 'phase' || colorBy === 'stress'" :class="$style.legend">
					<template v-if="colorBy === 'phase'">
						<template v-for="(c, k) in PHASE_COLORS" :key="k">
							<span :class="$style.dot" :style="{ background: c }"></span>
							<span>{{ i18n.ts._mech._sphLab.phases[PHASE_KEYS[k]] }}</span>
						</template>
					</template>
					<template v-else>
						<span :class="$style.dot" :style="{ background: FAILED_COLOR }"></span>
						<span>{{ i18n.ts._mech._sphLab.failedColor }}</span>
					</template>
				</div>
				<MkMfmPlot v-if="plot != null" v-bind="plot.axes" :series="plot.series" :hlines="plot.hlines" :xLabel="plot.xLabel" :yLabel="plot.yLabel" :ariaLabel="plot.label"/>
				<div :class="$style.info">
					<span v-if="snapshot != null">t = {{ fmt(snapshot.t * 1e6, 4) }} µs</span>
					<template v-if="birdResult != null">
						<span>{{ i18n.ts._mech._sphLab.peak }}: <b>{{ fmt(birdResult.peak / 1e6, 3) }} MPa</b>{{ i18n.tsx._mech._sphLab.ratioPH({ r: fmt(birdResult.peak / birdResult.pH, 2), t: fmt(birdResult.peakT * 1e6, 3) }) }}</span>
						<span v-if="birdResult.steady != null">{{ i18n.ts._mech._sphLab.steady }}: <b>{{ fmt(birdResult.steady / 1e6, 3) }} MPa</b>{{ i18n.tsx._mech._sphLab.ratioPs({ r: fmt(birdResult.steady / birdResult.pS, 2) }) }}</span>
						<span v-if="birdResult.force != null">{{ i18n.ts._mech._sphLab.force }}: <b>{{ fmt(birdResult.force / 1e6, 3) }} MPa</b>{{ i18n.tsx._mech._sphLab.ratioPs({ r: fmt(birdResult.force / birdResult.pS, 2) }) }}</span>
						<span>{{ i18n.ts._mech._sphLab.defl }}: <b>{{ fmt(birdResult.defl * 1000, 3) }} mm</b></span>
						<span>{{ i18n.ts._mech._sphLab.yielded }}: <b>{{ fmt(birdResult.yielded * 100, 3) }} %</b><template v-if="birdResult.failed > 0">{{ i18n.tsx._mech._sphLab.paren({ text: `${i18n.ts._mech._sphLab.plateFailed} ${fmt(birdResult.failed * 100, 3)} %` }) }}</template></span>
					</template>
					<template v-if="debrisResult != null">
						<span>{{ i18n.ts._mech._sphLab.wallDefl }}: <b>{{ fmt(debrisResult.defl * 1000, 3) }} mm</b></span>
						<span>{{ i18n.ts._mech._sphLab.wallYield }}: <b>{{ fmt(debrisResult.yielded * 100, 3) }} %</b>{{ i18n.tsx._mech._sphLab.paren({ text: `${i18n.ts._mech._sphLab.wallFailed} ${fmt(debrisResult.failed * 100, 3)} %` }) }}</span>
						<span v-if="debrisResult.through > 0">{{ i18n.ts._mech._sphLab.through }}: <b>{{ fmt(debrisResult.through * 1e6, 3) }} mg</b></span>
						<span v-else>{{ i18n.ts._mech._sphLab.throughNone }}</span>
						<span>{{ i18n.ts._mech._sphLab.left }}: {{ i18n.ts._mech._sphLab.leftProj }} <b>{{ fmt(debrisResult.left.proj * 1e6, 3) }} mg</b><template v-if="debrisResult.bumper">{{ i18n.ts._mech._sphLab.listSep }}{{ i18n.ts._mech._sphLab.leftBumper }} <b>{{ fmt(debrisResult.left.bumper * 1e6, 3) }} mg</b></template>{{ i18n.ts._mech._sphLab.listSep }}{{ i18n.ts._mech._sphLab.leftWall }} <b>{{ fmt(debrisResult.left.wall * 1e6, 3) }} mg</b></span>
						<span v-if="ranPhase === 'none'">{{ i18n.ts._mech._sphLab.projPhase }}: {{ i18n.ts._mech._sphLab.projPhaseNone }}</span>
						<span v-else>{{ i18n.ts._mech._sphLab.projPhase }}: {{ i18n.ts._mech._sphLab.phases.melt }} <b>{{ fmt(debrisResult.melt * 100, 3) }} %</b><template v-if="ranPhase === 'all'">{{ i18n.ts._mech._sphLab.listSep }}{{ i18n.ts._mech._sphLab.phases.vapourOnset }} <b>{{ fmt(debrisResult.vapourOnset * 100, 3) }} %</b>{{ i18n.ts._mech._sphLab.listSep }}{{ i18n.ts._mech._sphLab.phases.vapour }} <b>{{ fmt(debrisResult.vapour * 100, 3) }} %</b></template><template v-else>{{ i18n.tsx._mech._sphLab.paren({ text: i18n.ts._mech._sphLab.mieNoVapour }) }}</template></span>
					</template>
					<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする（あとから足したライブリージョンは読まれないことがある） -->
					<span role="status" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined"><template v-if="stateText != null">{{ stateText }}</template></span>
				</div>
				<div v-if="birdResult != null" :class="$style.note">{{ i18n.ts._mech._sphLab.pHShort }}</div>
				<div v-if="debrisResult != null && ranPhase !== 'none'" :class="$style.note">{{ i18n.ts._mech._sphLab.phaseShort }}</div>
				<div :class="$style.row">
					<MkButton v-if="state !== 'running'" primary :disabled="!planned.ok" @click="start"><i class="ti ti-player-play"></i> {{ i18n.ts._mech._sphLab.run }}</MkButton>
					<MkButton v-else danger @click="stop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._sphLab.stop }}</MkButton>
				</div>
			</div>

			<div :class="$style.side">
				<template v-if="kase === 'bird'">
					<!-- 鳥 -->
					<div class="_panel" :class="$style.panel">
						<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-feather"></i> {{ i18n.ts._mech._sphLab.bird }}</div>
						<div :class="$style.row">
							<MkInput v-for="f in BIRD_FIELDS" :key="f.key" v-model="birdDraft[f.key]" type="number" small :class="$style.num" :disabled="state === 'running'">
								<template #label>{{ i18n.ts._mech._sphLab.fields[f.key] }}</template>
								<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
							</MkInput>
						</div>
					</div>
					<!-- 板 -->
					<div class="_panel" :class="$style.panel">
						<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-circle"></i> {{ i18n.ts._mech._sphLab.plate }}</div>
						<div :class="$style.row">
							<MkInput v-for="f in PLATE_FIELDS" :key="f.key" v-model="birdDraft[f.key]" type="number" small :class="$style.num" :disabled="state === 'running'">
								<template #label>{{ i18n.ts._mech._sphLab.fields[f.key] }}</template>
								<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
							</MkInput>
						</div>
						<div :class="$style.row">
							<MkSelect v-model="birdDraft.plateStrength" :items="PLATE_STRENGTH_ITEMS" small :disabled="state === 'running'">
								<template #label>{{ i18n.ts._mech._sphLab.strength }}</template>
							</MkSelect>
							<MkSelect v-model="birdDraft.plateFailure" :items="PLATE_FAILURE_ITEMS" small :disabled="state === 'running'">
								<template #label>{{ i18n.ts._mech._sphLab.failure }}</template>
							</MkSelect>
						</div>
						<div v-if="birdDraft.plateFailure === 'jc'" :class="$style.note">{{ i18n.ts._mech._sphLab.jcFailShort }}</div>
						<div :class="$style.note"><button class="_textButton" :aria-expanded="openNotes.plate" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._sphLab.plate })" @click="openNotes.plate = !openNotes.plate"><i :class="openNotes.plate ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button></div>
						<template v-if="openNotes.plate">
							<div :class="$style.note">{{ i18n.ts._mech._sphLab.plateNote }}</div>
							<div v-if="birdDraft.plateStrength === 'jc'" :class="$style.note">{{ i18n.ts._mech._sphLab.plateJcNote }}</div>
							<div v-if="birdDraft.plateFailure === 'jc'" :class="$style.note">{{ i18n.ts._mech._sphLab.jcFailNote }}</div>
						</template>
					</div>
				</template>
				<template v-else>
					<!-- 球とシールド -->
					<div class="_panel" :class="$style.panel">
						<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-meteor"></i> {{ i18n.ts._mech._sphLab.debris }}</div>
						<!-- バンパー無し（mech.2）: 厚さ 0 で、球が壁に直接当たる。間隔は使わない -->
						<MkSwitch :modelValue="withBumper" :disabled="state === 'running'" @update:modelValue="setBumper">{{ i18n.ts._mech._sphLab.withBumper }}</MkSwitch>
						<div :class="$style.row">
							<MkInput v-for="f in debrisFields" :key="f.key" v-model="debrisDraft[f.key]" type="number" small :class="$style.num" :disabled="state === 'running'">
								<template #label>{{ i18n.ts._mech._sphLab.debrisFields[f.key] }}</template>
								<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
							</MkInput>
						</div>
						<div :class="$style.note"><button class="_textButton" :aria-expanded="openNotes.debris" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._sphLab.debris })" @click="openNotes.debris = !openNotes.debris"><i :class="openNotes.debris ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button></div>
						<div v-if="openNotes.debris" :class="$style.note">{{ i18n.ts._mech._sphLab.debrisNote }}</div>
					</div>
					<!-- 材料の形 -->
					<div class="_panel" :class="$style.panel">
						<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-flask"></i> {{ i18n.ts._mech._sphLab.model }}</div>
						<!-- 球の材料（mech.2）。バンパーと壁はアルミのまま -->
						<MkSelect v-model="debrisDraft.proj" :items="PROJ_ITEMS" small :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.proj }}</template>
						</MkSelect>
						<div v-if="debrisDraft.proj !== 'al6061'" :class="$style.note">{{ i18n.ts._mech._sphLab.projShort[debrisDraft.proj] }}</div>
						<MkSelect v-model="debrisDraft.eos" :items="EOS_ITEMS" small :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.eos }}</template>
						</MkSelect>
						<MkSelect v-model="debrisDraft.strength" :items="STRENGTH_ITEMS" small :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.strength }}</template>
						</MkSelect>
						<MkSelect v-model="debrisDraft.failure" :items="FAILURE_ITEMS" small :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.failure }}</template>
						</MkSelect>
						<div v-if="debrisIgnores.strength && debrisDraft.proj !== 'alumina'" :class="$style.note">{{ i18n.ts._mech._sphLab.sgNoValues }}</div>
						<div v-if="debrisDraft.failure === 'jc'" :class="$style.note">{{ i18n.ts._mech._sphLab.jcFailShort }}</div>
						<div v-if="debrisIgnores.failure && debrisDraft.proj !== 'alumina' && debrisDraft.proj !== 'steel4340'" :class="$style.note">{{ i18n.ts._mech._sphLab.noJcFail }}</div>
						<div :class="$style.note"><button class="_textButton" :aria-expanded="openNotes.model" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._sphLab.model })" @click="openNotes.model = !openNotes.model"><i :class="openNotes.model ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button></div>
						<template v-if="openNotes.model">
							<div v-if="debrisDraft.proj !== 'al6061'" :class="$style.note">{{ i18n.ts._mech._sphLab.projNotes[debrisDraft.proj] }}</div>
							<div :class="[$style.note, $style.lines]">{{ i18n.ts._mech._sphLab.modelNote }}</div>
							<div v-if="debrisDraft.strength === 'steinberg'" :class="$style.note">{{ i18n.ts._mech._sphLab.sgNote }}</div>
							<div v-if="debrisDraft.failure === 'jc'" :class="$style.note">{{ i18n.ts._mech._sphLab.jcFailNote }}</div>
						</template>
					</div>
				</template>
				<!-- 粒子と見込み -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-grain"></i> {{ i18n.ts._mech._sphLab.particles }}</div>
					<div :class="$style.row">
						<MkInput v-if="kase === 'bird'" v-model="birdDraft.res" type="number" small :class="$style.num" :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.fields.res }}</template>
						</MkInput>
						<MkInput v-else v-model="debrisDraft.res" type="number" small :class="$style.num" :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.debrisFields.res }}</template>
						</MkInput>
						<MkButton small :disabled="state === 'running'" @click="resetDefaults"><i class="ti ti-restore"></i> {{ i18n.ts.resetToDefaultValue }}</MkButton>
					</div>
					<div v-if="planLines != null" :class="$style.note">
						<template v-for="(l, k) in planLines" :key="k">{{ l }}<br></template>
					</div>
					<div v-else :class="$style.error">{{ problemText }}</div>
				</div>

				<!-- 動画 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-movie"></i> {{ i18n.ts._mech._sphLab.video }}</div>
					<template v-if="videoMime != null">
						<div :class="$style.row">
							<MkButton v-if="video.state !== 'making'" small :disabled="!canMakeVideo" @click="makeVideo"><i class="ti ti-video"></i> {{ i18n.ts._mech._sphLab.videoMake }}</MkButton>
							<MkButton v-else small danger @click="cancelVideo"><i class="ti ti-x"></i> {{ i18n.ts._mech._sphLab.stop }}</MkButton>
							<template v-if="video.state === 'ready'">
								<MkButton small @click="saveVideo"><i class="ti ti-download"></i> {{ i18n.ts._mech._caeEditor.save }}</MkButton>
								<MkButton v-if="$i != null" small primary :disabled="sharing" @click="shareVideo"><i class="ti ti-share"></i> {{ i18n.ts._mech._sphLab.videoShare }}</MkButton>
							</template>
						</div>
						<div v-if="video.state === 'making'" :class="$style.note">{{ i18n.tsx._mech._sphLab.videoMaking({ done: video.done, all: video.all }) }}</div>
						<div v-if="video.state === 'ready' && video.blob != null" :class="$style.note">{{ i18n.tsx._mech._sphLab.sizeFormat({ size: bytes(video.blob.size, 1), format: videoExtension(videoMime).toUpperCase() }) }}</div>
						<div v-if="video.state === 'large' && video.blob != null" role="alert" :class="$style.error">{{ i18n.tsx._mech._sphLab.videoTooLarge({ size: bytes(video.blob.size, 1), max: bytes(VIDEO_MAX_BYTES) }) }}</div>
						<div v-if="video.state === 'error'" role="alert" :class="$style.error">{{ i18n.ts._mech._sphLab.videoFailed }}</div>
						<div v-if="video.state === 'hidden'" role="alert" :class="$style.error">{{ i18n.ts._mech._sphLab.videoHidden }}</div>
						<div :class="$style.note"><button class="_textButton" :aria-expanded="openNotes.video" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._sphLab.video })" @click="openNotes.video = !openNotes.video"><i :class="openNotes.video ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button></div>
						<div v-if="openNotes.video" :class="$style.note">{{ i18n.ts._mech._sphLab.videoNote }}</div>
					</template>
					<div v-else :class="$style.note">{{ i18n.ts._mech._sphLab.videoNone }}</div>
				</div>

				<!-- 保存と共有 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-device-floppy"></i> {{ i18n.ts._mech._caeEditor.file }}</div>
					<div :class="$style.row">
						<MkButton small :disabled="!planned.ok" @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._caeEditor.save }}</MkButton>
						<MkButton small :disabled="state === 'running'" @click="openFile"><i class="ti ti-upload"></i> {{ i18n.ts._mech._caeEditor.open }}</MkButton>
						<MkButton v-if="$i != null" small :disabled="state === 'running'" @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._caeEditor.openDrive }}</MkButton>
						<MkButton v-if="$i != null" small primary :disabled="sharing || !planned.ok" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._caeEditor.share }}</MkButton>
					</div>
					<input ref="fileEl" type="file" :accept="`${SPH_FILE_SUFFIX},application/json`" style="display: none;" @change="onFileChosen"/>
					<div :class="$style.note"><button class="_textButton" :aria-expanded="openNotes.file" :aria-label="i18n.tsx._mech._sphLab.detailsOf({ name: i18n.ts._mech._caeEditor.file })" @click="openNotes.file = !openNotes.file"><i :class="openNotes.file ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button></div>
					<div v-if="openNotes.file" :class="$style.note">{{ i18n.ts._mech._sphLab.fileNote }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onMounted, onUnmounted, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { BIRD_DEFAULTS, BIRD_PLATE_OPTIONS, planBird } from '@/utility/sph-bird.js';
import type { BirdInput } from '@/utility/sph-bird.js';
import { DEBRIS_DEFAULTS, DEBRIS_MODEL_OPTIONS, planDebris, sphereIgnores, sphereSolid } from '@/utility/sph-debris.js';
import type { DebrisInput } from '@/utility/sph-debris.js';
import { impactMaxMs, impactToFile, validateSphFile } from '@/utility/sph-impact.js';
import type { ImpactInfo, ImpactInput, ImpactSnapshot } from '@/utility/sph-impact.js';
import type { ImpactFrame } from '@/utility/sph-impact-common.js';
import { FAILED_COLOR, PHASE_COLORS, SPH_COLOR_BY, drawFrame, sceneSize } from '@/utility/sph-draw.js';
import type { SphColorBy } from '@/utility/sph-draw.js';
import { VIDEO_MAX_BYTES, pickVideoMime, recordFrames, videoExtension } from '@/utility/sph-video.js';
import { SPH_FILE_BYTES, SPH_FILE_SUFFIX, SPH_HANDOFF_KEY } from '@/utility/sph-file.js';
import { startImpact } from '@/utility/sph-client.js';
import type { SphEnd, SphJob } from '@/utility/sph-client.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { themeManager } from '@/theme.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import bytes from '@/filters/bytes.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** handoff なら、添付の帯が sessionStorage に置いた条件を読む（読むだけで、計算は押してから） */
	open?: string;
}>();

// 数の欄に出すキー（材料モデルの選択など、文字の値のキーは MkSelect で別に出す）
type NumberKeys<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];
type BirdKey = NumberKeys<BirdInput>;
const BIRD_FIELDS: { key: BirdKey; unit: string }[] = [
	{ key: 'D', unit: 'mm' }, { key: 'L', unit: 'mm' }, { key: 'v', unit: 'm/s' }, { key: 'rhoB', unit: 'kg/m³' }, { key: 'cB', unit: 'm/s' },
];
const PLATE_FIELDS: { key: BirdKey; unit: string }[] = [
	{ key: 't', unit: 'mm' }, { key: 'span', unit: 'mm' }, { key: 'E', unit: 'MPa' }, { key: 'nu', unit: '' }, { key: 'rhoP', unit: 'kg/m³' }, { key: 'sy', unit: 'MPa' },
];
type DebrisKey = NumberKeys<DebrisInput>;
const DEBRIS_FIELDS: { key: DebrisKey; unit: string }[] = [
	{ key: 'd', unit: 'mm' }, { key: 'v', unit: 'm/s' }, { key: 'tb', unit: 'mm' }, { key: 'S', unit: 'mm' }, { key: 'tw', unit: 'mm' },
];

function initial(): ImpactInput | null {
	if (props.open !== 'handoff') return null;
	try {
		const raw = window.sessionStorage.getItem(SPH_HANDOFF_KEY);
		window.sessionStorage.removeItem(SPH_HANDOFF_KEY);
		return raw != null && raw.length <= SPH_FILE_BYTES ? validateSphFile(JSON.parse(raw)) : null;
	} catch {
		// 読めなければ既定の条件
		return null;
	}
}

const first = initial();
const kase = ref<'bird' | 'debris'>(first?.case ?? 'bird');
const birdDraft = ref<BirdInput>(first?.case === 'bird' ? first.bird : { ...BIRD_DEFAULTS });
const debrisDraft = ref<DebrisInput>(first?.case === 'debris' ? first.debris : { ...DEBRIS_DEFAULTS });

/**
 * バンパーを置くか。厚さの欄とは別に持つ（欄に 0 と打った途中で欄が消えないように）。
 * 計算とファイルには、置かないときだけ厚さ 0 を渡す。ファイルを読んだときと既定に戻したときは、厚さから決め直す
 */
const withBumper = ref(Number(debrisDraft.value.tb) !== 0);

function setBumper(on: boolean): void {
	withBumper.value = on;
	if (on && !(Number(debrisDraft.value.tb) > 0)) debrisDraft.value.tb = DEBRIS_DEFAULTS.tb;
}

function loadDebris(d: DebrisInput): void {
	debrisDraft.value = d;
	withBumper.value = Number(d.tb) !== 0;
}

const debrisFields = computed(() => withBumper.value ? DEBRIS_FIELDS : DEBRIS_FIELDS.filter(f => f.key !== 'tb' && f.key !== 'S'));

/** 数の欄は数に直し、選ぶもの（文字）はそのまま渡す（知らない値は計算の側の確かめで止まる） */
function numbers<T extends Record<string, number | string>>(draft: T, defaults: T): T {
	const a = {} as Record<string, number | string>;
	for (const k of Object.keys(defaults)) a[k] = typeof defaults[k] === 'number' ? Number(draft[k]) : draft[k];
	return a as T;
}

/**
 * 欄ごとの長い説明（模型の限界・板・球とシールド・材料モデルと出典・動画・ファイル）を出すか。
 * 初めは隠し、選んだ組み合わせへの短い注意だけを出す。押した欄の説明だけが、そのボタンのすぐ下に開く
 */
const openNotes = reactive({ limits: false, plate: false, debris: false, model: false, video: false, file: false });
/** 球の材料が、選んだ強さ・破壊のどれを使わないか（注を出す） */
const debrisIgnores = computed(() => sphereIgnores(debrisDraft.value));
const PROJ_ITEMS = DEBRIS_MODEL_OPTIONS.proj.map(v => ({ value: v, label: i18n.ts._mech._sphLab.projKinds[v] }));
const EOS_ITEMS = DEBRIS_MODEL_OPTIONS.eos.map(v => ({ value: v, label: i18n.ts._mech._sphLab.eosKinds[v] }));
const STRENGTH_ITEMS = DEBRIS_MODEL_OPTIONS.strength.map(v => ({ value: v, label: i18n.ts._mech._sphLab.strengthKinds[v] }));
const FAILURE_ITEMS = DEBRIS_MODEL_OPTIONS.failure.map(v => ({ value: v, label: i18n.ts._mech._sphLab.failureKinds[v] }));
const PLATE_STRENGTH_ITEMS = BIRD_PLATE_OPTIONS.plateStrength.map(v => ({ value: v, label: i18n.ts._mech._sphLab.strengthKinds[v] }));
const PLATE_FAILURE_ITEMS = BIRD_PLATE_OPTIONS.plateFailure.map(v => ({ value: v, label: i18n.ts._mech._sphLab.plateFailureKinds[v] }));

const PHASE_KEYS = ['solid', 'melt', 'vapourOnset', 'vapour'] as const;

/** 何で塗るか（描くときだけの切り替え。計算と保存には入らない）。相はデブリだけ */
const colorBy = ref<SphColorBy>('speed');
const colorItems = computed(() => SPH_COLOR_BY.filter(c => c !== 'phase' || kase.value === 'debris').map(c => ({ value: c, label: i18n.ts._mech._sphLab.colorKinds[c] })));
watch(kase, k => {
	if (k === 'bird' && colorBy.value === 'phase') colorBy.value = 'speed';
});

const input = computed((): ImpactInput => kase.value === 'bird'
	? { case: 'bird', bird: numbers(birdDraft.value, BIRD_DEFAULTS) }
	: { case: 'debris', debris: { ...numbers(debrisDraft.value, DEBRIS_DEFAULTS), ...(withBumper.value ? {} : { tb: 0 }) } });

const planned = computed(() => {
	const i = input.value;
	// バンパーを置くのに厚さ 0 では、置かない計算と区別が付かないので断る
	if (i.case === 'debris' && withBumper.value && i.debris.tb === 0) return { kase: 'debris' as const, ok: false as const, code: 'bumperZero' as const };
	return i.case === 'bird' ? { kase: 'bird' as const, ...planBird(i.bird) } : { kase: 'debris' as const, ...planDebris(i.debris) };
});

const planLines = computed((): string[] | null => {
	const p = planned.value;
	if (!p.ok) return null;
	if (p.kase === 'bird') {
		const b = p.plan;
		return [
			i18n.tsx._mech._sphLab.planLine({ n: b.nBird + b.nPlate + b.nClamp, steps: b.steps, dx: fmt(b.dx, 3) }),
			i18n.tsx._mech._sphLab.birdMass({ m: fmt(b.mass, 3) }),
			i18n.tsx._mech._sphLab.planPressures({ pH: fmt(b.pH / 1e6, 3), us: fmt(b.us, 4), pS: fmt(b.pS / 1e6, 3) }),
		];
	}
	const d = p.plan;
	return [
		i18n.tsx._mech._sphLab.planLine({ n: d.nProj + d.nBumper + d.nWall + d.nClamp, steps: d.steps, dx: fmt(d.dx, 3) }),
		i18n.tsx._mech._sphLab.debrisMass({ m: fmt(d.mass * 1000, 3), e: fmt(d.energy / 1000, 3) }),
		i18n.tsx._mech._sphLab.debrisImpact({ p: fmt(d.pImpact / 1e9, 3) }),
	];
});

const problemText = computed((): string => {
	const p = planned.value;
	if (p.ok) return '';
	return p.kase === 'bird' ? i18n.ts._mech._sphLab.problems[p.code] : i18n.ts._mech._sphLab.debrisProblems[p.code];
});

function setCase(c: 'bird' | 'debris'): void {
	if (state.value === 'running' || kase.value === c) return;
	kase.value = c;
	clearResult();
}

function resetDefaults(): void {
	if (kase.value === 'bird') birdDraft.value = { ...BIRD_DEFAULTS };
	else loadDebris({ ...DEBRIS_DEFAULTS });
}

//#region 計算

type State = 'idle' | 'running' | SphEnd;
const state = ref<State>('idle');
const info = shallowRef<ImpactInfo | null>(null);
/** 最後に流したデブリの状態方程式と球の材料（相の割合のどこまでを出すかに使う） */
const ranDebris = ref<Pick<DebrisInput, 'eos' | 'proj'> | null>(null);
/** 球の相: 数えない（ポリカーボネート・アルミナ）・融けたまで（Mie–Grüneisen だけ）・気化まで */
const ranPhase = computed<'none' | 'melt' | 'all'>(() => {
	const r = ranDebris.value;
	if (r == null) return 'all';
	const mt = sphereSolid(r.proj);
	if (mt.phaseE == null) return 'none';
	return r.eos === 'mie' || mt.tillotson == null ? 'melt' : 'all';
});
const snapshot = shallowRef<ImpactSnapshot | null>(null);
/** 動画のためのコマ（画面の外の計算が送ってくる。reactive にしない） */
let frames: ImpactFrame[] = [];
const frameCount = ref(0);
let job: SphJob | null = null;

function clearResult(): void {
	info.value = null;
	snapshot.value = null;
	frames = [];
	frameCount.value = 0;
	state.value = 'idle';
	resetVideo();
}

function start(): void {
	if (!planned.value.ok || state.value === 'running') return;
	stop();
	clearResult();
	state.value = 'running';
	const ran = input.value;
	ranDebris.value = ran.case === 'debris' ? { eos: ran.debris.eos, proj: ran.debris.proj } : null;
	const j = startImpact(ran, impactMaxMs(ran), {
		onInfo: (i, s) => {
			info.value = i;
			snapshot.value = s;
		},
		onFrame: s => {
			snapshot.value = s;
		},
		onRec: f => {
			frames.push(...f);
			frameCount.value = frames.length;
		},
	});
	job = j;
	j.promise.then(end => {
		if (job !== j) return;
		job = null;
		state.value = end;
	});
}

function stop(): void {
	job?.cancel();
}

const stateText = computed((): string | null => {
	switch (state.value) {
		case 'idle':
		case 'running':
			return null;
		case 'end': return i18n.ts._mech._sph.ended;
		case 'diverged': return i18n.ts._mech._sph.diverged;
		case 'timeout': return i18n.ts._mech._sphLab.timeout;
		case 'replaced': return i18n.ts._mech._sph.replaced;
		case 'cancelled': return i18n.ts._mech._sph.cancelled;
		case 'unsupported': return i18n.ts._mech._sph.unsupported;
		case 'invalid':
		case 'failed':
			return i18n.ts._mech._sph.failed;
	}
	return null;
});

const birdResult = computed(() => {
	const s = snapshot.value;
	const i = info.value;
	if (s == null || i == null || s.case !== 'bird' || i.case !== 'bird') return null;
	const h = s.history;
	if (h.t.length === 0) return null;
	// 鳥の長さの 1/4〜1/2 が潰れたころの平均（よどみの圧力と比べる）
	const tv = i.plan.tEnd / 1.25;
	let sum = 0; let sumF = 0; let n = 0;
	for (let k = 0; k < h.t.length; k++) {
		if (h.t[k] > 0.25 * tv && h.t[k] < 0.5 * tv) { sum += h.pc[k]; sumF += h.pAvg[k]; n++; }
	}
	const done = h.t[h.t.length - 1] >= 0.5 * tv;
	return {
		peak: h.peakPc, peakT: h.peakT, defl: h.maxDefl, yielded: s.yielded, failed: s.failed,
		steady: done && n > 0 ? sum / n : null,
		force: done && n > 0 ? sumF / n : null,
		pH: i.plan.pH, pS: i.plan.pS,
	};
});

const debrisResult = computed(() => {
	const s = snapshot.value;
	const i = info.value;
	if (s == null || i == null || s.case !== 'debris' || i.case !== 'debris') return null;
	return { defl: s.history.maxDefl, yielded: s.wallYield, failed: s.wallFailed, through: s.through, left: s.left, bumper: i.plan.nBumper > 0, melt: s.melt, vapourOnset: s.vapourOnset, vapour: s.vapour };
});

const plot = computed(() => {
	const s = snapshot.value;
	const i = info.value;
	if (s == null || i == null) return null;
	if (s.case === 'bird' && i.case === 'bird') {
		const tv = i.plan.tEnd / 1.25;
		const pS = i.plan.pS;
		const h = s.history;
		const pc: [number, number][] = h.t.map((t, k) => [t / tv, h.pc[k] / pS]);
		const pa: [number, number][] = h.t.map((t, k) => [t / tv, h.pAvg[k] / pS]);
		const ratio = i.plan.pH / pS;
		const axes = axesOf([pc, pa, [[0, 0], [0, ratio]]], { xRange: [0, 1.25] });
		return { axes, series: [{ points: pa, muted: true }, { points: pc }], hlines: [1, ratio], xLabel: 't·v/L', yLabel: 'p / Ps', label: i18n.ts._mech._sphLab.plot };
	}
	if (s.case === 'debris' && i.case === 'debris') {
		const h = s.history;
		const d: [number, number][] = h.t.map((t, k) => [t * 1e6, h.defl[k] * 1000]);
		const axes = axesOf([d], { xRange: [0, i.plan.tEnd * 1e6], zero: true });
		return { axes, series: [{ points: d }], hlines: [], xLabel: 't [µs]', yLabel: 'w [mm]', label: i18n.ts._mech._sphLab.plotDebris };
	}
	return null;
});

// ほかのページに移ったら止める（ページは残るので、onUnmounted だけでは計算が続く）。タブを隠しただけなら、時間のかかる計算なので続ける
onDeactivated(() => {
	stop();
	cancelVideo();
});

onUnmounted(() => {
	// ページを離れたら止める
	stop();
	cancelVideo();
});

//#endregion

//#region 描く

const boxEl = useTemplateRef('boxEl');
const canvasEl = useTemplateRef('canvasEl');
let raf: number | null = null;
let resizeObserver: ResizeObserver | null = null;

function draw(): void {
	raf = null;
	const canvas = canvasEl.value;
	const box = boxEl.value;
	const i = info.value;
	if (canvas == null || box == null) return;
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	// まだ計算していなければ描かない
	if (i == null) {
		canvas.style.width = '100%';
		canvas.style.height = '0px';
		return;
	}
	const size = sceneSize(i.view, box.clientWidth, 420);
	const dpr = Math.min(3, window.devicePixelRatio || 1);
	if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
		canvas.width = Math.round(size.w * dpr);
		canvas.height = Math.round(size.h * dpr);
	}
	canvas.style.width = `${size.w}px`;
	canvas.style.height = `${size.h}px`;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	const s = snapshot.value;
	if (s == null) {
		ctx.clearRect(0, 0, size.w, size.h);
		return;
	}
	const muted = getComputedStyle(canvas).getPropertyValue('--MI_THEME-divider').trim() || '#888';
	const fg = getComputedStyle(canvas).getPropertyValue('--MI_THEME-fg').trim() || '#888';
	drawFrame(ctx, i.view, i.dx, s, size, { background: null, clampColor: muted, colorBy: colorBy.value, overlay: { fg, title: i18n.ts._mech._sphLab.colorKinds[colorBy.value] } });
}

function schedule(): void {
	if (raf == null) raf = window.requestAnimationFrame(draw);
}

watch([info, snapshot, colorBy], schedule);
// 固定した粒子と文字の色はテーマの色
themeManager.on('themeChanged', schedule);

onMounted(() => {
	schedule();
	if (typeof ResizeObserver !== 'undefined' && boxEl.value != null) {
		resizeObserver = new ResizeObserver(schedule);
		resizeObserver.observe(boxEl.value);
	}
});

onUnmounted(() => {
	themeManager.off('themeChanged', schedule);
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	resizeObserver?.disconnect();
	resizeObserver = null;
});

//#endregion

//#region 動画

const videoMime = pickVideoMime();
const video = reactive<{ state: 'idle' | 'making' | 'ready' | 'large' | 'error' | 'hidden'; done: number; all: number; blob: Blob | null }>({ state: 'idle', done: 0, all: 0, blob: null });
let videoCancelled = false;

const canMakeVideo = computed(() => state.value !== 'running' && state.value !== 'idle' && info.value != null && frameCount.value >= 2);

function resetVideo(): void {
	cancelVideo();
	video.state = 'idle';
	video.blob = null;
	video.done = 0;
	video.all = 0;
}

function cancelVideo(): void {
	videoCancelled = true;
}

function caseName(): string {
	return info.value?.case === 'debris' ? 'debris' : 'birdstrike';
}

async function makeVideo(): Promise<void> {
	const i = info.value;
	if (videoMime == null || i == null || !canMakeVideo.value || video.state === 'making') return;
	videoCancelled = false;
	video.state = 'making';
	video.blob = null;
	// 色ごとの凡例（画面では HTML の凡例で出しているもの）
	const legend = colorBy.value === 'phase'
		? PHASE_COLORS.map((color, k) => ({ color, label: i18n.ts._mech._sphLab.phases[PHASE_KEYS[k]] }))
		: colorBy.value === 'stress' ? [{ color: FAILED_COLOR, label: i18n.ts._mech._sphLab.failedColor }] : undefined;
	try {
		const blob = await recordFrames(frames, {
			mime: videoMime,
			view: i.view,
			dx: i.dx,
			// 題（バードストライク・デブリの超高速衝突）は出さず、時刻だけ（mech.2、2026-12-16 のユーザーの要望）
			label: t => `t = ${fmt(t * 1e6, 4)} µs`,
			colorBy: colorBy.value,
			colorTitle: i18n.ts._mech._sphLab.colorKinds[colorBy.value],
			legend,
			onProgress: (done, all) => {
				video.done = done;
				video.all = all;
			},
			cancelled: () => videoCancelled,
		});
		if (videoCancelled) {
			video.state = 'idle';
			return;
		}
		if (blob === 'hidden') {
			video.state = 'hidden';
			return;
		}
		if (blob == null) {
			video.state = 'error';
			return;
		}
		video.blob = blob;
		// 大きすぎるものは上げない
		video.state = blob.size > VIDEO_MAX_BYTES ? 'large' : 'ready';
	} catch (err) {
		console.warn('[mech-sph video]', err);
		video.state = 'error';
	}
}

function download(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = name;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveVideo(): void {
	if (video.blob == null || videoMime == null || video.state !== 'ready') return;
	download(video.blob, `${caseName()}.${videoExtension(videoMime)}`);
}

async function shareVideo(): Promise<void> {
	if (video.blob == null || videoMime == null || video.state !== 'ready' || video.blob.size > VIDEO_MAX_BYTES) return;
	sharing.value = true;
	try {
		const file = await uploadFile(video.blob, { name: `${caseName()}.${videoExtension(videoMime)}` }).filePromise;
		os.post({ initialText: `${i18n.ts._mech._sphLab.videoShareText}\n#MechSPH`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

//#region 保存と共有

function fileName(): string {
	return `${input.value.case === 'debris' ? 'debris' : 'birdstrike'}${SPH_FILE_SUFFIX}`;
}

function saveFile(): void {
	if (!planned.value.ok) return;
	download(new Blob([JSON.stringify(impactToFile(input.value), null, '\t')], { type: 'application/json' }), fileName());
}

const fileEl = useTemplateRef('fileEl');

function openFile(): void {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event): Promise<void> {
	const el = ev.target as HTMLInputElement;
	const file = el.files?.[0];
	el.value = '';
	if (file == null) return;
	if (file.size > SPH_FILE_BYTES) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	loadText(await file.text());
}

async function loadDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	if (f.size > SPH_FILE_BYTES) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	try {
		const buf = await fetchWithLimit(f.url, SPH_FILE_BYTES);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
	}
}

function loadText(text: string): void {
	let next: ImpactInput | null = null;
	try {
		next = validateSphFile(JSON.parse(text));
	} catch {
		next = null;
	}
	if (next == null) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	// 読むだけで、計算は押してから
	if (next.case === 'bird') birdDraft.value = next.bird;
	else loadDebris(next.debris);
	if (kase.value !== next.case) {
		kase.value = next.case;
		clearResult();
	}
}

const sharing = ref(false);

async function share(): Promise<void> {
	if (!planned.value.ok) return;
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(impactToFile(input.value))], { type: 'application/json' });
		const file = await uploadFile(blob, { name: fileName() }).filePromise;
		const text = input.value.case === 'bird' ? i18n.ts._mech._sphLab.shareText : i18n.ts._mech._sphLab.shareTextDebris;
		os.post({ initialText: `${text}\n#MechSPH`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

definePage(() => ({
	title: i18n.ts._mech._sphLab.title,
	icon: 'ti ti-feather',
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

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.num {
	width: 9em;
}

.box {
	display: flex;
	justify-content: center;
	width: 100%;
}

.canvas {
	display: block;
	max-width: 100%;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	font-size: 80%;
	opacity: 0.85;
}

.dot {
	display: inline-block;
	width: 8px;
	height: 8px;
	border-radius: 2px;
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 90%;
}

.note {
	font-size: 85%;
	opacity: 0.8;
}

// 文の中の改行（段落の区切り）をそのまま出す
.lines {
	white-space: pre-line;
}

.error,
.ng {
	color: var(--MI_THEME-error);
	font-size: 85%;
}
</style>

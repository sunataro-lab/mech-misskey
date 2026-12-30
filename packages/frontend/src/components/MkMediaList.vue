<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<template v-for="media in medias.nonPreviewable" :key="media.id">
		<!-- Mech-Misskey: STL と G コードは 3D で見られる帯、CAE のモデル（*.mechcae.json）は解ける帯、3 次元 CAE の条件（*.mechcae3.json）は解析のページで開く帯、粒子法の条件（*.mechsph.json）は工房で開く帯、ノートブック・力学の砂場・CSV・GLB・3MF・DXF・Gerber・CIF は中を見られる帯にする -->
		<XModel v-if="isStlFile(media)" :media="media"/>
		<XGcode v-else-if="isGcodeFile(media)" :media="media"/>
		<XCae v-else-if="isCaeFile(media)" :media="media"/>
		<XCae3 v-else-if="isCae3File(media)" :media="media" :files="mediaList"/>
		<XSph v-else-if="isSphFile(media)" :media="media"/>
		<XNotebook v-else-if="isNotebookFile(media)" :media="media"/>
		<XDynamics v-else-if="isDynFile(media)" :media="media"/>
		<XCsv v-else-if="isCsvFile(media)" :media="media"/>
		<X3dfile v-else-if="isGlbFile(media) || is3mfFile(media)" :media="media"/>
		<XDrawing v-else-if="isDxfFile(media) || isGerberFile(media)" :media="media"/>
		<XCif v-else-if="isCifFile(media)" :media="media"/>
		<XBanner v-else :media="media"/>
	</template>
	<!-- Mech-Misskey: 本文の図と同じ中身の画像は、二重に出さず帯にたたむ -->
	<XFigureBand v-if="medias.figures.length > 0" :files="medias.figures" :user="user" :raw="raw"/>
	<div v-if="count > 0" :class="$style.container">
		<div
			ref="gallery"
			:class="[
				$style.medias,
				...(prefer.s.showMediaListByGridInWideArea ? [$style.gridInWideArea] : []),
				count === 1 ? [$style.n1, {
					[$style.n116_9]: prefer.s.mediaListWithOneImageAppearance === '16_9',
					[$style.n11_1]: prefer.s.mediaListWithOneImageAppearance === '1_1',
					[$style.n12_3]: prefer.s.mediaListWithOneImageAppearance === '2_3',
				}] : count === 2 ? $style.n2 : count === 3 ? $style.n3 : count === 4 ? $style.n4 : $style.nMany,
			]"
		>
			<template v-for="media in medias.previewable">
				<XAudio
					v-if="media.type.startsWith('audio')"
					:key="`audio:${media.id}`"
					:class="$style.media"
					:audio="media"
					@mediaClick="onMediaClick(media)"
				/>
				<XVideo
					v-if="media.type.startsWith('video')"
					:key="`video:${media.id}`"
					:ref="(comp) => { mediaComponents.set(media.id, comp as InstanceType<typeof XVideo> | null); }"
					:class="$style.media"
					:video="media"
					@mediaClick="onMediaClick(media)"
				/>
				<XImage
					v-else-if="media.type.startsWith('image')"
					:key="`image:${media.id}`"
					:ref="(comp) => { mediaComponents.set(media.id, comp as InstanceType<typeof XImage> | null); }"
					:marker="`${markerId}:${media.id}`"
					:disableImageLink="true"
					:class="$style.media"
					:image="media"
					:raw="raw"
					@mediaClick="onMediaClick(media)"
				/>
			</template>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, h, markRaw, onMounted, onUnmounted, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { Content } from '@/components/MkLightbox.item.vue';
import type { MediaComponentExposes } from '@/types/media-component.js';
import XBanner from '@/components/MkMediaBanner.vue';
import XAudio from '@/components/MkMediaAudio.vue';
import XImage from '@/components/MkMediaImage.vue';
import XVideo from '@/components/MkMediaVideo.vue';
import XModel from '@/components/MkMediaModel.vue';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { isPreviewable, getType } from '@/utility/lightbox.js';
import { genId } from '@/utility/id.js';
import { isStlFile } from '@/utility/stl.js';
import { isCaeFile } from '@/utility/cae-file.js';
import { isCae3File } from '@/utility/cae3/file.js';
import { isSphFile } from '@/utility/sph-file.js';
import { isGcodeFile } from '@/utility/gcode-file.js';
import { is3mfFile, isCifFile, isCsvFile, isDxfFile, isDynFile, isGerberFile, isGlbFile, isNotebookFile } from '@/utility/preview-kind.js';
import { foldedFigureIds } from '@/utility/mech-figure-alt.js';

// Mech-Misskey: 帯の部品を読めなかったときも、ふつうの添付と同じ帯でダウンロードできるようにする
const XFailed = (p: { media: Misskey.entities.DriveFile }) => h(XBanner, { media: p.media });
const XFailedFigures = (p: { files: Misskey.entities.DriveFile[] }) => p.files.map(media => h(XBanner, { key: media.id, media }));

// 粒子法の条件の帯は、計算の部品を引くので添付があるときだけ読み込む
const XSph = defineAsyncComponent({ loader: () => import('@/components/MkMediaSph.vue'), errorComponent: XFailed });
const XCae = defineAsyncComponent({ loader: () => import('@/components/MkMediaCae.vue'), errorComponent: XFailed });
const XCae3 = defineAsyncComponent({ loader: () => import('@/components/MkMediaCae3.vue'), errorComponent: XFailed });
// G コードの帯（three.js は「3D で見る」を押したときに読む）
const XGcode = defineAsyncComponent({ loader: () => import('@/components/MkMediaGcode.vue'), errorComponent: XFailed });
const XNotebook = defineAsyncComponent({ loader: () => import('@/components/MkMediaNotebook.vue'), errorComponent: XFailed });
const XCsv = defineAsyncComponent({ loader: () => import('@/components/MkMediaCsv.vue'), errorComponent: XFailed });
const X3dfile = defineAsyncComponent({ loader: () => import('@/components/MkMedia3dfile.vue'), errorComponent: XFailed });
const XDrawing = defineAsyncComponent({ loader: () => import('@/components/MkMediaDrawing.vue'), errorComponent: XFailed });
const XCif = defineAsyncComponent({ loader: () => import('@/components/MkMediaCif.vue'), errorComponent: XFailed });
const XDynamics = defineAsyncComponent({ loader: () => import('@/components/MkMediaDynamics.vue'), errorComponent: XFailed });
const XFigureBand = defineAsyncComponent({ loader: () => import('@/components/MkMechFigureBand.vue'), errorComponent: XFailedFigures });

const props = defineProps<{
	mediaList: Misskey.entities.DriveFile[];
	user?: Misskey.entities.User | null; // DriveFileのuserはnullになることがある。その場合に使用する所有者情報
	raw?: boolean;
	note?: Pick<Misskey.entities.Note, 'text' | 'cw'>; // Mech-Misskey: 添付の付いたノート。渡すと、本文の図から作った画像を帯にたたむ
}>();

const gallery = useTemplateRef('gallery');
const medias = computed(() => {
	const previewable: Misskey.entities.DriveFile[] = [];
	const nonPreviewable: Misskey.entities.DriveFile[] = [];
	const figures: Misskey.entities.DriveFile[] = [];
	const folded = foldedFigureIds(props.mediaList, props.note);
	for (const file of props.mediaList) {
		if (folded.has(file.id)) {
			figures.push(file);
		} else if (isPreviewable(file.type)) {
			previewable.push(file);
		} else {
			nonPreviewable.push(file);
		}
	}

	return {
		previewable,
		nonPreviewable,
		figures,
	};
});
const mediaComponents = new Map<string, MediaComponentExposes | null>();
const count = computed(() => medias.value.previewable.length);
const markerId = genId();

async function calcAspectRatio() {
	if (!gallery.value) return;

	const img = props.mediaList[0];

	if (props.mediaList.length !== 1 || !(img.properties.width && img.properties.height)) {
		gallery.value.style.aspectRatio = '';
		return;
	}

	const ratioMax = (ratio: number) => {
		if (img.properties.width == null || img.properties.height == null) return '';
		return `${Math.max(ratio, img.properties.width / img.properties.height).toString()} / 1`;
	};

	switch (prefer.s.mediaListWithOneImageAppearance) {
		case '16_9':
			gallery.value.style.aspectRatio = ratioMax(16 / 9);
			break;
		case '1_1':
			gallery.value.style.aspectRatio = ratioMax(1 / 1);
			break;
		case '2_3':
			gallery.value.style.aspectRatio = ratioMax(2 / 3);
			break;
		default:
			gallery.value.style.aspectRatio = '';
			break;
	}
}

onMounted(() => {
	calcAspectRatio();

	if (gallery.value == null) return; // TSを黙らすため
});

onUnmounted(() => {
	mediaComponents.clear();
});

function onMediaClick(file: Misskey.entities.DriveFile) {
	if (prefer.s.imageNewTab) {
		window.open(file.url, '_blank');
		return;
	}
	openGallery(file.id);
}

async function openGallery(id?: string) {
	if (id == null) {
		const firstImage = medias.value.previewable[0];
		if (firstImage == null) return;
		id = firstImage.id;
	}

	const getElementByMarker = (marker: string) => {
		if (gallery.value == null) return null;
		const found = gallery.value.querySelector(`[data-marker="${marker}"]`) as HTMLElement | null;
		if (found == null) return null;
		return markRaw(found);
	};

	const contents = medias.value.previewable.map<Content>(media => ({
		id: media.id,
		type: getType(media.type),
		url: media.url,
		thumbnailUrl: media.thumbnailUrl,
		width: media.properties.width,
		height: media.properties.height,
		filename: media.name,
		file: media,
		sourceElement: getElementByMarker(`${markerId}:${media.id}`),
	}));

	const initiallyRevealedContentIds = contents
		.filter(content => mediaComponents.get(content.id)?.isRevealed() === true)
		.map(content => content.id);

	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkLightbox.vue').then(x => x.default), {
		defaultIndex: contents.findIndex(conten => conten.id === id),
		contents: contents,
		initiallyRevealedContentIds,
		user: props.user,
	}, {
		closed: () => dispose(),
	});
}

defineExpose({
	openGallery,
});
</script>

<style lang="scss" module>
.root {
	container-type: inline-size;
}

.container {
	position: relative;
	width: 100%;
}

.medias {
	display: grid;
	grid-gap: 8px;

	height: 100%;
	width: 100%;

	&.n1 {
		grid-template-rows: 1fr;

		// default but fallback (expand)
		min-height: 64px;
		max-height: clamp(
			64px,
			50cqh,
			min(360px, 50vh)
		);

		&.n116_9 {
			min-height: initial;
			max-height: initial;
			aspect-ratio: 16 / 9; // fallback
		}

		&.n11_1{
			min-height: initial;
			max-height: initial;
			aspect-ratio: 1 / 1; // fallback
		}

		&.n12_3 {
			min-height: initial;
			max-height: initial;
			aspect-ratio: 2 / 3; // fallback
		}
	}

	&.n2 {
		aspect-ratio: 16/9;
		grid-template-columns: 1fr 1fr;
		grid-template-rows: 1fr;
	}

	&.n3 {
		aspect-ratio: 16/9;
		grid-template-columns: 1fr 0.5fr;
		grid-template-rows: 1fr 1fr;

		> .media:nth-child(1) {
			grid-row: 1 / 3;
		}

		> .media:nth-child(3) {
			grid-column: 2 / 3;
			grid-row: 2 / 3;
		}
	}

	&.n4 {
		aspect-ratio: 16/9;
		grid-template-columns: 1fr 1fr;
		grid-template-rows: 1fr 1fr;
	}

	&.nMany {
		grid-template-columns: 1fr 1fr;

		> .media {
			aspect-ratio: 16/9;
		}
	}
}

.media {
	overflow: hidden; // clipにするとバグる
	border-radius: 8px;
	cursor: zoom-in;
}

@container (min-width: 500px) {
	.medias.gridInWideArea {
		display: grid;
		aspect-ratio: auto;
		grid-template-columns: repeat(4, 1fr);
		grid-template-rows: auto;
		grid-gap: 8px;

		> .media {
			aspect-ratio: 1 / 1;
		}
	}
}
</style>

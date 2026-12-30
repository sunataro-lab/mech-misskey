/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechHitokotoService } from '@/core/MechHitokotoService.js';
import { hitokotoVisibilities, packHitokoto } from '@/misc/mech-hitokoto.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	secure: true,

	limit: {
		duration: ms('1min'),
		max: 10,
	},

	errors: {
		disabled: {
			message: 'This feature is disabled.',
			code: 'HITOKOTO_DISABLED',
			id: '1f53b133-f189-4b5f-8063-238342dfae90',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			// 端末の時計とのずれを直すため
			serverTime: {
				type: 'string',
				optional: false, nullable: false,
				format: 'date-time',
			},
			// 自分 → フォロー中の新しい順 → ほかの人の新しい順
			items: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						user: {
							type: 'object',
							optional: false, nullable: false,
							ref: 'UserLite',
						},
						isFollowing: {
							type: 'boolean',
							optional: false, nullable: false,
						},
						text: {
							type: 'string',
							optional: false, nullable: false,
						},
						visibility: {
							type: 'string',
							optional: false, nullable: false,
							enum: hitokotoVisibilities,
						},
						writtenAt: {
							type: 'string',
							optional: false, nullable: false,
							format: 'date-time',
						},
						expiresAt: {
							type: 'string',
							optional: false, nullable: false,
							format: 'date-time',
						},
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechHitokotoService: MechHitokotoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mechHitokotoService.isEnabled) throw new ApiError(meta.errors.disabled);

			const items = await this.mechHitokotoService.getList(me);
			return {
				serverTime: new Date().toISOString(),
				items: items.map(({ user, isFollowing, ...hitokoto }) => ({ user, isFollowing, ...packHitokoto(hitokoto) })),
			};
		});
	}
}

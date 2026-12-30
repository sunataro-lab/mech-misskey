/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { hitokotoErrors, MechHitokotoService } from '@/core/MechHitokotoService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { hitokotoVisibilities, packHitokoto } from '@/misc/mech-hitokoto.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	prohibitMoved: true,

	secure: true,

	limit: {
		duration: ms('1hour'),
		max: 20,
	},

	errors: {
		disabled: {
			message: 'This feature is disabled.',
			code: 'HITOKOTO_DISABLED',
			id: '45154647-2621-42a5-8178-e25219974534',
		},
		empty: {
			message: 'The text is empty.',
			code: 'HITOKOTO_IS_EMPTY',
			id: '578a709e-6a11-410f-9ed6-29aca1d45642',
		},
		tooLong: {
			message: 'The text is too long.',
			code: 'HITOKOTO_IS_TOO_LONG',
			id: '678a65d5-0f49-46cc-9936-09fb7f73133c',
		},
		prohibitedWords: {
			message: 'Cannot write because it contains prohibited words.',
			code: 'CONTAINS_PROHIBITED_WORDS',
			id: '78f562a3-d842-48f8-94be-a0c5e8124cf8',
		},
		full: {
			message: 'Too many users have written. Try again later.',
			code: 'HITOKOTO_IS_FULL',
			id: '5e2d037a-da81-4e5b-8b2b-9984fff03ec4',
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
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		// 長さは、整えたあとで数え直す
		text: { type: 'string', maxLength: 256 },
		visibility: { type: 'string', enum: hitokotoVisibilities, default: 'followers' },
	},
	required: ['text'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechHitokotoService: MechHitokotoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mechHitokotoService.isEnabled) throw new ApiError(meta.errors.disabled);

			const hitokoto = await this.mechHitokotoService.write(me, ps).catch(err => {
				if (err instanceof IdentifiableError) {
					if (err.id === hitokotoErrors.empty) throw new ApiError(meta.errors.empty);
					if (err.id === hitokotoErrors.tooLong) throw new ApiError(meta.errors.tooLong);
					if (err.id === hitokotoErrors.prohibitedWords) throw new ApiError(meta.errors.prohibitedWords);
					if (err.id === hitokotoErrors.full) throw new ApiError(meta.errors.full);
				}
				throw err;
			});

			return { serverTime: new Date().toISOString(), ...packHitokoto(hitokoto) };
		});
	}
}

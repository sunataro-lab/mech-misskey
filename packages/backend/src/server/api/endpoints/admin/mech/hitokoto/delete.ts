/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { UsersRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechHitokotoService } from '@/core/MechHitokotoService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireModerator: true,

	secure: true,

	errors: {
		disabled: {
			message: 'This feature is disabled.',
			code: 'HITOKOTO_DISABLED',
			id: 'bebdf589-4100-49f8-8ace-32280a313579',
		},
		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: 'b88d2d75-e942-42a3-a642-2629953cd90e',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
	},
	required: ['userId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private mechHitokotoService: MechHitokotoService,
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mechHitokotoService.isEnabled) throw new ApiError(meta.errors.disabled);

			const user = await this.usersRepository.findOneBy({ id: ps.userId });
			if (user == null) throw new ApiError(meta.errors.noSuchUser);

			if (!await this.mechHitokotoService.remove(user.id)) return;

			// 消した文は残さない
			this.moderationLogService.log(me, 'deleteHitokoto', {
				userId: user.id,
				userUsername: user.username,
				userHost: user.host,
			});
		});
	}
}

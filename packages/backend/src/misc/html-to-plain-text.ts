/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import sanitizeHtml from 'sanitize-html';

const textSeparators = ['br', 'p', 'div', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'hr', 'td', 'th', 'section'];

/** Converts HTML descriptions into text while preserving word boundaries (and line breaks, if requested). */
export function htmlToPlainText(html: string, keepLineBreaks = false): string {
	const separator = keepLineBreaks ? '\n' : ' ';
	const text = sanitizeHtml(keepLineBreaks ? html.replace(/\s+/gu, ' ') : html, {
		allowedTags: textSeparators,
		allowedAttributes: {},
		nonTextTags: ['script', 'style', 'template', 'textarea', 'option', 'xmp'],
	}).replace(/<[^>]+>/gu, separator);

	// sanitize-html escapes these characters after decoding the input entities.
	const decoded = text.replace(/&lt;br\s*\/?&gt;/giu, separator)
		.replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
	if (!keepLineBreaks) return decoded.replace(/\s+/gu, ' ').trim();
	return decoded.replace(/[^\S\n]+/gu, ' ').replace(/ ?\n ?/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim();
}

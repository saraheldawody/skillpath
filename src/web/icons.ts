import { html, type SafeHtml } from "./html.js";

// Icons for the page's small buttons (D41), drawn in the text colour so they
// follow Pico's colours and dark mode. The words of each button are its name
// for screen readers and its tooltip.

/*! Icons from Lucide v1.89.0 (https://lucide.dev): skip-forward, x, timer,
 * list and trash-2.
 *
 * ISC License
 *
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * x and trash-2 are derived from the Feather project:
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2013-present Cole Bemis
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

const shapes = {
	skip: html`<path d="M21 4v16"/><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"/>`,
	close: html`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`,
	timer: html`<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>`,
	list: html`<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>`,
	trash: html`<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>`,
} as const satisfies Record<string, SafeHtml>;

export type IconName = keyof typeof shapes;

/** The names of the icons, for the buttons index.html marks with data-icon. */
export const iconNames = Object.keys(shapes) as IconName[];

/** The icon a data-icon attribute names, or undefined for a name we have no icon for. */
export function iconNamed(name: string | undefined): IconName | undefined {
	return iconNames.find((known) => known === name);
}

/** An icon, hidden from screen readers: the button around it carries the words. */
export function icon(name: IconName): SafeHtml {
	return html`<svg class="icon" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes[name]}</svg>`;
}

/**
 * The popups' Close button, in their header: a form, so closing needs no
 * script (D37, D41). Its tooltip shows at its left, inside the popup, which
 * would cut off a tooltip above it.
 */
export const closeForm = html`<form method="dialog"><button type="submit" class="icon" aria-label="Close" data-tooltip="Close" data-placement="left">${icon("close")}</button></form>`;

/**
 * A button that shows only an icon (D41). `tip` is its tooltip, shown on
 * hover and on keyboard focus by Pico's data-tooltip; `label` is its name
 * for screen readers, which can say more, such as the skill it is for.
 * `attrs` are the button's other attributes, such as data-action.
 */
export function iconButton(
	name: IconName,
	tip: string,
	attrs: SafeHtml,
	label: string = tip,
): SafeHtml {
	return html`<button type="button" class="icon" aria-label="${label}" data-tooltip="${tip}" ${attrs}>${icon(name)}</button>`;
}

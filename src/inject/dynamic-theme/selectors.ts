import {createCSSMatcher, trimCSS} from '../../utils/css-text/css-text';

import {isMediaRule, isStyleRule} from './css-rules';
import type {StyleSource} from './style-scope';

const emptyPseudoClasses = [':before', ':after', ':empty'];

export type FilterSelectorsCollection = {
    invert: Set<string>;
    dim: Set<string>;
    none: Set<string>;
};

export type MediaFilterSelectors = Map<string, FilterSelectorsCollection>;

let sourceFilterSelectors = new WeakMap<StyleSource, MediaFilterSelectors>();

const getSelectorSeparators = createCSSMatcher(/[,()[\]{}]/g);

const closingBrackets: Record<string, string> = {'(': ')', '[': ']', '{': '}'};

export function splitSelector(selector: string): string[] {
    const parts: string[] = [];
    const closing: string[] = [];
    let start = 0;
    getSelectorSeparators(selector).forEach(({text, offset}) => {
        if (closingBrackets[text]) {
            closing.push(closingBrackets[text]);
        } else if (text === closing[closing.length - 1]) {
            closing.pop();
        } else if (text === ',' && closing.length === 0) {
            parts.push(selector.substring(start, offset));
            start = offset + 1;
        }
    });
    if (closing.length > 0) {
        return [];
    }
    parts.push(selector.substring(start));
    return parts;
}

function addToFilterSelectors(mediaFilterSelectors: MediaFilterSelectors, selector: string, type: keyof FilterSelectorsCollection, media: string) {
    let filterSelectors = mediaFilterSelectors.get(media);
    if (!filterSelectors) {
        filterSelectors = {
            invert: new Set(),
            dim: new Set(),
            none: new Set(),
        };
        mediaFilterSelectors.set(media, filterSelectors);
    }
    const selectors = filterSelectors[type];
    let changed = false;
    splitSelector(selector).forEach((part) => {
        const s = trimCSS(part);
        if (!s || selectors.has(s)) {
            return;
        }
        for (const existing of selectors) {
            if (isSelectorWithin(s, existing)) {
                return;
            }
        }
        for (const existing of [...selectors]) {
            if (isSelectorWithin(existing, s)) {
                selectors.delete(existing);
            }
        }
        selectors.add(s);
        changed = true;
    });
    return changed;
}

export function addFilterSelector(source: StyleSource, selector: string, type: keyof FilterSelectorsCollection, media = ''): boolean {
    let filterSelectors = sourceFilterSelectors.get(source);
    if (!filterSelectors) {
        filterSelectors = new Map();
        sourceFilterSelectors.set(source, filterSelectors);
    }
    return addToFilterSelectors(filterSelectors, selector, type, media);
}

export function getFilterSelectors(
    sources: StyleSource[],
    extraSelectors: Array<{selector: string; type: keyof FilterSelectorsCollection}> = [],
): MediaFilterSelectors {
    const found = sources.map((source) => sourceFilterSelectors.get(source)).filter((s) => s != null);
    if (found.length === 1 && extraSelectors.length === 0) {
        return found[0];
    }
    const merged: MediaFilterSelectors = new Map();
    found.forEach((filterSelectors) => {
        filterSelectors.forEach((collection, media) => {
            (['invert', 'dim', 'none'] as const).forEach((type) => {
                collection[type].forEach((selector) => addToFilterSelectors(merged, selector, type, media));
            });
        });
    });
    extraSelectors.forEach(({selector, type}) => addToFilterSelectors(merged, selector, type, ''));
    return merged;
}

export function makeSelectorEmpty(selector: string) {
    selector = trimCSS(selector);
    if (emptyPseudoClasses.some((pseudo) => selector.endsWith(pseudo))) {
        return selector;
    }
    return `${selector}:empty`;
}

export function isSelectorWithin(sub: string, parent: string): boolean {
    const parentLength = parent.length;
    const subLength = sub.length;
    if (subLength < parentLength || !sub.startsWith(parent)) {
        return false;
    }
    if (subLength === parentLength) {
        return true;
    }
    let i = parentLength;
    const c = sub[i];
    if (c === '.' || c === ':' || c === '#' || c === '[' || c === '>') {
        return true;
    }
    if (c === '+' || c === '~' || c !== ' ') {
        return false;
    }
    while (sub[i] === ' ') {
        i++;
    }
    return sub[i] !== '+' && sub[i] !== '~';
}

const filterRuleProperties = ['filter', 'color'];

function isFilterRule(rule: CSSRule): boolean {
    if (isMediaRule(rule)) {
        return Array.from(rule.cssRules).every(isFilterRule);
    }
    if (!isStyleRule(rule) || rule.cssRules?.length > 0) {
        return false;
    }
    return !rule.style.cssText.includes('url(') &&
        Array.from(rule.style).every((property) => filterRuleProperties.includes(property));
}

export function removeUnexpectedFilterRules(cssText: string): string {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(cssText);
    return Array.from(sheet.cssRules).filter(isFilterRule).map((rule) => rule.cssText).join('\n');
}

export function cleanFilterSelectors() {
    sourceFilterSelectors = new WeakMap();
}

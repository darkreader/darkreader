import {createCSSMatcher} from '../../utils/css-text/css-text';

const emptyPseudoClasses = [':before', ':after', ':empty'];

export type FilterSelectorsCollection = {
    invert: Set<string>;
    dim: Set<string>;
    none: Set<string>;
};

export const mediaFilterSelectors = new Map<string, FilterSelectorsCollection>();

const getSelectorSeparators = createCSSMatcher(/[,()[\]]/g);

function splitSelector(selector: string): string[] {
    const parts: string[] = [];
    let start = 0;
    let depth = 0;
    getSelectorSeparators(selector).forEach(({text, offset}) => {
        if (text === '(' || text === '[') {
            depth++;
        } else if (text === ')' || text === ']') {
            depth--;
        } else if (depth === 0) {
            parts.push(selector.substring(start, offset));
            start = offset + 1;
        }
    });
    parts.push(selector.substring(start));
    return parts;
}

export function addFilterSelector(selector: string, type: keyof FilterSelectorsCollection, media = '') {
    if (!selector) {
        return;
    }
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
        const s = part.trim();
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

export function makeSelectorEmpty(selector: string) {
    selector = selector.trim();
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

export function cleanFilterSelectors() {
    mediaFilterSelectors.clear();
}

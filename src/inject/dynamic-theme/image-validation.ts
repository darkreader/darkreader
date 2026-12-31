import {cssStringRegex} from '../../utils/css-text/css-text';

import {escapeCSSURLValue, getCSSURLValue, matchCSSURLs} from './css-rules';

const imagePropRegex = /^(?:background(?:-image)?|border-image.*|list-style.*|(?:-webkit-)?mask.*|content|cursor|(?:backdrop-)?filter|clip-path|shape-outside|offset-path)$/;
const substitutionRegex = /(?:var|attr|env)\(/i;
const imageHintRegex = /(?:url|src|image[\w\-]*)\(|\\/i;
const unknownImageRegex = /(?:url|src|image|image-rect)\(/i;
const imageSetRegex = /image-set\(/i;
const stringsRegex = new RegExp(cssStringRegex.source, 'g');

export function canPropertyLoadImage(property: string): boolean {
    return imagePropRegex.test(property);
}

export function hasSubstitution(value: string): boolean {
    return substitutionRegex.test(value);
}

function canReadImages(value: string, urls: Array<{text: string; offset: number}>) {
    const parts: string[] = [];
    let index = 0;
    urls.forEach(({text, offset}) => {
        parts.push(value.substring(index, offset));
        index = offset + text.length;
    });
    parts.push(value.substring(index));
    const rest = parts.join(' ').replace(stringsRegex, '""');
    if (/\\|\/\*/.test(rest) || /["']/.test(rest.replaceAll('""', '')) || unknownImageRegex.test(rest)) {
        return false;
    }
    return !imageSetRegex.test(rest) || !rest.replace(/type\(\s*""\s*\)/gi, '').includes('""');
}

export function validateImages(
    value: string,
    getAbsoluteURL: (url: string) => string,
    isImageAllowed: (url: string) => Promise<boolean>,
): string | Promise<string> {
    if (!value.includes('(') || !imageHintRegex.test(value)) {
        return value;
    }

    const urls = matchCSSURLs(value);
    if (!canReadImages(value, urls)) {
        return 'none';
    }

    const parts: string[] = [];
    const checks: Array<{partIndex: number; url: string}> = [];
    let index = 0;
    for (const {text, offset} of urls) {
        parts.push(value.substring(index, offset));
        index = offset + text.length;
        const url = getCSSURLValue(text);
        if (url && !url.startsWith('#') && !url.startsWith('data:')) {
            try {
                const {href, protocol} = new URL(getAbsoluteURL(url));
                if (protocol !== 'data:' && protocol !== 'blob:') {
                    checks.push({partIndex: parts.length, url: href});
                }
            } catch (err) {
                return 'none';
            }
        }
        parts.push(text);
    }
    parts.push(value.substring(index));
    if (checks.length === 0) {
        return value;
    }

    return Promise.all(checks.map(({url}) => isImageAllowed(url))).then((results) => {
        if (imageSetRegex.test(value) && results.includes(false)) {
            return 'none';
        }
        checks.forEach(({partIndex, url}, i) => {
            parts[partIndex] = results[i] ? `url("${escapeCSSURLValue(url)}")` : 'none';
        });
        return parts.join('');
    });
}

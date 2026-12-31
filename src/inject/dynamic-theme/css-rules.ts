import {forEach} from '../../utils/array';
import {createCSSMatcher, createCSSReplacer, cssStringRegex, cssURLKeyword, getCSSAtRuleRange, maskCSSStrings, removeCSSComments, trimCSS, unescapeCSS} from '../../utils/css-text/css-text';
import {isContainerRuleSupported, isLayerRuleSupported, isNestedDeclarationsRuleSupported, isSafari} from '../../utils/platform';
import {escapeRegExpSpecialChars} from '../../utils/text';
import {canOpenFromStyle, parseURL, getAbsoluteURL} from '../../utils/url';
import {logInfo, logWarn} from '../utils/log';

export type CSSStyleOrNestedDeclarationsRule = CSSStyleRule | CSSNestedDeclarations;

export function iterateCSSRules(
    rules: CSSRuleList | CSSRule[] | Set<CSSRule>,
    iterate: (rule: CSSStyleOrNestedDeclarationsRule) => void,
    onImportError?: () => void,
    importedSheets = new Set<CSSStyleSheet>()
): void {
    forEach(rules, (rule) => {
        if (isStyleRule(rule)) {
            iterate(rule);
            if (rule.cssRules?.length > 0) {
                iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
            }
        } else if (isNestedDeclarationsRule(rule)) {
            iterate(rule);
        } else if (isImportRule(rule)) {
            try {
                const importedSheet = rule.styleSheet!;
                if (!importedSheets.has(importedSheet)) {
                    importedSheets.add(importedSheet);
                    iterateCSSRules(importedSheet.cssRules, iterate, onImportError, importedSheets);
                }
            } catch (err) {
                logInfo(`Found a non-loaded link.`);
                onImportError?.();
            }
        } else if (isMediaRule(rule)) {
            const media = Array.from(rule.media);
            const isScreenOrAllOrQuery = media.some((m) => m.startsWith('screen') || m.startsWith('all') || m.startsWith('('));
            const isNotScreen = !isScreenOrAllOrQuery && media.some((m) => ignoredMedia.some((i) => m.startsWith(i)));

            if (isScreenOrAllOrQuery || !isNotScreen) {
                iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
            }
        } else if (isSupportsRule(rule)) {
            if (CSS.supports(rule.conditionText)) {
                iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
            }
        } else if (isLayerRule(rule)) {
            iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
        } else if (isContainerRule(rule)) {
            iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
        } else {
            logWarn(`CSSRule type not supported`, rule);
        }
    });
}

const replaceNestingSelectors = createCSSReplacer(/&/g);

export function getFullSelector(rule: CSSStyleOrNestedDeclarationsRule): string {
    let parent = rule.parentRule;
    while (parent && !isStyleRule(parent)) {
        parent = parent.parentRule;
    }
    if (!isStyleRule(rule)) {
        return parent ? getFullSelector(parent) : '';
    }
    const {selectorText} = rule;
    if (!selectorText || !parent) {
        return selectorText;
    }
    const parentSelector = `:is(${getFullSelector(parent)})`;
    return replaceNestingSelectors(selectorText, () => parentSelector);
}

export const ignoredMedia = [
    'aural',
    'braille',
    'embossed',
    'handheld',
    'print',
    'projection',
    'speech',
    'tty',
    'tv',
];

// These properties are not iterable
// when they depend on variables
const shorthandVarDependantProperties = [
    'background',
    'border',
    'border-color',
    'border-bottom',
    'border-left',
    'border-right',
    'border-top',
    'outline',
    'outline-color',
];

const shorthandVarDepPropRegexps = isSafari ? shorthandVarDependantProperties.map((prop) => {
    const regexp = new RegExp(`(?:^|[ \\t\\n\\r\\f;])${prop}:([^;]*)`);
    return [prop, regexp] as [string, RegExp];
}) : null;

export function iterateCSSDeclarations(style: CSSStyleDeclaration, callback: (property: string, value: string) => void): void {
    const cssText = style.cssText;
    const iterate = cssText.includes('/*') ? (property: string, value: string) => {
        const cleanValue = value.includes('/*') ? trimCSS(removeCSSComments(value)) : value;
        cleanValue && callback(property, cleanValue);
    } : callback;
    if (cssText.includes('var(')) {
        if (isSafari) {
            // Safari doesn't show shorthand properties' values
            const cleanText = removeCSSComments(cssText);
            const maskedText = maskCSSStrings(cleanText);
            shorthandVarDepPropRegexps!.forEach(([prop, regexp]) => {
                const match = maskedText.match(regexp);
                if (match && match[1]) {
                    const end = match.index! + match[0].length;
                    const val = trimCSS(cleanText.substring(end - match[1].length, end));
                    iterate(prop, val);
                }
            });
        } else {
            shorthandVarDependantProperties.forEach((prop) => {
                const val = style.getPropertyValue(prop);
                if (val && val.includes('var(')) {
                    iterate(prop, val);
                }
            });
        }
    }

    if (
        (
            cssText.includes('background-color: ;') ||
            cssText.includes('background-image: ;')
        ) && !style.getPropertyValue('background')
    ) {
        handleEmptyShorthand('background', style, iterate);
    }
    if (cssText.includes('border-') && cssText.includes('-color: ;') && !style.getPropertyValue('border')) {
        handleEmptyShorthand('border', style, iterate);
    }

    forEach(style, (property) => {
        const value = trimCSS(style.getPropertyValue(property));
        if (!value) {
            return;
        }
        iterate(property, value);
    });
}

let maskedSource = {source: '', cleanText: '', maskedText: ''};

function getMaskedSource(source: string) {
    if (maskedSource.source !== source) {
        const cleanText = removeCSSComments(source);
        maskedSource = {source, cleanText, maskedText: maskCSSStrings(cleanText)};
    }
    return maskedSource;
}

// `rule.cssText` fails when the rule has both
// `background: var()` and `background-*`.
// This fix retrieves the source value from CSS text,
// but will only work for <style> elements and
// there is a chance of multiple matches.
// https://issues.chromium.org/issues/40252592
function handleEmptyShorthand(shorthand: string, style: CSSStyleDeclaration, iterate: (property: string, value: string) => void) {
    const parentRule = style.parentRule;
    if (isStyleRule(parentRule)) {
        const sourceCSSText = parentRule.parentStyleSheet?.ownerNode?.textContent;
        if (sourceCSSText) {
            let escapedSelector = escapeRegExpSpecialChars(parentRule.selectorText);
            escapedSelector = escapedSelector.replaceAll(/\s+/g, '\\s*'); // Space count can differ
            escapedSelector = escapedSelector.replaceAll(/::/g, '::?'); // ::before can be :before
            const {cleanText, maskedText} = getMaskedSource(sourceCSSText);
            const selectorRegex = new RegExp(`${escapedSelector}\\s*{`, 'g');
            const valueRegex = new RegExp(`[^}]*[ \\t\\n\\r\\f;{]${shorthand}:([^;}]+)`, 'y');
            while (selectorRegex.test(cleanText)) {
                // Skip text inside strings
                const blockStart = selectorRegex.lastIndex - 1;
                valueRegex.lastIndex = blockStart;
                const match = maskedText[blockStart] === '{' && valueRegex.exec(maskedText);
                if (match) {
                    const end = valueRegex.lastIndex;
                    iterate(shorthand, trimCSS(cleanText.substring(end - match[1].length, end)));
                    break;
                }
            }
        } else if (shorthand === 'background') {
            iterate('background-color', '#ffffff');
            iterate('background-image', 'none');
        }
    }
}

const cssWhitespace = '[ \\t\\n\\r\\f]';
const nonPrintable = '\\x01-\\x08\\x0b\\x0e-\\x1f\\x7f';
const unquotedURLChar = `[^"'()\\\\ \\t\\n\\r\\f${nonPrintable}]`;
const unquotedURL = `(?=[^"'() \\t\\n\\r\\f])${unquotedURLChar}*(?:\\\\(?:[0-9a-f]{1,6}(?:\\r\\n|${cssWhitespace})|[^\\n\\r\\f])${unquotedURLChar}*)*`;
const cssURL = `${cssURLKeyword}\\(${cssWhitespace}*(?:(?:${cssStringRegex.source}|${unquotedURL})${cssWhitespace}*)?\\)`;
const cssURLRegex = new RegExp(cssURL, 'gi');
const cssURLValueRegex = new RegExp(`^(?:${cssURLKeyword}\\()?${cssWhitespace}*(?:(${cssStringRegex.source})|(${unquotedURL}))?${cssWhitespace}*\\)?$`, 'i');
const importGap = `(?:${cssWhitespace}|/\\*\\*/)`;
const cssImportStartRegex = new RegExp(`@import(?:${importGap}*(?:${cssStringRegex.source})|${importGap}+${cssURL})`, 'gi');

export function getCSSURLValue(cssURL: string): string {
    const match = cssURL.match(cssURLValueRegex);
    const value = match ? (match[1]?.slice(1, -1) ?? match[2] ?? '') : cssURL;
    return unescapeCSS(value).replace(/[\n\r]+/g, '');
}

export function getCSSBaseBath(url: string): string {
    const cssURL = parseURL(url);
    return `${cssURL.origin}${cssURL.pathname.replace(/\?.*$/, '').replace(/(\/)([^\/]+)$/i, '$1')}`;
}

const controlCharsRegex = new RegExp(`[\\f${nonPrintable}]`, 'g');

export function escapeCSSURLValue(url: string): string {
    return url
        .replace(/[\\"']/g, '\\$&')
        .replace(/[\n\r]+/g, '')
        .replace(controlCharsRegex, (char) => `\\${char.charCodeAt(0).toString(16)} `);
}

const matchCSSImportStarts = createCSSMatcher(cssImportStartRegex);

export function getCSSImports(cssText: string): Array<{text: string; offset: number}> {
    const starts = matchCSSImportStarts(cssText);
    if (starts.length === 0) {
        return [];
    }
    const maskedText = maskCSSStrings(cssText);
    const imports: Array<{text: string; offset: number}> = [];
    let prevEnd = 0;
    starts.forEach(({text, offset}) => {
        if (offset < prevEnd) {
            return;
        }
        const {end, hasBlock} = getCSSAtRuleRange(maskedText, offset + text.length);
        prevEnd = end;
        if (!hasBlock) {
            imports.push({text: cssText.substring(offset, end), offset});
        }
    });
    return imports;
}

export const matchCSSURLs = createCSSMatcher(cssURLRegex);

export function getCSSURLs(cssText: string): string[] {
    return matchCSSURLs(cssText).map(({text}) => text);
}

const replaceCSSUrls = createCSSReplacer(cssURLRegex);

export function replaceCSSRelativeURLsWithAbsolute($css: string, cssBasePath: string, styleURL = cssBasePath): string {
    return replaceCSSUrls($css, (match) => {
        try {
            const url = getCSSURLValue(match);
            const absoluteURL = getAbsoluteURL(cssBasePath, url);
            if (!canOpenFromStyle(absoluteURL, styleURL)) {
                return "url('')";
            }
            return `url('${escapeCSSURLValue(absoluteURL)}')`;
        } catch (err) {
            logWarn('Not able to replace relative URL with Absolute URL, skipping');
            return match;
        }
    });
}

const styleRules = new WeakSet<CSSRule>();
const nestedDeclarationsRules = new WeakSet<CSSRule>();
const importRules = new WeakSet<CSSRule>();
const mediaRules = new WeakSet<CSSRule>();
const supportsRules = new WeakSet<CSSRule>();
const layerRules = new WeakSet<CSSRule>();
const containerRules = new WeakSet<CSSRule>();

export function isStyleRule(rule: CSSRule | null): rule is CSSStyleRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return true;
    }
    // Duck typing is faster than instanceof
    // https://jsben.ch/B0eLa
    if ((rule as CSSStyleRule).selectorText) {
        styleRules.add(rule);
        return true;
    }
    return false;
}

export function isNestedDeclarationsRule(rule: CSSRule | null): rule is CSSNestedDeclarations {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (nestedDeclarationsRules.has(rule)) {
        return true;
    }
    if (isNestedDeclarationsRuleSupported && rule instanceof CSSNestedDeclarations) {
        nestedDeclarationsRules.add(rule);
        return true;
    }
    return false;
}

export function getRuleSelectorText(rule: CSSStyleOrNestedDeclarationsRule | null | undefined): string {
    let current: CSSRule | null | undefined = rule;
    while (current) {
        if (isStyleRule(current)) {
            return current.selectorText;
        }
        current = current.parentRule;
    }
    return '';
}

export function isImportRule(rule: CSSRule | null): rule is CSSImportRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (importRules.has(rule)) {
        return true;
    }
    if ((rule as CSSImportRule).href) {
        importRules.add(rule);
        return true;
    }
    return false;
}

export function isMediaRule(rule: CSSRule | null): rule is CSSMediaRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (mediaRules.has(rule)) {
        return true;
    }
    if ((rule as CSSMediaRule).media) {
        mediaRules.add(rule);
        return true;
    }
    return false;
}

export function isSupportsRule(rule: CSSRule | null): rule is CSSSupportsRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (supportsRules.has(rule)) {
        return true;
    }
    if (rule instanceof CSSSupportsRule) {
        supportsRules.add(rule);
        return true;
    }
    return false;
}

export function isLayerRule(rule: CSSRule | null): rule is CSSLayerBlockRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (layerRules.has(rule)) {
        return true;
    }
    if (isLayerRuleSupported && rule instanceof CSSLayerBlockRule) {
        layerRules.add(rule);
        return true;
    }
    return false;
}

export function isContainerRule(rule: CSSRule | null): rule is CSSContainerRule {
    if (!rule) {
        return false;
    }
    if (styleRules.has(rule)) {
        return false;
    }
    if (containerRules.has(rule)) {
        return true;
    }
    if (isContainerRuleSupported && rule instanceof CSSContainerRule) {
        containerRules.add(rule);
        return true;
    }
    return false;
}

export function getRuleMediaText(rule: CSSRule): string {
    const media: string[] = [];
    let parent = rule.parentRule;
    while (parent) {
        if (isMediaRule(parent)) {
            media.unshift(parent.media.mediaText);
        }
        parent = parent.parentRule;
    }
    return media.join(' and ');
}

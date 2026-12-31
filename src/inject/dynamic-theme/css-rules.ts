import {forEach} from '../../utils/array';
import {createCSSMatcher, createCSSReplacer, cssStringRegex, maskCSSStrings, removeCSSComments, unescapeCSS} from '../../utils/css-text/css-text';
import {isContainerRuleSupported, isLayerRuleSupported, isSafari} from '../../utils/platform';
import {escapeRegExpSpecialChars} from '../../utils/text';
import {parseURL, getAbsoluteURL} from '../../utils/url';
import {logInfo, logWarn} from '../utils/log';

export function iterateCSSRules(
    rules: CSSRuleList | CSSRule[] | Set<CSSRule>,
    iterate: (rule: CSSStyleRule) => void,
    onImportError?: () => void,
    importedSheets = new Set<CSSStyleSheet>()
): void {
    forEach(rules, (rule) => {
        if (isStyleRule(rule)) {
            iterate(rule);
            if (rule.cssRules?.length > 0) {
                iterateCSSRules(rule.cssRules, iterate, onImportError, importedSheets);
            }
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
    const regexp = new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]*)`);
    return [prop, regexp] as [string, RegExp];
}) : null;

export function iterateCSSDeclarations(style: CSSStyleDeclaration, callback: (property: string, value: string) => void): void {
    const cssText = style.cssText;
    const iterate = cssText.includes('/*') ? (property: string, value: string) => {
        const cleanValue = value.includes('/*') ? removeCSSComments(value).trim() : value;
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
                    const val = cleanText.substring(end - match[1].length, end).trim();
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
        const value = style.getPropertyValue(property).trim();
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
            const valueRegex = new RegExp(`[^}]*[\\s;{]${shorthand}:\\s*([^;}]+)`, 'y');
            while (selectorRegex.test(cleanText)) {
                // Skip text inside strings
                const blockStart = selectorRegex.lastIndex - 1;
                valueRegex.lastIndex = blockStart;
                const match = maskedText[blockStart] === '{' && valueRegex.exec(maskedText);
                if (match) {
                    const end = valueRegex.lastIndex;
                    iterate(shorthand, cleanText.substring(end - match[1].length, end).trim());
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
const unquotedURLChar = `[^"'()\\\\ \\t\\n\\r\\f]`;
const unquotedURL = `(?=[^"'() \\t\\n\\r\\f])${unquotedURLChar}*(?:\\\\(?:[0-9a-f]{1,6}${cssWhitespace}|[^\\n\\r\\f])${unquotedURLChar}*)*`;
const cssURL = `url\\(${cssWhitespace}*(?:(?:${cssStringRegex.source}|${unquotedURL})${cssWhitespace}*)?\\)`;
const cssURLRegex = new RegExp(cssURL, 'gi');
const cssImportRegex = new RegExp(`@import\\s*(?:${cssURL}|${cssStringRegex.source})[^;{]*(?:;|\\{[^}]*(?:\\}|$))?`, 'gi');

export function getCSSURLValue(cssURL: string): string {
    const value = cssURL.trim().replace(/^url\(([\s\S]*)\)$/i, '$1').trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
    return unescapeCSS(value).replace(/[\n\r]+/g, '');
}

export function getCSSBaseBath(url: string): string {
    const cssURL = parseURL(url);
    return `${cssURL.origin}${cssURL.pathname.replace(/\?.*$/, '').replace(/(\/)([^\/]+)$/i, '$1')}`;
}

export function escapeCSSURLValue(url: string): string {
    return url.replace(/[\\"']/g, '\\$&').replace(/[\n\r]+/g, '');
}

export const getCSSImports = createCSSMatcher(cssImportRegex);

export const matchCSSURLs = createCSSMatcher(cssURLRegex);

export function getCSSURLs(cssText: string): string[] {
    return matchCSSURLs(cssText).map(({text}) => text);
}

const replaceCSSUrls = createCSSReplacer(cssURLRegex);

export function replaceCSSRelativeURLsWithAbsolute($css: string, cssBasePath: string): string {
    return replaceCSSUrls($css, (match) => {
        try {
            const url = getCSSURLValue(match);
            const absoluteURL = getAbsoluteURL(cssBasePath, url);
            return `url('${escapeCSSURLValue(absoluteURL)}')`;
        } catch (err) {
            logWarn('Not able to replace relative URL with Absolute URL, skipping');
            return match;
        }
    });
}

const fontFaceRegex = new RegExp(`@font-face\\s*{(?:${cssStringRegex.source}|\\\\[\\s\\S]|[^}"'\\\\]+|["'\\\\])*(?:}|$)`, 'g');
const replaceCSSFontFaces = createCSSReplacer(fontFaceRegex);

export function replaceCSSFontFace($css: string): string {
    return replaceCSSFontFaces($css, () => '');
}

const styleRules = new WeakSet<CSSRule>();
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

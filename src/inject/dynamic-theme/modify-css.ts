import type {Theme} from '../../definitions';
import {parseColorWithCache, rgbToHSL, hslToString} from '../../utils/color';
import type {RGBA} from '../../utils/color';
import {joinCSSTokens, maskCSSStrings, splitCSS} from '../../utils/css-text/css-text';
import type {ParsedGradient} from '../../utils/css-text/parse-gradient';
import {parseGradient} from '../../utils/css-text/parse-gradient';
import {clamp} from '../../utils/math';
import {isCSSColorSchemePropSupported, isLayerRuleSupported} from '../../utils/platform';
import {getMatches} from '../../utils/text';
import {canOpenFromStyle, getAbsoluteURL} from '../../utils/url';
import {readImageDetailsCache, writeImageDetailsCache} from '../cache';
import {logWarn, logInfo} from '../utils/log';

import type {CSSStyleOrNestedDeclarationsRule} from './css-rules';
import {getCSSURLValue, matchCSSURLs, getCSSBaseBath, getRuleMediaText, getRuleSelectorText, getFullSelector, escapeCSSURLValue} from './css-rules';
import type {ImageDetails} from './image';
import {getImageDetails, getFilteredImageURL, getSolidColorImageURL, cleanImageProcessingCache, requestBlobURLCheck, isBlobURLCheckResultReady, tryConvertDataURLToBlobURL} from './image';
import {canPropertyLoadImage, validateImages, hasSubstitution} from './image-validation';
import {modifyBackgroundColor, modifyBorderColor, modifyForegroundColor, modifyGradientColor, modifyShadowColor, clearColorModificationCache} from './modify-colors';
import {checkImageAllowed, isImageBlocked} from './network';
import {getRuleRoots, getRuleSource} from './style-scope';
import type {StyleSource} from './style-scope';
import type {CSSVariableModifier, VariablesStore} from './variables';


declare const __CHROMIUM_MV3__: boolean;

export type CSSValueModifier = (theme: Theme) => string | Promise<string | null>;

export interface CSSValueModifierResult {
    result: string;
    matchesLength: number;
    unparsableMatchesLength: number;
}

export type CSSValueModifierWithInfo = (theme: Theme) => CSSValueModifierResult;

export interface ModifiableCSSDeclaration {
    property: string;
    value: string | CSSValueModifier | CSSVariableModifier;
    important: boolean;
    sourceValue: string;
}

export interface ModifiableCSSRule {
    selector: string;
    parentRule: CSSRule;
    sourceRule: CSSStyleOrNestedDeclarationsRule;
    declarations: ModifiableCSSDeclaration[];
}

function getPriority(ruleStyle: CSSStyleDeclaration, property: string) {
    return Boolean(ruleStyle && ruleStyle.getPropertyPriority(property));
}

function canFilterImage(url: string): boolean {
    if (url.startsWith('data:')) {
        return true;
    }
    try {
        return new URL(url).origin === self.origin;
    } catch {
        return false;
    }
}

const bgPropsToCopy = [
    'background-clip',
    'background-position',
    'background-repeat',
    'background-size',
];

export function getModifiableCSSDeclaration(
    property: string,
    value: string,
    rule: CSSStyleOrNestedDeclarationsRule,
    variablesStore: VariablesStore,
    ignoreImageSelectors: string[],
    isCancelled: () => boolean,
): ModifiableCSSDeclaration | null {
    let modifier: ModifiableCSSDeclaration['value'] | null = null;
    if (property.startsWith('--')) {
        modifier = getVariableModifier(variablesStore, property, value, rule, ignoreImageSelectors, isCancelled);
    } else if (value.includes('var(')) {
        modifier = getVariableDependantModifier(variablesStore, property, value, rule);
    } else if (property === 'color-scheme') {
        modifier = getColorSchemeModifier();
    } else if (property === 'scrollbar-color') {
        modifier = getScrollbarColorModifier(value);
    } else if (
        (
            property.includes('color') &&
            property !== '-webkit-print-color-adjust'
        ) ||
        property === 'fill' ||
        property === 'stroke' ||
        property === 'stop-color'
    ) {
        if (property.startsWith('border') && property !== 'border-color' && (value === 'initial' || value === 'currentcolor')) {
            const borderSideProp = property.substring(0, property.length - 6);
            const borderSideVal = rule.style.getPropertyValue(borderSideProp);
            const borderStyleVal = rule.style.getPropertyValue('border-style');
            if (borderSideVal.startsWith('0px') || borderSideVal === 'none' || borderStyleVal === 'none') {
                property = borderSideProp;
                modifier = borderSideVal;
            } else {
                modifier = value;
            }
        } else {
            modifier = getColorModifier(property, value, rule);
        }
    } else if (property === 'background-image' || property === 'list-style-image') {
        const pushFilter = getRuleSelectorText(rule)
            ? (type: FilterType) => pushFilterSelector(rule, type)
            : null;
        modifier = getBgImageModifier(value, rule, ignoreImageSelectors, isCancelled, pushFilter);
    } else if (property.includes('shadow')) {
        modifier = getShadowModifier(value);
    } else if (bgPropsToCopy.includes(property) && value !== 'initial') {
        modifier = value;
    }

    if (!modifier) {
        return null;
    }

    return {property, value: modifier, important: getPriority(rule.style, property), sourceValue: value};
}

function joinSelectors(...selectors: string[]) {
    return selectors.filter(Boolean).join(', ');
}

const hostsWithOddScrollbars = [
    'calendar.google.com',
];

export function getModifiedUserAgentStyle(theme: Theme, isIFrame: boolean, styleSystemControls: boolean): string {
    const lines: string[] = [];
    if (!isIFrame) {
        lines.push('html {');
        lines.push(`    background-color: ${modifyBackgroundColor({r: 255, g: 255, b: 255}, theme)} !important;`);
        lines.push('}');
    }
    // color-scheme can change the background of an iframe
    // that is supposed to be transparent
    if ((__CHROMIUM_MV3__ || isCSSColorSchemePropSupported) && theme.mode === 1) {
        lines.push('html {');
        lines.push(`    color-scheme: dark !important;`);
        lines.push('}');
        lines.push('iframe {');
        lines.push(`    color-scheme: dark !important;`);
        lines.push('}');
    }
    const bgSelectors = joinSelectors(isIFrame ? '' : 'html, body', styleSystemControls ? 'input, textarea, select, button, dialog' : '');
    if (bgSelectors) {
        lines.push(`${bgSelectors} {`);
        lines.push(`    background-color: ${modifyBackgroundColor({r: 255, g: 255, b: 255}, theme)};`);
        lines.push('}');
    }
    lines.push(`${joinSelectors('html, body', styleSystemControls ? 'input, textarea, select, button' : '')} {`);
    lines.push(`    border-color: ${modifyBorderColor({r: 76, g: 76, b: 76}, theme)};`);
    lines.push(`    color: ${modifyForegroundColor({r: 0, g: 0, b: 0}, theme)};`);
    lines.push('}');
    lines.push('a {');
    lines.push(`    color: ${modifyForegroundColor({r: 0, g: 64, b: 255}, theme)};`);
    lines.push('}');
    lines.push('table {');
    lines.push(`    border-color: ${modifyBorderColor({r: 128, g: 128, b: 128}, theme)};`);
    lines.push('}');
    lines.push('mark {');
    lines.push(`    color: ${modifyForegroundColor({r: 0, g: 0, b: 0}, theme)};`);
    lines.push('}');
    lines.push('::placeholder {');
    lines.push(`    color: ${modifyForegroundColor({r: 169, g: 169, b: 169}, theme)};`);
    lines.push('}');
    lines.push('input:-webkit-autofill,');
    lines.push('textarea:-webkit-autofill,');
    lines.push('select:-webkit-autofill {');
    lines.push(`    background-color: ${modifyBackgroundColor({r: 250, g: 255, b: 189}, theme)} !important;`);
    lines.push(`    color: ${modifyForegroundColor({r: 0, g: 0, b: 0}, theme)} !important;`);
    lines.push('}');
    if (theme.scrollbarColor && !hostsWithOddScrollbars.includes(location.hostname)) {
        lines.push(getModifiedScrollbarStyle(theme));
    }
    if (theme.selectionColor) {
        lines.push(getModifiedSelectionStyle(theme));
    }
    if (isLayerRuleSupported) {
        lines.unshift(`@layer darkreader {`);
        lines.push('}');
    }
    return lines.join('\n');
}

export function getSelectionColor(theme: Theme): {backgroundColorSelection: string; foregroundColorSelection: string} {
    let backgroundColorSelection: string;
    let foregroundColorSelection: string;
    if (theme.selectionColor === 'auto') {
        backgroundColorSelection = modifyBackgroundColor({r: 0, g: 96, b: 212}, {...theme, grayscale: 0});
        foregroundColorSelection = modifyForegroundColor({r: 255, g: 255, b: 255}, {...theme, grayscale: 0});
    } else {
        const rgb = parseColorWithCache(theme.selectionColor)!;
        const hsl = rgbToHSL(rgb);
        backgroundColorSelection = theme.selectionColor;
        if (hsl.l < 0.5) {
            foregroundColorSelection = '#FFF';
        } else {
            foregroundColorSelection = '#000';
        }
    }
    return {backgroundColorSelection, foregroundColorSelection};
}

function getModifiedSelectionStyle(theme: Theme) {
    const lines: string[] = [];
    const modifiedSelectionColor = getSelectionColor(theme);
    const backgroundColorSelection = modifiedSelectionColor.backgroundColorSelection;
    const foregroundColorSelection = modifiedSelectionColor.foregroundColorSelection;
    ['::selection', '::-moz-selection'].forEach((selection) => {
        lines.push(`${selection} {`);
        lines.push(`    background-color: ${backgroundColorSelection} !important;`);
        lines.push(`    color: ${foregroundColorSelection} !important;`);
        lines.push('}');
    });
    return lines.join('\n');
}

function getModifiedScrollbarStyle(theme: Theme) {
    let colorTrack: string;
    let colorThumb: string;
    if (theme.scrollbarColor === 'auto') {
        colorTrack = modifyBackgroundColor({r: 241, g: 241, b: 241}, theme);
        colorThumb = modifyBackgroundColor({r: 176, g: 176, b: 176}, theme);
    } else {
        const rgb = parseColorWithCache(theme.scrollbarColor)!;
        const hsl = rgbToHSL(rgb);
        const darken = (darker: number) => ({...hsl, l: clamp(hsl.l - darker, 0, 1)});
        colorTrack = hslToString(darken(0.4));
        colorThumb = hslToString(hsl);
    }
    return [
        `* {`,
        `    scrollbar-color: ${colorThumb} ${colorTrack};`,
        `}`,
    ].join('\n');
}

export function getModifiedFallbackStyle(theme: Theme, {strict}: {strict: boolean}): string {
    const factory = fallbackFactory || defaultFallbackFactory;
    return factory(theme, {strict});
}

type FallbackFactory = (theme: Theme, options: {strict: boolean}) => string;

function defaultFallbackFactory(theme: Theme, {strict}: {strict: boolean}): string {
    const lines: string[] = [];
    lines.push(`html, body, ${strict ? 'body :not(iframe)' : 'body > :not(iframe)'} {`);
    lines.push(`    background-color: ${modifyBackgroundColor({r: 255, g: 255, b: 255}, theme)} !important;`);
    lines.push(`    border-color: ${modifyBorderColor({r: 64, g: 64, b: 64}, theme)} !important;`);
    lines.push(`    color: ${modifyForegroundColor({r: 0, g: 0, b: 0}, theme)} !important;`);
    lines.push('}');
    // MS Learn High Contrast issue
    // https://github.com/darkreader/darkreader/issues/3618
    lines.push(`div[style*="background-color: rgb(135, 135, 135)"] {`);
    lines.push(`    background-color: #878787 !important;`);
    lines.push('}');
    return lines.join('\n');
}

let fallbackFactory: FallbackFactory | null = null;

const colorModifiers = {
    background: modifyBackgroundColor,
    border: modifyBorderColor,
    foreground: modifyForegroundColor,
};

export function createFallbackFactory(fn: (colors: typeof colorModifiers) => FallbackFactory): void {
    fallbackFactory = fn(colorModifiers);
}

export type FilterType = 'invert' | 'dim' | 'none';

type FilterSelectorHandler = (source: StyleSource, selector: string, type: FilterType, media: string) => void;

let addFilterSelector: FilterSelectorHandler | null = null;

export function setFilterSelectorHandler(fn: FilterSelectorHandler): void {
    addFilterSelector = fn;
}

function pushFilterSelector(rule: CSSStyleOrNestedDeclarationsRule, type: FilterType): void {
    const source = getRuleSource(rule);
    const selectorText = getRuleSelectorText(rule);
    if (source && selectorText && addFilterSelector) {
        addFilterSelector(source, selectorText, type, getRuleMediaText(rule));
    }
}

const filterCompatibleProps = new Set<string>(['background', 'background-image', 'list-style-image']);

export function isFilterCompatibleProp(property: string): boolean {
    return filterCompatibleProps.has(property);
}

const unparsableColors = new Set([
    'inherit',
    'transparent',
    'initial',
    'currentcolor',
    'none',
    'unset',
    'auto',
]);

function getColorModifier(prop: string, value: string, rule: CSSStyleOrNestedDeclarationsRule): string | CSSValueModifier | null {
    if (
        unparsableColors.has(value.toLowerCase()) &&
        !(prop === 'color' && value === 'initial')
    ) {
        return value;
    }
    let rgb: RGBA | null = null;
    if (prop === 'color' && value === 'initial') {
        rgb = {r: 0, g: 0, b: 0, a: 1};
    } else {
        rgb = parseColorWithCache(value);
    }
    if (!rgb) {
        logWarn("Couldn't parse color", value);
        return null;
    }

    if (prop.includes('background')) {
        const maskImageValue = rule.style.maskImage ?? rule.style.mask;
        if (
            maskImageValue &&
            !maskImageValue.startsWith('none') &&
            !maskImageValue.startsWith('linear-gradient')
        ) {
            return (theme) => modifyForegroundColor(rgb, theme);
        }
        return (theme) => modifyBackgroundColor(rgb, theme);
    }
    if (prop.includes('border') || prop.includes('outline')) {
        return (theme) => modifyBorderColor(rgb, theme);
    }
    return (theme) => modifyForegroundColor(rgb, theme);
}

const imageDetailsCache = new Map<string, ImageDetails>();
const awaitingForImageLoading = new Map<string, Array<(imageDetails: ImageDetails | null) => void>>();
let didTryLoadCache = false;

function shouldIgnoreImage(selectorText: string, selectors: string[]) {
    if (!selectorText || selectors.length === 0) {
        return false;
    }
    if (selectors.some((s) => s === '*')) {
        return true;
    }
    const ruleSelectors = selectorText.split(/,\s*/g);
    for (let i = 0; i < selectors.length; i++) {
        const ignoredSelector = selectors[i];
        if (ignoredSelector.startsWith('^')) {
            const beginning = ignoredSelector.slice(1);
            if (ruleSelectors.some((s) => s.startsWith(beginning))) {
                return true;
            }
        } else if (ignoredSelector.endsWith('$')) {
            const ending = ignoredSelector.slice(0, ignoredSelector.length - 1);
            if (ruleSelectors.some((s) => s.endsWith(ending))) {
                return true;
            }
        } else if (ruleSelectors.some((s) => s === ignoredSelector)) {
            return true;
        }
    }
    return false;
}

interface BgImageMatches {
    type: 'url' | 'gradient';
    index: number;
    match: string;
    offset: number;
    typeGradient?: string;
    hasComma?: boolean;
}

interface ImageSelectorAwaiter {
    rule: CSSStyleRule;
    resolve: () => void;
}

const imageSelectorQueue = new Map<string, ImageSelectorAwaiter[]>();
const imageSelectorNodeQueue = new Set<Element>();
let imageSelectorQueueFrameId: number | null = null;
let classObserver: MutationObserver | null = null;
const observedAttributes = new Set(['class']);

function hasMatchingElement(node: Element | Document | ShadowRoot, selector: string): boolean {
    try {
        return Boolean(node.querySelector(selector)) || (node instanceof Element && node.matches(selector));
    } catch (err) {
        logWarn(`Unable to check selector ${selector}`, err);
        return false;
    }
}

export function checkImageSelectors(node: Element | Document | ShadowRoot): void {
    const root = node.getRootNode() as Document | ShadowRoot;
    for (const [selector, awaiters] of imageSelectorQueue) {
        if (!hasMatchingElement(node, selector)) {
            continue;
        }
        const matching: ImageSelectorAwaiter[] = [];
        const remaining: ImageSelectorAwaiter[] = [];
        awaiters.forEach((awaiter) => {
            const isSameScope = getRuleRoots(awaiter.rule).has(root);
            (isSameScope ? matching : remaining).push(awaiter);
        });
        if (remaining.length > 0) {
            imageSelectorQueue.set(selector, remaining);
        } else {
            imageSelectorQueue.delete(selector);
        }
        matching.forEach(({resolve}) => resolve());
    }
    watchForSelectorChanges();
}

function watchForSelectorChanges(): void {
    if (imageSelectorQueue.size === 0) {
        classObserver?.disconnect();
        classObserver = null;
        return;
    }
    if (!classObserver) {
        classObserver = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                imageSelectorNodeQueue.add(mutation.target as Element);
                if (!imageSelectorQueueFrameId) {
                    imageSelectorQueueFrameId = requestAnimationFrame(() => {
                        imageSelectorNodeQueue.forEach((element) => {
                            checkImageSelectors(element);
                        });
                        imageSelectorNodeQueue.clear();
                        imageSelectorQueueFrameId = null;
                    });
                }
            });
        });
        observeSelectorAttributes();
    }
}

function observeSelectorAttributes() {
    classObserver?.observe(document.documentElement, {attributes: true, attributeFilter: [...observedAttributes], subtree: true});
}

function addSelectorAttributes(selector: string) {
    const prevCount = observedAttributes.size;
    for (const [, attribute] of maskCSSStrings(selector).matchAll(/\[\s*([\w\-]+)/g)) {
        if (attribute !== 'style') {
            observedAttributes.add(attribute);
        }
    }
    if (observedAttributes.size > prevCount) {
        observeSelectorAttributes();
    }
}

function getRuleAbsoluteUrl(url: string, rule: CSSStyleOrNestedDeclarationsRule): string {
    const {parentStyleSheet} = rule;
    const ownerNode = parentStyleSheet?.ownerNode;
    const baseURL = (parentStyleSheet && parentStyleSheet.href) ?
        getCSSBaseBath(parentStyleSheet.href) :
        ownerNode?.baseURI || location.origin;
    return getAbsoluteURL(baseURL, url);
}

function canRuleOpenURL(rule: CSSStyleOrNestedDeclarationsRule, url: string): boolean {
    return canOpenFromStyle(url, rule.parentStyleSheet?.href || location.href);
}

export async function waitForMatchingElement(rule: CSSStyleOrNestedDeclarationsRule, ruleSelector = getFullSelector(rule)): Promise<void> {
    const selector = ruleSelector?.replaceAll('::before', '').replaceAll('::after', '');
    if (!selector) {
        return;
    }
    for (const root of getRuleRoots(rule)) {
        if (hasMatchingElement(root, selector)) {
            return;
        }
    }
    await new Promise<void>((resolve) => {
        const awaiter = {rule, resolve};
        if (imageSelectorQueue.has(selector)) {
            imageSelectorQueue.get(selector)!.push(awaiter);
        } else {
            imageSelectorQueue.set(selector, [awaiter]);
        }
        addSelectorAttributes(selector);
        watchForSelectorChanges();
    });
}

export function guardImageDeclaration(
    property: string,
    value: string | Promise<string | null>,
    sourceValue: string,
    rule: CSSStyleOrNestedDeclarationsRule,
): {property: string; value: string | Promise<string | null>} | null {
    if (!canPropertyLoadImage(property)) {
        return {property, value};
    }
    if (hasSubstitution(sourceValue)) {
        return property === 'background' ? {property: 'background-color', value} : null;
    }
    const guard = (value: string) => validateImages(
        value,
        (url) => getRuleAbsoluteUrl(url, rule),
        async (url) => {
            if (!canRuleOpenURL(rule, url)) {
                return false;
            }
            await waitForMatchingElement(rule);
            return await checkImageAllowed(url);
        },
    );
    return {
        property,
        value: value instanceof Promise ? value.then((result) => result && guard(result)) : guard(value),
    };
}

export function getBgImageModifier(
    value: string,
    rule: CSSStyleOrNestedDeclarationsRule,
    ignoreImageSelectors: string[],
    isCancelled: () => boolean,
    pushFilter: ((type: FilterType) => void) | null = null,
    waitForUsage: (() => Promise<void>) | null = null,
): string | CSSValueModifier | null {
    try {
        if (shouldIgnoreImage(getRuleSelectorText(rule), ignoreImageSelectors)) {
            return value;
        }

        const gradients = parseGradient(value);
        const urls = matchCSSURLs(value);

        if (urls.length === 0 && gradients.length === 0) {
            return value;
        }

        const matches: BgImageMatches[] =
            (gradients.map((i) => ({type: 'gradient', ...i})) as BgImageMatches[])
                .concat(urls.map(({text, offset}) => ({type: 'url', match: text, index: offset, offset: 0})))
                .sort((a, b) => a.index > b.index ? 1 : -1);

        const getGradientModifier = (gradient: ParsedGradient) => {
            const {typeGradient, match, hasComma} = gradient;

            const colorStopRegex = /^(from|color-stop|to)\(([^\(\)]*?,\s*)?(.*?)\)$/;

            const parts = splitCSS(match, ',').map((part) => {
                if (maskCSSStrings(part) !== part) {
                    return () => part;
                }

                let rgb = parseColorWithCache(part);
                if (rgb) {
                    return (theme: Theme) => modifyGradientColor(rgb!, theme);
                }

                const [color] = splitCSS(part, ' ');
                rgb = parseColorWithCache(color);
                if (rgb) {
                    return (theme: Theme) => `${modifyGradientColor(rgb!, theme)}${part.substring(color.length)}`;
                }

                const colorStopMatch = part.match(colorStopRegex);
                if (colorStopMatch) {
                    rgb = parseColorWithCache(colorStopMatch[3]);
                    if (rgb) {
                        return (theme: Theme) => `${colorStopMatch[1]}(${colorStopMatch[2] ? `${colorStopMatch[2]}, ` : ''}${modifyGradientColor(rgb!, theme)})`;
                    }
                }

                return () => part;
            });

            return (theme: Theme) => {
                return `${typeGradient}(${parts.map((modify) => modify(theme)).join(', ')})${hasComma ? ', ' : ''}`;
            };
        };

        const getURLModifier = (urlValue: string) => {
            if (!didTryLoadCache) {
                didTryLoadCache = true;
                readImageDetailsCache(imageDetailsCache);
            }

            let url = getCSSURLValue(urlValue);
            const isURLEmpty = url.length === 0;
            url = getRuleAbsoluteUrl(url, rule);

            return async (theme: Theme): Promise<string | null> => {
                if (isURLEmpty) {
                    return "url('')";
                }

                if (!canRuleOpenURL(rule, url)) {
                    return 'none';
                }

                await waitForMatchingElement(rule);
                if (waitForUsage && !url.startsWith('data:')) {
                    await waitForUsage();
                }

                let imageDetails: ImageDetails | null = null;
                if (imageDetailsCache.has(url)) {
                    imageDetails = imageDetailsCache.get(url)!;
                } else {
                    try {
                        if (!isBlobURLCheckResultReady()) {
                            await requestBlobURLCheck();
                        }
                        if (awaitingForImageLoading.has(url)) {
                            const awaiters = awaitingForImageLoading.get(url)!;
                            imageDetails = await new Promise<ImageDetails | null>((resolve) => awaiters.push(resolve));
                            if (!imageDetails) {
                                return null;
                            }
                        } else {
                            awaitingForImageLoading.set(url, []);
                            imageDetails = await getImageDetails(url);
                            imageDetailsCache.set(url, imageDetails);
                            if (!url.startsWith('data:')) {
                                const parsedURL = new URL(url);
                                if (parsedURL.origin === self.origin) {
                                    writeImageDetailsCache(url, imageDetails);
                                }
                            }
                            awaitingForImageLoading.get(url)!.forEach((resolve) => resolve(imageDetails));
                            awaitingForImageLoading.delete(url);
                        }
                        if (isCancelled()) {
                            return null;
                        }
                    } catch (err) {
                        logWarn(err);
                        if (awaitingForImageLoading.has(url)) {
                            awaitingForImageLoading.get(url)!.forEach((resolve) => resolve(null));
                            awaitingForImageLoading.delete(url);
                        }
                    }
                }
                if (imageDetails) {
                    const bgImageValue = getBgImageValue(imageDetails, theme);
                    if (bgImageValue) {
                        return bgImageValue;
                    }
                }
                if (url.startsWith('data:')) {
                    const blobURL = await tryConvertDataURLToBlobURL(url);
                    if (blobURL) {
                        return `url("${blobURL}")`;
                    }
                }
                if (isImageBlocked(url)) {
                    return 'none';
                }
                return `url("${escapeCSSURLValue(url)}")`;;
            };
        };

        const isSafeToInvert = () => {
            const repeat = (rule.style.backgroundRepeat || '').toLowerCase();
            const size = (rule.style.backgroundSize || '').toLowerCase();
            const isTiled = repeat.length > 0 && repeat !== 'no-repeat' && !repeat.includes('no-repeat');
            const isStretched = size.includes('cover') || size.includes('contain') || size.includes('100%');
            return !isTiled && !isStretched;
        };

        const getBgImageValue = (imageDetails: ImageDetails, theme: Theme) => {
            const {isDark, isLight, isTransparent, isLarge, solidColor, width} = imageDetails;
            let result: string | null = null;
            const logSrc = imageDetails.src.startsWith('data:') ? 'data:' : imageDetails.src;
            if (isLarge && isLight && !isTransparent && theme.mode === 1) {
                logInfo(`Hiding large light image ${logSrc}`);
                result = 'none';
            } else if (isDark && isTransparent && theme.mode === 1 && width > 2) {
                logInfo(`Inverting dark image ${logSrc}`);
                if (canFilterImage(imageDetails.src)) {
                    const inverted = getFilteredImageURL(imageDetails, {...theme, sepia: clamp(theme.sepia + 10, 0, 100)});
                    result = `url("${inverted}")`;
                } else if (isSafeToInvert()) {
                    pushFilter?.('invert');
                }
            } else if (isLight && !isTransparent && theme.mode === 1) {
                if (solidColor) {
                    logInfo(`Replacing image with a solid color ${logSrc}`);
                    const sourceColor = canFilterImage(imageDetails.src) ? solidColor : {r: 255, g: 255, b: 255, a: 1};
                    const darkColor = modifyBackgroundColor(sourceColor, theme, false);
                    const solid = getSolidColorImageURL(imageDetails, darkColor);
                    result = `url("${solid}")`;
                } else if (canFilterImage(imageDetails.src)) {
                    logInfo(`Inverting light image ${logSrc}`);
                    const inverted = getFilteredImageURL(imageDetails, theme);
                    result = `url("${inverted}")`;
                } else if (isSafeToInvert()) {
                    pushFilter?.('invert');
                }
            } else if (theme.mode === 0 && isLight && imageDetails.dataURL) {
                logInfo(`Applying filter to image ${logSrc}`);
                if (canFilterImage(imageDetails.src)) {
                    const filtered = getFilteredImageURL(imageDetails, {...theme, brightness: clamp(theme.brightness - 10, 5, 200), sepia: clamp(theme.sepia + 10, 0, 100)});
                    result = `url("${filtered}")`;
                } else {
                    pushFilter?.('dim');
                }
            } else {
                if (theme.mode === 1 && !canFilterImage(imageDetails.src)) {
                    pushFilter?.('none');
                }
                logInfo(`Not modifying the image ${logSrc}`);
            }
            return result;
        };

        const modifiers: Array<CSSValueModifier | null> = [];

        let matchIndex = 0;
        let prevHasComma = false;
        matches.forEach(({type, match, index, typeGradient, hasComma, offset}, i) => {
            const matchStart = index;
            const prefixStart = matchIndex;
            const matchEnd = matchStart + match.length + offset;
            matchIndex = matchEnd;

            // Make sure we still push all the unrelated content between gradients and URLs.
            if (prefixStart !== matchStart) {
                if (prevHasComma) {
                    modifiers.push(() => {
                        let betweenValue = value.substring(prefixStart, matchStart);
                        if (betweenValue[0] === ',') {
                            betweenValue = betweenValue.substring(1);
                        }
                        return betweenValue;
                    });
                } else {
                    modifiers.push(() => value.substring(prefixStart, matchStart));
                }
            }
            prevHasComma = hasComma || false;

            if (type === 'url') {
                modifiers.push(getURLModifier(match));
            } else if (type === 'gradient') {
                modifiers.push(getGradientModifier({match, index, typeGradient: typeGradient as string, hasComma: hasComma || false, offset}));
            }

            if (i === matches.length - 1) {
                modifiers.push(() => value.substring(matchEnd));
            }
        });

        return (theme: Theme) => {
            const results = modifiers.filter(Boolean).map((modify) => modify!(theme));
            if (results.some((r) => r instanceof Promise)) {
                return Promise.all(results).then((asyncResults) => {
                    return joinCSSTokens(asyncResults.filter((r) => r != null));
                });
            }
            // Strip `, initial` suffix. This is some weird computed value by the browser
            const combinedResult = joinCSSTokens(results as string[]);
            if (combinedResult.endsWith(', initial')) {
                return combinedResult.slice(0, -9);
            }
            return combinedResult;
        };
    } catch (err) {
        logWarn(`Unable to parse gradient ${value}`, err);
        return null;
    }
}

export function getShadowModifierWithInfo(value: string): CSSValueModifierWithInfo | null {
    try {
        let index = 0;
        const colorMatches = getMatches(/(^|\s)(?!calc)([a-z]+\(.+?\)|#[0-9a-f]+|[a-z]+)(.*?(inset|outset)?($|,))/igs, value, 2);
        let notParsed = 0;
        const modifiers = colorMatches.map((match, i) => {
            const prefixIndex = index;
            const matchIndex = value.indexOf(match, index);
            const matchEnd = matchIndex + match.length;
            index = matchEnd;
            const rgb = parseColorWithCache(match);
            if (!rgb) {
                notParsed++;
                return () => value.substring(prefixIndex, matchEnd);
            }
            return (theme: Theme) => `${value.substring(prefixIndex, matchIndex)}${modifyShadowColor(rgb, theme)}${i === colorMatches.length - 1 ? value.substring(matchEnd) : ''}`;
        });

        return (theme: Theme) => {
            const modified = modifiers.map((modify) => modify(theme)).join('');
            return {
                matchesLength: colorMatches.length,
                unparsableMatchesLength: notParsed,
                result: modified,
            };
        };
    } catch (err) {
        logWarn(`Unable to parse shadow ${value}`, err);
        return null;
    }
}

export function getShadowModifier(value: string): CSSValueModifier | null {
    const shadowModifier = getShadowModifierWithInfo(value);
    if (!shadowModifier) {
        return null;
    }
    return (theme: Theme) => shadowModifier(theme).result;
}

export function getScrollbarColorModifier(value: string): string | CSSValueModifier | null {
    const colorsMatch = value.match(/^\s*([a-z]+(\(.*\))?)\s+([a-z]+(\(.*\))?)\s*$/);
    if (!colorsMatch) {
        return value;
    }

    const thumb = parseColorWithCache(colorsMatch[1]);
    const track = parseColorWithCache(colorsMatch[3]);
    if (!thumb || !track) {
        logWarn("Couldn't parse color", ...([thumb, track].filter((c) => !c)));
        return null;
    }

    return (theme) => `${modifyForegroundColor(thumb, theme)} ${modifyBackgroundColor(track, theme)}`;
}

export function getColorSchemeModifier(): CSSValueModifier {
    return (theme: Theme) => theme.mode === 0 ? 'dark light' : 'dark';
}

function getVariableModifier(
    variablesStore: VariablesStore,
    prop: string,
    value: string,
    rule: CSSStyleOrNestedDeclarationsRule,
    ignoredImgSelectors: string[],
    isCancelled: () => boolean,
): CSSVariableModifier {
    return variablesStore.getModifierForVariable({
        varName: prop,
        sourceValue: value,
        rule,
        ignoredImgSelectors,
        isCancelled,
    });
}

function getVariableDependantModifier(
    variablesStore: VariablesStore,
    prop: string,
    value: string,
    rule: CSSStyleOrNestedDeclarationsRule,
) {
    return variablesStore.getModifierForVarDependant(prop, value, rule);
}

export function cleanModificationCache(): void {
    clearColorModificationCache();
    imageDetailsCache.clear();
    cleanImageProcessingCache();
    awaitingForImageLoading.clear();
    imageSelectorQueue.clear();
    classObserver?.disconnect();
    classObserver = null;
    observedAttributes.clear();
    observedAttributes.add('class');
}

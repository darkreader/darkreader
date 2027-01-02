import type {Theme} from '../../definitions';
import {forEach} from '../../utils/array';
import {closeCSS, cssStringRegex, maskCSSStrings, removeCSSComments} from '../../utils/css-text/css-text';
import {loadAsText} from '../../utils/network';
import {isShadowDomSupported, isSafari, isFirefox} from '../../utils/platform';
import {getParenthesesRange} from '../../utils/text';
import {canOpenFromStyle, getAbsoluteURL, isRelativeHrefOnAbsolutePath} from '../../utils/url';
import {readCSSFetchCache, writeCSSFetchCache} from '../cache';
import {watchForNodePosition, removeNode, iterateShadowHosts, addReadyStateCompleteListener, areListenersAlive} from '../utils/dom';
import {logInfo, logWarn} from '../utils/log';

import {replaceCSSRelativeURLsWithAbsolute, getCSSURLValue, getCSSImports, getCSSURLs, getCSSBaseBath, ignoredMedia, isImportRule} from './css-rules';
import {getStyleInjectionMode, injectStyleAway} from './injection';
import {bgFetch, checkCSSLoading, readBgCache} from './network';
import {defineCopiedSheetOwner} from './style-scope';
import {createStyleSheetModifier} from './stylesheet-modifier';
import {createSheetWatcher} from './watch/sheet-changes';

import {prepareExtendedOverrideSheet, removeExtendedOverrideSheet} from '@plus/dynamic/inject';

declare const __FIREFOX_MV2__: boolean;
declare const __PLUS__: boolean;
declare const __THUNDERBIRD__: boolean;

declare global {
    interface Document {
        adoptedStyleSheets: CSSStyleSheet[];
    }
    interface ShadowRoot {
        adoptedStyleSheets: CSSStyleSheet[];
    }
}

export type StyleElement = HTMLLinkElement | HTMLStyleElement;

export type detailsArgument = {secondRound: boolean};
export interface StyleManager {
    details(options: detailsArgument): {rules: CSSRuleList} | null;
    render(theme: Theme, ignoreImageAnalysis: string[]): void;
    pause(): void;
    destroy(): void;
    watch(): void;
    restore(): void;
}

export const STYLE_SELECTOR = 'style, link[rel*="stylesheet" i]:not([disabled])';

let ignoredCSSURLPatterns: string[] = [];

export function setIgnoredCSSURLs(patterns: string[]): void {
    ignoredCSSURLPatterns = patterns || [];
}

// shouldIgnoreCSSURL checks if a stylesheet URL matches any ignored pattern
function shouldIgnoreCSSURL(url: string): boolean {
    if (!url || ignoredCSSURLPatterns.length === 0) {
        return false;
    }
    for (const pattern of ignoredCSSURLPatterns) {
        if (pattern.startsWith('^')) {
            // Prefix match
            if (url.startsWith(pattern.slice(1))) {
                return true;
            }
        } else if (pattern.endsWith('$')) {
            // Suffix match
            if (url.endsWith(pattern.slice(0, -1))) {
                return true;
            }
        } else if (url.includes(pattern)) {
            // Contains match
            return true;
        }
    }
    return false;
}

const hostsBreakingOnSVGStyleOverride = [
    'account.containerstore.com',
    'containerstore.com',
    'www.onet.pl',
];

function isStyleSheetRel(rel: string): boolean {
    return rel.toLowerCase().split(/[ \t\n\r\f]+/).includes('stylesheet');
}

export function shouldManageStyle(element: Node | null): boolean {
    return (
        (
            (element instanceof HTMLStyleElement) ||
            (element instanceof SVGStyleElement && !hostsBreakingOnSVGStyleOverride.includes(location.hostname)) ||
            (
                element instanceof HTMLLinkElement &&
                isStyleSheetRel(element.rel) &&
                Boolean(element.getAttribute('href')?.trim()) &&
                !element.disabled &&
                (isFirefox ? !element.href.startsWith('moz-extension://') : true) &&
                !shouldIgnoreCSSURL(element.href)
            )
        ) &&
        !element.classList.contains('darkreader') &&
        !ignoredMedia.includes(element.media.toLowerCase()) &&
        !element.classList.contains('stylus')
    );
}

export function getManageableStyles(node: Node | null, results: StyleElement[] = [], deep = true): StyleElement[] {
    if (shouldManageStyle(node)) {
        results.push(node as StyleElement);
    } else if (node instanceof Element || (isShadowDomSupported && node instanceof ShadowRoot) || node === document) {
        forEach(
            (node as Element).querySelectorAll(STYLE_SELECTOR) as NodeListOf<StyleElement>,
            (style: StyleElement) => getManageableStyles(style, results, false),
        );
        if (
            deep && (
                (node as Element).children?.length > 0 ||
                (node as Element).shadowRoot
            )
        ) {
            iterateShadowHosts(node, (host) => getManageableStyles(host.shadowRoot, results, false));
        }
    }
    return results;
}

const syncStyleSet = new WeakSet<HTMLStyleElement | SVGStyleElement>();
const corsCopies = new WeakMap<StyleElement, CSSStyleSheet>();
const corsCopiesTextLengths = new WeakMap<StyleElement, number>();

let loadingLinkCounter = 0;
const rejectorsForLoadingLinks = new Map<number, (reason?: any) => void>();

export function cleanLoadingLinks(): void {
    rejectorsForLoadingLinks.clear();
}

export function manageStyle(element: StyleElement, {update, loadingStart, loadingEnd}: {update: () => void; loadingStart: () => void; loadingEnd: () => void}): StyleManager {
    const inMode = getStyleInjectionMode();

    let syncStyle: HTMLStyleElement | SVGStyleElement | null = null;

    let outdatedStyle: Element | null = null;

    if (inMode === 'next') {
        let next: Element | null = element;
        while ((next = next.nextElementSibling) && next.matches('.darkreader')) {
            const isStyle = next instanceof HTMLStyleElement || next instanceof SVGStyleElement;
            if (isStyle && next.matches('.darkreader--sync') && !syncStyleSet.has(next as HTMLStyleElement)) {
                outdatedStyle = next;
                break;
            }
        }
    }

    let syncStylePositionWatcher: ReturnType<typeof watchForNodePosition> | null = null;

    let cancelAsyncOperations = false;
    let isOverrideEmpty = true;
    const isAsyncCancelled = () => cancelAsyncOperations;

    const sheetModifier = createStyleSheetModifier();
    let isSyncStylePrivileged = false;

    const observer = new MutationObserver((mutations) => {
        if (mutations.some((m) => m.type === 'characterData') && containsCSSImport()) {
            // Sometimes when <style> element text is too long, it
            // may still be loading and contain @import later.
            if (element.sheet) {
                const cssText = (element.textContent ?? '').trim();
                createOrUpdateCORSCopy(cssText, getCSSBaseBath(element.baseURI)).then(update);
            } else {
                waitForStyleLoad();
            }
        } else {
            update();
        }
    });
    const observerOptions: MutationObserverInit = {attributes: true, childList: true, subtree: true, characterData: true};

    function waitForStyleLoad() {
        element.addEventListener('load', onStyleLoad);
        element.addEventListener('error', onStyleLoad);
    }

    function stopWaitingForStyleLoad() {
        element.removeEventListener('load', onStyleLoad);
        element.removeEventListener('error', onStyleLoad);
    }

    function onStyleLoad() {
        stopWaitingForStyleLoad();
        if (element.sheet && containsCSSImport()) {
            const cssText = element.textContent!.trim();
            createOrUpdateCORSCopy(cssText, getCSSBaseBath(element.baseURI)).then(update);
        }
    }

    function containsCSSImport() {
        if (!(element instanceof HTMLStyleElement)) {
            return false;
        }
        const cssText = removeCSSComments(element.textContent ?? '').trim();
        return getCSSImports(cssText).length > 0;
    }

    // It loops trough the cssRules and check for CSSImportRule and their `href`.
    // If the `href` isn't local and doesn't start with the same-origin.
    // We can be ensure that's a cross-origin import
    // And should add a cors-sheet to this element.
    function hasImports(cssRules: CSSRuleList | null, checkCrossOrigin: boolean) {
        let result = false;
        if (cssRules) {
            let rule: CSSRule;
            cssRulesLoop:
            for (let i = 0, len = cssRules.length; i < len; i++) {
                rule = cssRules[i];
                if ((rule as CSSImportRule).href) {
                    if (checkCrossOrigin) {
                        if (!(rule as CSSImportRule).href.startsWith('https://fonts.googleapis.com/') &&
                            (rule as CSSImportRule).href.startsWith('http') &&
                            !(rule as CSSImportRule).href.startsWith(location.origin)) {
                            result = true;
                            break cssRulesLoop;
                        }
                    } else {
                        result = true;
                        break cssRulesLoop;
                    }
                }
            }
        }
        return result;
    }

    function getRulesSync(): CSSRuleList | null {
        if (corsCopies.has(element)) {
            logInfo('[getRulesSync] Using cors-copy.');
            return corsCopies.get(element)!.cssRules;
        }
        if (containsCSSImport()) {
            logInfo('[getRulesSync] CSSImport detected.');
            return null;
        }

        const cssRules = safeGetSheetRules();
        if (
            element instanceof HTMLLinkElement &&
            !isRelativeHrefOnAbsolutePath(element.href) &&
            hasImports(cssRules, false)
        ) {
            logInfo('[getRulesSync] CSSImportRule detected on non-local href.');
            return null;
        }

        if (hasImports(cssRules, true)) {
            logInfo('[getRulesSync] Cross-Origin CSSImportRule detected.');
            return null;
        }

        logInfo('[getRulesSync] Using cssRules.');
        !cssRules && logWarn('[getRulesSync] cssRules is null, trying again.');
        return cssRules;
    }

    function insertStyle() {
        if (inMode === 'next') {
            if (element.nextSibling !== syncStyle) {
                element.parentNode!.insertBefore(syncStyle!, element.nextSibling);
            }
        } else if (inMode === 'away') {
            injectStyleAway(syncStyle!);
        }
    }

    function createSyncStyle() {
        syncStyle = element instanceof SVGStyleElement ?
            document.createElementNS('http://www.w3.org/2000/svg', 'style') :
            document.createElement('style');
        syncStyle.classList.add('darkreader');
        syncStyle.classList.add('darkreader--sync');
        syncStyle.media = 'screen';
        if (element.title) {
            syncStyle.title = element.title;
        }
        syncStyleSet.add(syncStyle);
    }

    let isLoadingRules = false;
    let wasLoadingError = false;
    const loadingLinkId = ++loadingLinkCounter;

    async function getRulesAsync(): Promise<CSSRuleList | null> {
        let cssText: string;
        let cssBasePath: string;

        if (element instanceof HTMLLinkElement) {
            let isLoaded = false;
            let [cssRules, accessError] = getRulesOrError();
            if (accessError) {
                logWarn(accessError);
            }

            if (
                (isSafari && !element.sheet) ||
                (!isSafari && !cssRules && !accessError) ||
                isStillLoadingError(accessError!)
            ) {
                try {
                    logInfo(`Linkelement ${loadingLinkId} is not loaded yet and thus will be await for`, element);
                    const {href} = element;
                    const isTrusted = await linkLoading(element, loadingLinkId);
                    isLoaded = isTrusted && element.href === href;
                } catch (err) {
                    // NOTE: Some @import resources can fail,
                    // but the style sheet can still be valid.
                    // There's no way to get the actual error.
                    logWarn(err);
                    wasLoadingError = true;
                }
                if (cancelAsyncOperations) {
                    return null;
                }

                [cssRules, accessError] = getRulesOrError();
                if (accessError) {
                    // CORS error, cssRules are not accessible
                    // for cross-origin resources
                    logWarn(accessError);
                }
            }

            if (cssRules) {
                if (!hasImports(cssRules, false)) {
                    return cssRules;
                }
            } else if (element.integrity || !element.sheet) {
                return null;
            }

            const sheetURL = element.sheet?.href || element.href;
            if (cssRules && element.integrity) {
                cssText = Array.from(cssRules).map((rule) => rule.cssText).join('\n');
            } else {
                try {
                    cssText = await loadLinkText(sheetURL, isLoaded, element.referrerPolicy === 'no-referrer');
                } catch (err) {
                    logWarn(err);
                    cssText = '';
                }
            }
            cssBasePath = getCSSBaseBath(sheetURL);
            if (cancelAsyncOperations) {
                return null;
            }
        } else if (containsCSSImport()) {
            if (!element.sheet) {
                waitForStyleLoad();
                return null;
            }
            cssText = element.textContent!.trim();
            cssBasePath = getCSSBaseBath(element.baseURI);
        } else {
            return null;
        }

        await createOrUpdateCORSCopy(cssText, cssBasePath);
        if (corsCopies.has(element)) {
            return corsCopies.get(element)!.cssRules;
        }

        return null;
    }

    async function createOrUpdateCORSCopy(cssText: string, cssBasePath: string) {
        const styleURL = element instanceof HTMLLinkElement ? (element.sheet?.href || element.href) : location.href;
        if (cssText) {
            // Sometimes cross-origin stylesheets are protected from direct access
            // so need to load CSS text and insert it into style element
            try {
                const fullCSSText = await replaceCSSImports(cssText, cssBasePath, styleURL, element.sheet);
                if (corsCopies.has(element)) {
                    if ((corsCopiesTextLengths.get(element) ?? 0) < fullCSSText.length) {
                        corsCopies.get(element)!.replaceSync(fullCSSText);
                        corsCopiesTextLengths.set(element, fullCSSText.length);
                    }
                } else {
                    const corsCopy = new CSSStyleSheet();
                    corsCopy.replaceSync(fullCSSText);
                    corsCopies.set(element, corsCopy);
                    defineCopiedSheetOwner(corsCopy, element);
                }
            } catch (err) {
                logWarn(err);
            }
        }
    }

    function details(options: detailsArgument) {
        const rules = getRulesSync();
        if (!rules) {
            // secondRound is only true after it's
            // has gone trough `details()` & `getRulesAsync` already
            // So that means that `getRulesSync` shouldn't fail.
            // However as a fail-safe to prevent loops, we should
            // return null here and not continue to `getRulesAsync`
            if (options.secondRound) {
                logWarn('Detected dead-lock at details(), returning early to prevent it.');
                return null;
            }
            if (isLoadingRules || wasLoadingError) {
                return null;
            }
            isLoadingRules = true;
            loadingStart();
            getRulesAsync().then((results) => {
                isLoadingRules = false;
                loadingEnd();
                if (results) {
                    update();
                }
            }).catch((err) => {
                logWarn(err);
                isLoadingRules = false;
                loadingEnd();
            });
            return null;
        }
        return {rules};
    }

    let forceRenderStyle = false;

    function render(theme: Theme, ignoreImageAnalysis: string[]) {
        const rules = getRulesSync();
        if (!rules) {
            return;
        }

        cancelAsyncOperations = false;

        function removeCSSRulesFromSheet(sheet: CSSStyleSheet) {
            if (!sheet) {
                return;
            }
            for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
                sheet.deleteRule(i);
            }
        }

        function prepareOverridesSheet(): CSSStyleSheet {
            if (__PLUS__) {
                return prepareExtendedOverrideSheet(element);
            }

            if (!syncStyle) {
                createSyncStyle();
                isSyncStylePrivileged = false;
                removeNode(outdatedStyle);
                outdatedStyle = null;
            }

            syncStylePositionWatcher && syncStylePositionWatcher.stop();
            insertStyle();

            // Firefox issue: Some websites get CSP warning,
            // when `textContent` is not set (e.g. pypi.org).
            // But for other websites (e.g. facebook.com)
            // some images disappear when `textContent`
            // is initially set to an empty string.
            if (syncStyle!.sheet == null) {
                syncStyle!.textContent = '';
                isSyncStylePrivileged = true;
            }

            const sheet = syncStyle!.sheet;

            removeCSSRulesFromSheet(sheet!);

            if (syncStylePositionWatcher) {
                syncStylePositionWatcher.run();
            } else if (inMode === 'next') {
                syncStylePositionWatcher = watchForNodePosition(syncStyle!, 'prev-sibling', () => {
                    forceRenderStyle = true;
                    buildOverrides();
                });
            }

            return syncStyle!.sheet!;
        }

        function buildOverrides() {
            const force = forceRenderStyle;
            forceRenderStyle = false;
            sheetModifier.modifySheet({
                prepareSheet: prepareOverridesSheet,
                sourceCSSRules: rules!,
                theme,
                ignoreImageAnalysis,
                force,
                isAsyncCancelled,
                isSheetPrivileged: () => isSyncStylePrivileged,
            });
            isOverrideEmpty = __PLUS__ ? false : (!syncStyle!.sheet || syncStyle!.sheet!.cssRules.length === 0);
            if (sheetModifier.shouldRebuildStyle()) {
                // "update" function schedules rebuilding the style
                // ideally to wait for link loading, because some sites put links any time,
                // but it can be complicated, so waiting for document completion can do the trick
                addReadyStateCompleteListener(() => update());
            }
        }

        buildOverrides();
    }

    function getRulesOrError(): [CSSRuleList | null, Error | null] {
        try {
            if (element.sheet == null) {
                return [null, null];
            }
            return [element.sheet.cssRules, null];
        } catch (err: any) {
            return [null, err];
        }
    }

    // NOTE: In Firefox, when link is loading,
    // `sheet` property is not null,
    // but `cssRules` access error is thrown
    function isStillLoadingError(error: Error) {
        return error && error.message && error.message.includes('loading');
    }

    // Seems like Firefox bug: silent exception is produced
    // without any notice, when accessing <style> CSS rules
    function safeGetSheetRules() {
        const [cssRules, err] = getRulesOrError();
        if (err) {
            logWarn(err);
            return null;
        }
        return cssRules;
    }

    const sheetChangeWatcher = createSheetWatcher(element, safeGetSheetRules, update, isAsyncCancelled);

    function pause() {
        observer.disconnect();
        stopWaitingForStyleLoad();
        cancelAsyncOperations = true;
        syncStylePositionWatcher && syncStylePositionWatcher.stop();
        sheetChangeWatcher.stop();
    }

    function destroy() {
        pause();
        corsCopies.delete(element);
        removeNode(syncStyle);
        removeNode(outdatedStyle);
        loadingEnd();
        if (rejectorsForLoadingLinks.has(loadingLinkId)) {
            const reject = rejectorsForLoadingLinks.get(loadingLinkId);
            rejectorsForLoadingLinks.delete(loadingLinkId);
            reject && reject();
        }
        if (__PLUS__) {
            removeExtendedOverrideSheet(element);
        }
    }

    function watch() {
        observer.observe(element, observerOptions);
        if (element instanceof HTMLStyleElement) {
            sheetChangeWatcher.start();
        }
    }

    const maxMoveCount = 10;
    let moveCount = 0;

    function restore() {
        if (!syncStyle) {
            return;
        }

        moveCount++;
        if (moveCount > maxMoveCount) {
            logWarn('Style sheet was moved multiple times', element);
            return;
        }

        logWarn('Restore style', syncStyle, element);
        insertStyle();
        syncStylePositionWatcher && syncStylePositionWatcher.skip();
        if (!isOverrideEmpty) {
            forceRenderStyle = true;
            update();
        }
    }

    return {
        details,
        render,
        pause,
        destroy,
        watch,
        restore,
    };
}

async function linkLoading(link: HTMLLinkElement, loadingId: number) {
    return new Promise<boolean>((resolve, reject) => {
        const cleanUp = () => {
            link.removeEventListener('load', onLoad);
            link.removeEventListener('error', onError);
            rejectorsForLoadingLinks.delete(loadingId);
        };

        const onLoad = (e: Event) => {
            cleanUp();
            logInfo(`Linkelement ${loadingId} has been loaded`);
            resolve(e.isTrusted);
        };

        const onError = () => {
            cleanUp();
            reject(`Linkelement ${loadingId} couldn't be loaded. ${link.href}`);
        };

        rejectorsForLoadingLinks.set(loadingId, () => {
            cleanUp();
            reject();
        });
        link.addEventListener('load', onLoad, {passive: true});
        link.addEventListener('error', onError, {passive: true});
        if (!link.href) {
            onError();
        }
    });
}

const importStringRegex = new RegExp(`^@import(?:\\s|/\\*\\*/)*(${cssStringRegex.source})`, 'i');
const importSourceRegex = new RegExp(`${cssStringRegex.source}|url\\((?:\\\\[\\s\\S]|[^)\\\\])*\\)`, 'gi');

function getCSSImportURL(importDeclaration: string) {
    const stringMatch = importDeclaration.match(importStringRegex);
    if (stringMatch) {
        return getCSSURLValue(stringMatch[1]);
    }
    const [cssURL] = getCSSURLs(importDeclaration);
    return cssURL ? getCSSURLValue(cssURL) : '';
}

function isCSSImportSupported(importDeclaration: string): boolean {
    const masked = maskCSSStrings(importDeclaration);
    if (importDeclaration.replace(importSourceRegex, '').includes('\\')) {
        return false;
    }
    const match = masked.match(/(?:^|[^\w\-])supports\(/i);
    if (!match) {
        return true;
    }
    const range = getParenthesesRange(masked, match.index! + match[0].length - 1);
    return Boolean(range) && CSS.supports(importDeclaration.substring(range!.start + 1, range!.end - 1));
}

const blockedUrls = new Set<string>();

window.addEventListener('securitypolicyviolation', (e) => {
    if (e.isTrusted && e.disposition === 'enforce' && e.effectiveDirective.startsWith('style-src')) {
        blockedUrls.add(e.blockedURI);
    }
}, true);

function throwIfBlocked(url: string) {
    const parsedURL = new URL(url);
    const {protocol} = parsedURL;
    parsedURL.username = '';
    parsedURL.password = '';
    const blockedUrl = protocol.startsWith('http') ? parsedURL.href.split('#')[0] : protocol.slice(0, -1);
    if (blockedUrls.has(blockedUrl)) {
        throw new Error(`Link loading blocked ${url}`);
    }
}

const wasInjectedEarly = !document.head;

function canTrustReports() {
    return wasInjectedEarly && areListenersAlive();
}

function hasLoadedImport(sheet: CSSStyleSheet | null, url: string): boolean {
    try {
        return Array.from(sheet?.cssRules ?? []).some((rule) => {
            const importedSheet = isImportRule(rule) ? rule.styleSheet : null;
            return importedSheet && (importedSheet.href?.split('#')[0] === url.split('#')[0] || hasLoadedImport(importedSheet, url));
        });
    } catch (err) {
        return false;
    }
}

async function loadLinkText(url: string, isLoaded: boolean, noReferrer: boolean) {
    throwIfBlocked(url);
    if (!isLoaded && !canTrustReports() && await checkCSSLoading(url) !== 'loaded') {
        throw new Error(`Link loading blocked ${url}`);
    }
    return await loadText(url, isLoaded, noReferrer);
}

async function loadImportText(url: string, sheet: CSSStyleSheet | null) {
    throwIfBlocked(url);
    const result = await checkCSSLoading(url);
    const canLoad = result === 'loaded' || (result === 'unavailable' && canTrustReports() && hasLoadedImport(sheet, url));
    if (!canLoad) {
        throw new Error(`Import loading blocked ${url}`);
    }
    return await loadText(url, result === 'loaded');
}

async function loadText(url: string, isLoaded: boolean, noReferrer = false) {
    throwIfBlocked(url);
    const text = await loadTextUnchecked(url, isLoaded, noReferrer);
    throwIfBlocked(url);
    return text;
}

async function loadTextUnchecked(url: string, isLoaded: boolean, noReferrer: boolean) {
    if (url.startsWith('data:')) {
        return await (await fetch(url)).text();
    }

    const cache = readCSSFetchCache(url);
    if (cache) {
        return cache;
    }

    const parsedURL = new URL(url);
    let text: string;
    const origin = self.origin;
    if (parsedURL.origin === origin) {
        const forceCache = !chrome?.extension?.inIncognitoContext;
        text = await loadAsText(url, 'text/css', origin, forceCache);
    } else {
        const request = {url, responseType: 'text', mimeType: 'text/css', origin, noReferrer} as const;
        let cached: string | null = null;
        if (!isLoaded) {
            const cacheReading = readBgCache(request);
            await new Promise((resolve) => setTimeout(resolve));
            throwIfBlocked(url);
            cached = await cacheReading;
        }
        text = cached ?? await bgFetch(request);
    }
    if (!__FIREFOX_MV2__ && !__THUNDERBIRD__ && parsedURL.origin === origin) {
        writeCSSFetchCache(url, text);
    }
    return text;
}

const MAX_CSS_IMPORT_DEPTH = 32;

// Browsers ignore imports placed after other rules or inside of them
const beforeImportRegex = /^(?:[ \t\n\r\f]|<!--|-->|@charset\s+"[^"]*"\s*;|@layer[ \t\n\r\f](?:\\[^\n\r\f]|[^;{}()[\]"'\\])*;)*$/i;

async function replaceCSSImports(
    cssText: string,
    basePath: string,
    styleURL: string,
    sheet: CSSStyleSheet | null,
    cache = new Map<string, string>(),
    depth = 0
) {
    if (depth > MAX_CSS_IMPORT_DEPTH) {
        return '';
    }

    cssText = removeCSSComments(cssText);
    cssText = replaceCSSRelativeURLsWithAbsolute(cssText, basePath, styleURL);

    const importMatches = getCSSImports(cssText);
    let prev: {text: string; offset: number} | null = null;
    let diff = 0;
    for (const match of importMatches) {
        let importedCSS: string;
        const prevImportEnd = prev ? (prev.offset + prev.text.length) : 0;
        const textBefore = cssText.substring(prevImportEnd + diff, match.offset + diff);
        if (!beforeImportRegex.test(textBefore) || match.text.endsWith('}')) {
            break;
        } else {
            const importURL = getCSSImportURL(match.text);
            const absoluteURL = getAbsoluteURL(basePath, importURL);
            if (!importURL || !isCSSImportSupported(match.text) || !canOpenFromStyle(absoluteURL, styleURL)) {
                importedCSS = '';
            } else if (cache.has(absoluteURL)) {
                importedCSS = cache.get(absoluteURL)!;
            } else {
                try {
                    importedCSS = await loadImportText(absoluteURL, sheet);
                    cache.set(absoluteURL, '');
                    importedCSS = await replaceCSSImports(
                        importedCSS,
                        getCSSBaseBath(absoluteURL),
                        absoluteURL,
                        sheet,
                        cache,
                        depth + 1
                    );
                    cache.set(absoluteURL, importedCSS);
                } catch (err) {
                    logWarn(err);
                    importedCSS = '';
                }
            }
        }
        cssText = (
            cssText.substring(0, match.offset + diff) +
            importedCSS +
            cssText.substring(match.offset + match.text.length + diff)
        );
        diff += importedCSS.length - match.text.length;
        prev = match;
    }

    if (depth > 0) {
        return closeCSS(cssText);
    }
    return cssText.trim();
}

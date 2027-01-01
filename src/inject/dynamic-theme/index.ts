import type {Theme, DynamicThemeFix} from '../../definitions';
import {getCSSFilterValue} from '../../generators/css-filter';
import {createTextStyle} from '../../generators/text-style';
import {forEach, push, toArray} from '../../utils/array';
import {clearColorCache, getSRGBLightness, parseColorWithCache} from '../../utils/color';
import {clamp} from '../../utils/math';
import {isChromium, isEdge, isFirefox, isMobile, isLayerRuleSupported} from '../../utils/platform';
import {throttle} from '../../utils/throttle';
import {generateUID} from '../../utils/uid';
import {parsedURLCache} from '../../utils/url';
import {setDocumentVisibilityListener, documentIsVisible, removeDocumentVisibilityListener} from '../../utils/visibility';
import {removeNode, watchForNodePosition, iterateShadowHosts, isDOMReady, removeDOMReadyListener, cleanReadyStateCompleteListeners, addDOMReadyListener, setIsDOMReady} from '../utils/dom';
import {calculateLayout} from '../utils/layout';
import {logInfo, logWarn} from '../utils/log';

import type {AdoptedStyleSheetManager} from './adopted-style-manger';
import {createAdoptedStyleSheetOverride, canHaveAdoptedStyleSheets, getAdoptedSheets} from './adopted-style-manger';
import {combineFixes, findRelevantFix} from './fixes';
import {getStyleInjectionMode, injectStyleAway, removeStyleContainer} from './injection';
import {overrideInlineStyle, getInlineImageRules, getInlineOverrideStyle, watchForInlineStyles, stopWatchingForInlineStyles, INLINE_STYLE_SELECTOR} from './inline-style';
import {changeMetaThemeColorWhenAvailable, restoreMetaThemeColor} from './meta-theme-color';
import {modifyBackgroundColor, modifyBorderColor, modifyForegroundColor} from './modify-colors';
import {getModifiedUserAgentStyle, getModifiedFallbackStyle, cleanModificationCache, getSelectionColor, setFilterSelectorHandler} from './modify-css';
import {addPageFontStyle} from './network';
import {getPageImageRules, removePageImages} from './override-images';
import {clearColorPalette, getColorPalette, registerVariablesSheet, releaseVariablesSheet} from './palette';
import {cleanFilterSelectors, addFilterSelector, getFilterSelectors, removeUnexpectedFilterRules} from './selectors';
import type {FilterSelectorsCollection} from './selectors';
import type {StyleElement, StyleManager} from './style-manager';
import {manageStyle, getManageableStyles, cleanLoadingLinks, setIgnoredCSSURLs} from './style-manager';
import {injectProxy} from './stylesheet-proxy';
import type {StyleSource} from './style-scope';
import {variablesStore} from './variables';
import {watchForStyleChanges, stopWatchingForStyleChanges} from './watch';

export {createFallbackFactory} from './modify-css';

import {createExtendedStaticStyleInjector, removeExtendedFallback, removeExtendedStaticOverrides, reuseStaticStyleOverrides, updateExtendedInversionStyle, updateExtendedStaticStyle} from '@plus/dynamic/inject';

declare const __TEST__: boolean;
declare const __CHROMIUM_MV3__: boolean;
declare const __FIREFOX_MV2__: boolean;
declare const __THUNDERBIRD__: boolean;
declare const __PLUS__: boolean;
const INSTANCE_ID = generateUID();
const styleManagers = new Map<StyleElement, StyleManager>();
const adoptedStyleManagers: AdoptedStyleSheetManager[] = [];
let theme: Theme | null = null;
let fixes: Partial<DynamicThemeFix> | null = null;
let isIFrame: boolean | null = null;
let ignoredImageAnalysisSelectors: string[] = [];
let ignoredInlineSelectors: string[] = [];

let staticStyleMap = new WeakMap<ParentNode, Map<string, HTMLStyleElement>>();

function createOrUpdateStyle(className: string, root: ParentNode = document.head || document): HTMLStyleElement {
    let element: HTMLStyleElement | null = root.querySelector(`.${className}`);
    if (!staticStyleMap.has(root)) {
        staticStyleMap.set(root, new Map());
    }
    const classMap = staticStyleMap.get(root)!;
    if (element) {
        classMap.set(className, element);
    } else if (classMap.has(className)) {
        element = classMap.get(className)!;
    } else {
        element = document.createElement('style');
        element.classList.add('darkreader');
        element.classList.add(className);
        element.media = 'screen';
        element.textContent = '';
        classMap.set(className, element);
    }
    return element;
}

/**
 * Note: This function is used only with MV2.
 */
function createOrUpdateScript(className: string, root: ParentNode = document.head || document): HTMLScriptElement {
    let element: HTMLScriptElement | null = root.querySelector(`.${className}`);
    if (!element) {
        element = document.createElement('script');
        element.classList.add('darkreader');
        element.classList.add(className);
    }
    return element;
}

const nodePositionWatchers = new Map<string, ReturnType<typeof watchForNodePosition>>();

function setupNodePositionWatcher(node: Node, alias: string, callback?: () => void) {
    nodePositionWatchers.has(alias) && nodePositionWatchers.get(alias)!.stop();
    nodePositionWatchers.set(alias, watchForNodePosition(node, 'head', callback));
}

function stopStylePositionWatchers() {
    forEach(nodePositionWatchers.values(), (watcher) => watcher.stop());
    nodePositionWatchers.clear();
}

interface StaticStyleInjector {
    begin(): void;
    inject(id: string, text: string, position: 'beginning' | 'ending', callback?: () => void): CSSStyleSheet;
}

abstract class StaticStyleInjectorBase implements StaticStyleInjector {
    begin() {}
    abstract inject(id: string, text: string, position: 'beginning' | 'ending', callback?: () => void): CSSStyleSheet;
}

class HeadStaticStyleInjector extends StaticStyleInjectorBase {
    private lastStyle: HTMLStyleElement | null = null;

    begin() {
        this.lastStyle = null;
    }

    inject(id: string, text: string, position: 'beginning' | 'ending', callback?: () => void) {
        const style = createOrUpdateStyle(`darkreader--${id}`, document);
        style.textContent = text;
        const prevNode = position === 'beginning' ? this.lastStyle : document.head.lastChild;
        document.head.insertBefore(style, prevNode ? prevNode.nextSibling : document.head.firstChild);
        setupNodePositionWatcher(style, id, callback);
        return style.sheet!;
    }
}

class AwayStaticStyleInjector extends StaticStyleInjectorBase {
    inject(id: string, text: string) {
        const style = createOrUpdateStyle(`darkreader--${id}`, document);
        style.textContent = text;
        injectStyleAway(style);
        return style.sheet!;
    }
}

function createStaticStyleInjector() {
    if (__PLUS__) {
        return createExtendedStaticStyleInjector(document);
    }
    const mode = getStyleInjectionMode();
    switch (mode) {
        case 'next': return new HeadStaticStyleInjector();
        case 'away': return new AwayStaticStyleInjector();
        default: throw new Error(`Unknown style injection mode ${mode}`);
    }
}

let staticStyleInjector: StaticStyleInjector | null;

function updateInversionStyle(root: Document | ShadowRoot) {
    const cssText = getInversionStyleValue(root);
    if (__PLUS__) {
        updateExtendedInversionStyle(root, cssText);
        return;
    }

    const parent = root instanceof Document ? root.head : root;
    const invertStyle = parent?.querySelector<HTMLStyleElement>('.darkreader--invert');
    if (invertStyle && invertStyle.textContent !== cssText) {
        invertStyle.textContent = cssText;
    }
}

const scheduleInversionStyleUpdate = throttle(() => {
    updateInversionStyle(document);
    shadowRootsWithOverrides.forEach((root) => updateInversionStyle(root));
});

setFilterSelectorHandler((source, selector, type, media) => {
    const changed = addFilterSelector(source, selector, type, media);
    if (changed) {
        scheduleInversionStyleUpdate();
    }
});

variablesStore.setOnVarFilterChange(() => scheduleInversionStyleUpdate());

function getStyleSources(root: Document | ShadowRoot): StyleSource[] {
    return canHaveAdoptedStyleSheets(root) ? [root, ...toArray(getAdoptedSheets(root))] : [root];
}

function getStyleScopes(root: Document | ShadowRoot): StyleSource[][] {
    const scopes: StyleSource[][] = [];
    let node: Node | null = root;
    while (node instanceof ShadowRoot) {
        scopes.push(getStyleSources(node));
        node = node.host.getRootNode();
    }
    if (node instanceof Document) {
        scopes.push(getStyleSources(node));
    }
    return scopes;
}

const isPageContentWrapped = __FIREFOX_MV2__ || __THUNDERBIRD__;

function getInversionStyleValue(root: Document | ShadowRoot): string {
    if (!theme) {
        return '';
    }

    const mediaFilterSelectors = getFilterSelectors(
        getStyleSources(root),
        variablesStore.getVarFilterSelectors(() => getStyleScopes(root)),
    );

    const rules: string[] = [];

    const appendRule = (target: string[], selectors: string[], filter: string | null) => {
        if (!filter || selectors.length === 0) {
            return;
        }
        target.push([
            `${selectors.join(', ')} {`,
            `    filter: ${filter} !important;`,
            '}',
        ].join('\n'));
    };

    const appendCounterInversion = (target: string[], selectors: string[]) => {
        if (theme!.mode === 0 || selectors.length === 0) {
            return;
        }
        target.push([
            `${selectors.join(', ')} {`,
            `    color: black !important;`,
            '}',
            `${selectors.map((s) => `${s} > *`).join(', ')} {`,
            `    filter: invert(100%) hue-rotate(180deg) !important;`,
            '}',
        ].join('\n'));
    };

    const appendInversionCancellation = (target: string[], selectors: string[]) => {
        if (theme!.mode === 0 || selectors.length === 0) {
            return;
        }
        target.push([
            `${selectors.join(', ')} {`,
            `    filter: none !important;`,
            `    color: var(--darkreader-neutral-text) !important;`,
            '}',
            `${selectors.map((s) => `${s} > *`).join(', ')} {`,
            `    filter: none !important;`,
            '}',
        ].join('\n'));
    };

    const buildGroupRules = (media: string): string[] => {
        const group: string[] = [];
        const configSelectors = media === '' && fixes && Array.isArray(fixes.invert) ? fixes.invert : [];
        const filterSelectors = mediaFilterSelectors.get(media);

        if (configSelectors.length > 0 || (filterSelectors && filterSelectors.invert.size > 0)) {
            buildInversionRules(group, configSelectors, filterSelectors, theme!);
        }
        if (filterSelectors && filterSelectors.dim.size > 0) {
            buildDimRules(group, filterSelectors, theme!);
        }
        return group;
    };

    const buildInversionRules = (group: string[], configSelectors: string[], filterSelectors: FilterSelectorsCollection | undefined, theme: Theme) => {
        const extraInversionSelectors = filterSelectors ? [...filterSelectors.invert] : [];
        const invertSelectors = [...configSelectors, ...extraInversionSelectors];
        const invertFilter = getCSSFilterValue({
            ...theme,
            contrast: theme.mode === 0 ? theme.contrast : clamp(theme.contrast - 10, 0, 100),
        });
        appendRule(group, invertSelectors, invertFilter);
        appendCounterInversion(group, extraInversionSelectors);
        if (filterSelectors && filterSelectors.none.size > 0) {
            const noneSelectors = [...filterSelectors.none];
            appendInversionCancellation(group, noneSelectors);
            if (theme!.mode === 1) {
                const invertedChildSelectors: string[] = [];
                noneSelectors.forEach((parent) => {
                    extraInversionSelectors.forEach((child) => invertedChildSelectors.push(`${parent} > ${child}`));
                });
                appendRule(group, invertedChildSelectors, invertFilter);
            }
        }
    };

    const buildDimRules = (group: string[], filterSelectors: FilterSelectorsCollection, theme: Theme) => {
        appendRule(group, [...filterSelectors.dim], getCSSFilterValue({
            ...theme,
            brightness: clamp(theme.brightness - 10, 5, 200),
            sepia: clamp(theme.sepia + 10, 0, 100),
        }));
    };

    const mediaKeys = new Set(['', ...mediaFilterSelectors.keys()]);
    mediaKeys.forEach((media) => {
        const group = buildGroupRules(media);
        if (group.length === 0) {
            return;
        }
        if (media) {
            rules.push(`@media ${media} {\n${group.join('\n')}\n}`);
        } else {
            rules.push(...group);
        }
    });

    const cssText = rules.join('\n');
    return isPageContentWrapped ? removeUnexpectedFilterRules(cssText) : cssText;
}

function createImageStyle(id: string, prevStyle: Element | null, rules: string[]) {
    const parent = prevStyle?.parentNode;
    if (!parent) {
        return;
    }
    parent.querySelector(`.darkreader--${id}`)?.remove();
    if (rules.length === 0) {
        return;
    }
    const style = document.createElement('style');
    style.classList.add('darkreader');
    style.classList.add(`darkreader--${id}`);
    style.media = 'screen';
    const insertRules = () => {
        const {sheet} = style;
        if (sheet && sheet.cssRules.length === 0) {
            rules.forEach((rule) => {
                try {
                    sheet.insertRule(rule, sheet.cssRules.length);
                } catch (err) {
                    logWarn(err);
                }
            });
        }
    };
    parent.insertBefore(style, prevStyle.nextSibling);
    insertRules();
    if (parent === document.head && getStyleInjectionMode() === 'next') {
        setupNodePositionWatcher(style, id, insertRules);
    }
}

const shouldGuardOverrideImages = __FIREFOX_MV2__ || __THUNDERBIRD__;

function getOverrideCSS() {
    const cssText = fixes?.css ? replaceCSSTemplates(fixes.css) : '';
    const imageRules = shouldGuardOverrideImages ? getPageImageRules(cssText) : [];
    return {
        cssText: shouldGuardOverrideImages ? removePageImages(cssText) : cssText,
        imageRules,
    };
}

function createStaticStyleOverrides() {
    if (!staticStyleInjector) {
        staticStyleInjector = createStaticStyleInjector();
    }

    if (isLayerRuleSupported) {
        const layersStyle = createOrUpdateStyle('darkreader-layers', document);
        layersStyle.textContent = '@layer darkreader';
        if (document.head.firstChild !== layersStyle) {
            document.head.insertBefore(layersStyle, document.head.firstChild);
        }
    }

    staticStyleInjector.begin();

    staticStyleInjector.inject('fallback', getModifiedFallbackStyle(theme!, {strict: true}), 'beginning');
    staticStyleInjector.inject('user-agent', getModifiedUserAgentStyle(theme!, isIFrame!, theme!.styleSystemControls), 'beginning');
    staticStyleInjector.inject('text', theme!.useFont || theme!.textStroke > 0 ? createTextStyle(theme!) : '', 'beginning');
    staticStyleInjector.inject('invert', getInversionStyleValue(document), 'beginning');
    staticStyleInjector.inject('inline', getInlineOverrideStyle(), 'beginning');
    if (shouldGuardOverrideImages) {
        createImageStyle('inline-image', document.querySelector('.darkreader--inline'), getInlineImageRules());
    }

    const selectionColors = theme?.selectionColor ? getSelectionColor(theme) : null;
    const neutralBackgroundColor = modifyBackgroundColor(parseColorWithCache('#ffffff')!, theme!);
    const neutralTextColor = modifyForegroundColor(parseColorWithCache('#000000')!, theme!);
    const variableStyleContent = [
        `:root {`,
        `   --darkreader-neutral-background: ${neutralBackgroundColor};`,
        `   --darkreader-neutral-text: ${neutralTextColor};`,
        `   --darkreader-selection-background: ${selectionColors?.backgroundColorSelection ?? 'initial'};`,
        `   --darkreader-selection-text: ${selectionColors?.foregroundColorSelection ?? 'initial'};`,
        `}`,
    ].join('\n');
    const variableSheet = staticStyleInjector.inject('variables', variableStyleContent, 'beginning', () => registerVariablesSheet(variableSheet));
    registerVariablesSheet(variableSheet);
    staticStyleInjector.inject('root-vars', '', 'beginning');

    const enableStyleSheetsProxy = !(fixes && fixes.disableStyleSheetsProxy);
    const enableCustomElementRegistryProxy = !(fixes && fixes.disableCustomElementRegistryProxy);
    document.dispatchEvent(new CustomEvent('__darkreader__cleanUp'));
    if (__CHROMIUM_MV3__) {
        // Notify the dedicated injector of the data.
        document.dispatchEvent(new CustomEvent('__darkreader__stylesheetProxy__arg', {detail: {enableStyleSheetsProxy, enableCustomElementRegistryProxy}}));
    } else {
        const proxyScript = createOrUpdateScript('darkreader--proxy');
        proxyScript.append(`(${injectProxy})(${enableStyleSheetsProxy}, ${enableCustomElementRegistryProxy})`);
        document.head.insertBefore(proxyScript, document.head.querySelector('.darkreader')?.nextSibling ?? document.head.firstElementChild);
        proxyScript.remove();
    }

    const {cssText, imageRules} = getOverrideCSS();
    staticStyleInjector.inject('override', cssText, 'ending');
    if (shouldGuardOverrideImages) {
        createImageStyle('override-image', document.querySelector('.darkreader--override'), imageRules);
    }
}

const shadowRootsWithOverrides = new Set<ShadowRoot>();

function createShadowStaticStyleOverridesInner(root: ShadowRoot) {
    const inlineStyle = createOrUpdateStyle('darkreader--inline', root);
    inlineStyle.textContent = getInlineOverrideStyle();
    root.insertBefore(inlineStyle, root.firstChild);
    const overrideStyle = createOrUpdateStyle('darkreader--override', root);
    const {cssText, imageRules} = getOverrideCSS();
    overrideStyle.textContent = cssText;
    root.insertBefore(overrideStyle, inlineStyle.nextSibling);
    if (shouldGuardOverrideImages) {
        createImageStyle('override-image', overrideStyle, imageRules);
    }

    const invertStyle = createOrUpdateStyle('darkreader--invert', root);
    invertStyle.textContent = getInversionStyleValue(root);
    root.insertBefore(invertStyle, overrideStyle.nextSibling);
    shadowRootsWithOverrides.add(root);
}

function delayedCreateShadowStaticStyleOverrides(root: ShadowRoot): void {
    const observer = new MutationObserver((mutations, observer) => {
        // Disconnect observer immediately before making any other changes
        observer.disconnect();

        // Do not make any changes unless Dark Reader's fixes have been removed
        for (const {type, removedNodes} of mutations) {
            if (type === 'childList') {
                for (const {nodeName, className} of removedNodes as any) {
                    if (nodeName === 'STYLE' && ['darkreader darkreader--inline', 'darkreader darkreader--override', 'darkreader darkreader--invert'].includes(className)) {
                        createShadowStaticStyleOverridesInner(root);
                        return;
                    }
                }
            }
        }
    });
    observer.observe(root, {childList: true});
}

function createShadowStaticStyleOverrides(root: ShadowRoot) {
    if (__PLUS__) {
        reuseStaticStyleOverrides(root);
        updateInversionStyle(root);
        shadowRootsWithOverrides.add(root);
        return;
    }

    // The shadow DOM may not be populated yet and the custom element implementation
    // may assume that unpopulated shadow root is empty and inadvertently remove
    // Dark Reader's overrides
    const delayed = root.firstChild === null;
    createShadowStaticStyleOverridesInner(root);
    if (delayed) {
        delayedCreateShadowStaticStyleOverrides(root);
    }
}

function replaceCSSTemplates($cssText: string) {
    return $cssText.replace(/\${(.+?)}/g, (_, $color) => {
        const color = parseColorWithCache($color);
        if (color) {
            const lightness = getSRGBLightness(color.r, color.g, color.b);
            if (lightness > 0.5) {
                return modifyBackgroundColor(color, theme!);
            }
            return modifyForegroundColor(color, theme!);
        }
        logWarn("Couldn't parse CSSTemplate's color.");
        return $color;
    });
}

function cleanFallbackStyle() {
    const fallback = (
        staticStyleMap.get(document.head)?.get('darkreader--fallback') ||
        staticStyleMap.get(document)?.get('darkreader--fallback') ||
        document.querySelector('.darkreader--fallback')
    );
    if (fallback) {
        fallback.textContent = '';
    }
    if (__PLUS__) {
        removeExtendedFallback();
    }
}

function updateRootVars() {
    if (__PLUS__) {
        updateExtendedStaticStyle('root-vars', variablesStore.getRootVarsText(theme!));
        return;
    }

    const rootVarsStyle = createOrUpdateStyle('darkreader--root-vars');
    variablesStore.putRootVars(rootVarsStyle, theme!);
}

function createDynamicStyleOverrides() {
    const allStyles = getManageableStyles(document);

    const newManagers = allStyles
        .filter((style) => !styleManagers.has(style))
        .map((style) => createManager(style));
    newManagers
        .map((manager) => manager.details({secondRound: false}))
        .filter((detail) => detail && detail.rules.length > 0)
        .forEach((detail) => {
            variablesStore.addRulesForMatching(detail!.rules);
        });

    variablesStore.matchVariablesAndDependents();
    variablesStore.setOnRootVariableChange(() => updateRootVars());
    updateRootVars();

    styleManagers.forEach((manager) => manager.render(theme!, ignoredImageAnalysisSelectors!));
    if (loadingStyles.size === 0) {
        cleanFallbackStyle();
    }
    newManagers.forEach((manager) => manager.watch());

    const inlineStyleElements = toArray(document.querySelectorAll(INLINE_STYLE_SELECTOR)) as HTMLElement[];
    iterateShadowHosts(document.documentElement, (host) => {
        createShadowStaticStyleOverrides(host.shadowRoot!);
        const elements = host.shadowRoot!.querySelectorAll(INLINE_STYLE_SELECTOR);
        if (elements.length > 0) {
            push(inlineStyleElements, elements);
        }
    });
    inlineStyleElements.forEach((el: HTMLElement) => overrideInlineStyle(el, theme!, ignoredInlineSelectors, ignoredImageAnalysisSelectors));
    handleAdoptedStyleSheets(document);
    variablesStore.matchVariablesAndDependents();

    isEdge ? tryInvertEdgePDF() : tryInvertChromePDF();
}

let loadingStylesCounter = 0;
const loadingStyles = new Set<number>();

function createManager(element: StyleElement) {
    const loadingStyleId = ++loadingStylesCounter;
    logInfo(`New manager for element, with loadingStyleID ${loadingStyleId}`, element);
    function loadingStart() {
        if (!isDOMReady() || !documentIsVisible()) {
            loadingStyles.add(loadingStyleId);
            logInfo(`Current amount of styles loading: ${loadingStyles.size}`);

            const fallbackStyle = createOrUpdateStyle('darkreader--fallback');
            if (!fallbackStyle.textContent) {
                fallbackStyle.textContent = getModifiedFallbackStyle(theme!, {strict: false});
            }
        }
    }

    function loadingEnd() {
        loadingStyles.delete(loadingStyleId);
        logInfo(`Removed loadingStyle ${loadingStyleId}, now awaiting: ${loadingStyles.size}`);
        logInfo(`To-do to be loaded`, loadingStyles);
        if (loadingStyles.size === 0 && isDOMReady()) {
            cleanFallbackStyle();
        }
    }

    function update() {
        const details = manager.details({secondRound: true});
        if (!details) {
            return;
        }
        variablesStore.addRulesForMatching(details.rules);
        variablesStore.matchVariablesAndDependents();
        manager.render(theme!, ignoredImageAnalysisSelectors);
        if (__TEST__) {
            document.dispatchEvent(new CustomEvent('__darkreader__test__dynamicUpdateComplete'));
        }
    }

    const manager = manageStyle(element, {update, loadingStart, loadingEnd});
    styleManagers.set(element, manager);

    return manager;
}

function removeManager(element: StyleElement) {
    const manager = styleManagers.get(element);
    if (manager) {
        manager.destroy();
        styleManagers.delete(element);
    }
}

function onDOMReady() {
    if (loadingStyles.size === 0) {
        cleanFallbackStyle();
        return;
    }
    logWarn(`DOM is ready, but still have styles being loaded.`, loadingStyles);
}

function runDynamicStyle() {
    createDynamicStyleOverrides();
    watchForUpdates();
}

function createThemeAndWatchForUpdates() {
    createStaticStyleOverrides();

    if (!documentIsVisible() && !theme!.immediateModify) {
        setDocumentVisibilityListener(runDynamicStyle);
    } else {
        runDynamicStyle();
    }

    changeMetaThemeColorWhenAvailable(theme!);
}

function unwrap<T>(value: T): T {
    return (value as any)?.wrappedJSObject ?? value;
}

function handleAdoptedStyleSheets(node: ShadowRoot | Document) {
    if (canHaveAdoptedStyleSheets(node)) {
        forEach(isFirefox ? unwrap(node.adoptedStyleSheets) : node.adoptedStyleSheets, (s) => {
            variablesStore.addRulesForMatching(s.cssRules);
        });
        const newManger = createAdoptedStyleSheetOverride(node);
        adoptedStyleManagers.push(newManger);
        newManger.render(theme!, ignoredImageAnalysisSelectors);
        newManger.watch((sheets) => {
            sheets.forEach((s) => {
                variablesStore.addRulesForMatching(s.cssRules);
            });
            variablesStore.matchVariablesAndDependents();
            newManger.render(theme!, ignoredImageAnalysisSelectors);
            updateInversionStyle(node);
        });
    }
}

function watchForUpdates() {
    const managedStyles = Array.from(styleManagers.keys());
    watchForStyleChanges(managedStyles, ({created, updated, removed, moved}) => {
        const stylesToRemove = removed;
        const stylesToManage = created.concat(updated).concat(moved)
            .filter((style) => !styleManagers.has(style));
        const stylesToRestore = moved
            .filter((style) => styleManagers.has(style));
        logInfo(`Styles to be removed:`, stylesToRemove);
        stylesToRemove.forEach((style) => removeManager(style));
        const newManagers = stylesToManage
            .map((style) => createManager(style));
        newManagers
            .map((manager) => manager.details({secondRound: false}))
            .filter((detail) => detail && detail.rules.length > 0)
            .forEach((detail) => {
                variablesStore.addRulesForMatching(detail!.rules);
            });
        variablesStore.matchVariablesAndDependents();
        newManagers.forEach((manager) => manager.render(theme!, ignoredImageAnalysisSelectors));
        newManagers.forEach((manager) => manager.watch());
        stylesToRestore.forEach((style) => styleManagers.get(style)!.restore());
    }, (shadowRoot) => {
        createShadowStaticStyleOverrides(shadowRoot);
        handleAdoptedStyleSheets(shadowRoot);
    });

    watchForInlineStyles((element) => {
        overrideInlineStyle(element, theme!, ignoredInlineSelectors, ignoredImageAnalysisSelectors);
        if (element === document.documentElement) {
            const styleAttr = element.getAttribute('style') || '';
            if (styleAttr.includes('--')) {
                variablesStore.matchVariablesAndDependents();
                updateRootVars();
            }
        }
    }, (root) => {
        createShadowStaticStyleOverrides(root);
        const inlineStyleElements = root.querySelectorAll(INLINE_STYLE_SELECTOR) as NodeListOf<HTMLElement>;
        if (inlineStyleElements.length > 0) {
            forEach(inlineStyleElements, (el: HTMLElement) => overrideInlineStyle(el, theme!, ignoredInlineSelectors, ignoredImageAnalysisSelectors));
        }
    });

    addDOMReadyListener(onDOMReady);
    setupDocumentPiPFontFix();
}

function stopWatchingForUpdates() {
    styleManagers.forEach((manager) => manager.pause());
    stopStylePositionWatchers();
    stopWatchingForStyleChanges();
    stopWatchingForInlineStyles();
    removeDOMReadyListener(onDOMReady);
    cleanReadyStateCompleteListeners();
}

let metaObserver: MutationObserver;
let headObserver: MutationObserver | null = null;

function addMetaListener() {
    metaObserver = new MutationObserver(() => {
        if (document.querySelector('meta[name="darkreader-lock"]')) {
            metaObserver.disconnect();
            removeDynamicTheme();
        }
    });
    metaObserver.observe(document.head, {childList: true, subtree: true});
}

function createDarkReaderInstanceMarker() {
    const metaElement: HTMLMetaElement = document.createElement('meta');
    metaElement.name = 'darkreader';
    metaElement.content = INSTANCE_ID;
    document.head.appendChild(metaElement);
}

function isDRLocked() {
    return document.querySelector('meta[name="darkreader-lock"]') != null;
}

function isAnotherDarkReaderInstanceActive() {
    const meta: HTMLMetaElement | null = document.querySelector('meta[name="darkreader"]');
    if (meta) {
        if (meta.content !== INSTANCE_ID) {
            return true;
        }
        return false;
    }
    createDarkReaderInstanceMarker();
    addMetaListener();
    return false;
}

// Give them a second chance,
// but never a third
let interceptorAttempts = 2;

function interceptOldScript({success, failure}: {success: () => void; failure: () => void}) {
    if (--interceptorAttempts <= 0) {
        failure();
        return;
    }

    const oldMeta = document.head.querySelector('meta[name="darkreader"]') as HTMLMetaElement | null;
    if (!oldMeta || oldMeta.content === INSTANCE_ID) {
        return;
    }

    const lock = document.createElement('meta');
    lock.name = 'darkreader-lock';
    document.head.append(lock);
    queueMicrotask(() => {
        lock.remove();
        success();
    });
}

function disableConflictingPlugins() {
    if (document.documentElement.hasAttribute('data-wp-dark-mode-preset')) {
        const disableWPDarkMode = () => {
            document.dispatchEvent(new CustomEvent('__darkreader__disableConflictingPlugins'));
            document.documentElement.classList.remove('wp-dark-mode-active');
            document.documentElement.removeAttribute('data-wp-dark-mode-active');
        };
        disableWPDarkMode();
        const observer = new MutationObserver(() => {
            if (
                document.documentElement.classList.contains('wp-dark-mode-active') ||
                document.documentElement.hasAttribute('data-wp-dark-mode-active')
            ) {
                disableWPDarkMode();
            }
        });
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'data-wp-dark-mode-active'],
        });
    }
}

function selectRelevantFix(documentURL: string, fixes: DynamicThemeFix[] | null): DynamicThemeFix | null {
    if (!fixes) {
        return null;
    }
    if (fixes.length === 0 || fixes[0].url[0] !== '*') {
        logWarn('selectRelevantFix() failed to construct a single fix', documentURL, fixes);
        return null;
    }

    const relevantFixIndex = findRelevantFix(documentURL, fixes);
    return relevantFixIndex ? combineFixes([fixes[0], fixes[relevantFixIndex]]) : fixes[0];
}

function createPDFOverlay(parent: ParentNode) {
    const overlay = document.createElement('div');
    overlay.classList.add('darkreader');
    overlay.classList.add('darkreader--pdf-overlay');
    overlay.style.backdropFilter = 'invert(100%) contrast(90%)';
    overlay.style.pointerEvents = 'none';
    overlay.style.position = 'fixed';
    overlay.style.left = '0px';
    overlay.style.right = '0px';
    overlay.style.bottom = '0px';
    overlay.style.top = '56px';
    parent.append(overlay);
    cleaners.push(() => {
        overlay.remove();
    });

    if (isEdge) {
        const updateOffset = () => {
            const FULLSCREEN_GAP = 10;
            if (!calculateLayout()) {
                return;
            }
            const isFullscreen = screen.height - window.innerHeight < FULLSCREEN_GAP;
            overlay.style.top = isFullscreen ? '0px' : '41px';
        };
        updateOffset();
        window.addEventListener('resize', updateOffset);
        cleaners.push(() => {
            window.removeEventListener('resize', updateOffset);
        });
    }
}

function tryInvertChromePDF() {
    if (!document.body || !chrome.dom) {
        return;
    }

    const root = chrome.dom.openOrClosedShadowRoot(document.body);
    if (
        !root || (
            !root.querySelector('link[href$="/pdf_embedder.css"]') &&
            !root.querySelector('iframe[type="application/pdf"]')
        )
    ) {
        return;
    }

    if (isChromium && !isMobile) {
        createPDFOverlay(root);
    } else {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('[type="application/pdf"] { filter: invert(1) contrast(0.9); }');
        root.adoptedStyleSheets.push(sheet);
        cleaners.push(() => {
            const index = root.adoptedStyleSheets.indexOf(sheet);
            if (index >= 0) {
                root.adoptedStyleSheets.splice(index, 1);
            }
        });
    }
}

function tryInvertEdgePDF() {
    let embedded: HTMLElement | null;
    if (!document.body || !(embedded = document.querySelector('embed[type="application/pdf"'))) {
        return;
    }
    (embedded as HTMLElement).style.filter = 'none';
    createPDFOverlay(document.body);
}

/**
 * TODO: expose this function to API builds via src/api function enable()
 */
export function createOrUpdateDynamicTheme(theme: Theme, dynamicThemeFixes: DynamicThemeFix[] | null, iframe: boolean): void {
    const dynamicThemeFix = selectRelevantFix(document.location.href, dynamicThemeFixes);

    // Most websites will have only the generic fix applied ('*'), some will have generic fix and one site-specific fix (two in total),
    // and very few will have multiple site-specific fixes
    // TODO: add a navigation listener here for this case

    createOrUpdateDynamicThemeInternal(theme, dynamicThemeFix, iframe);
}

let prevTheme: Theme | null = null;
let prevFixes: Partial<DynamicThemeFix> | null = null;

/**
 * Note: This function should be directly used only in API builds, it is exported by this fle
 * only for use in src/api/enable() for backwards compatibility,
 * extension should use only createOrUpdateDynamicTheme()
 */
export function createOrUpdateDynamicThemeInternal(themeConfig: Theme, dynamicThemeFixes: Partial<DynamicThemeFix> | null, iframe: boolean): void {
    theme = themeConfig;
    fixes = dynamicThemeFixes;

    const colorAffectingKeys: Array<keyof Theme> = [
        'brightness',
        'contrast',
        'darkSchemeBackgroundColor',
        'darkSchemeTextColor',
        'grayscale',
        'lightSchemeBackgroundColor',
        'lightSchemeTextColor',
        'sepia',
    ];

    if (prevTheme && prevFixes) {
        const themeKeys = new Set<keyof Theme>([
            ...(Object.keys(theme) as Array<keyof Theme>),
            ...(Object.keys(prevTheme) as Array<keyof Theme>),
        ]);

        let onlyColorsChanged = true;
        for (const key of themeKeys) {
            if (theme[key] !== prevTheme[key] && !colorAffectingKeys.includes(key)) {
                onlyColorsChanged = false;
                break;
            }
        }

        if (onlyColorsChanged && JSON.stringify(fixes) !== JSON.stringify(prevFixes)) {
            onlyColorsChanged = false;
        }

        if (onlyColorsChanged) {
            const palette = getColorPalette();
            clearColorPalette();
            palette.background.forEach((color) => modifyBackgroundColor(color, theme!));
            palette.text.forEach((color) => modifyForegroundColor(color, theme!));
            palette.border.forEach((color) => modifyBorderColor(color, theme!));
            return;
        }

        clearColorPalette();
    }

    if (fixes) {
        ignoredImageAnalysisSelectors = Array.isArray(fixes.ignoreImageAnalysis) ? fixes.ignoreImageAnalysis : [];
        ignoredInlineSelectors = Array.isArray(fixes.ignoreInlineStyle) ? fixes.ignoreInlineStyle : [];
        setIgnoredCSSURLs(Array.isArray(fixes.ignoreCSSUrl) ? fixes.ignoreCSSUrl : []);
    } else {
        ignoredImageAnalysisSelectors = [];
        ignoredInlineSelectors = [];
        setIgnoredCSSURLs([]);
    }

    if (theme.immediateModify) {
        setIsDOMReady(() => {
            return true;
        });
    }

    isIFrame = iframe;

    const ready = () => {
        const success = () => {
            disableConflictingPlugins();
            document.documentElement.setAttribute('data-darkreader-mode', 'dynamic');
            document.documentElement.setAttribute('data-darkreader-scheme', theme!.mode ? 'dark' : 'dimmed');
            createThemeAndWatchForUpdates();
        };

        const failure = () => {
            removeDynamicTheme();
        };

        if (isDRLocked()) {
            removeNode(document.querySelector('.darkreader--fallback'));
        } else if (isAnotherDarkReaderInstanceActive()) {
            interceptOldScript({
                success,
                failure,
            });
        } else {
            success();
        }
    };

    if (document.head) {
        ready();
    } else {
        if (!isFirefox) {
            const fallbackStyle = createOrUpdateStyle('darkreader--fallback');
            document.documentElement.appendChild(fallbackStyle);
            fallbackStyle.textContent = getModifiedFallbackStyle(theme, {strict: true});
        }

        headObserver?.disconnect();
        headObserver = new MutationObserver(() => {
            if (document.head) {
                headObserver?.disconnect();
                ready();
            }
        });
        cleaners.push(() => {
            headObserver?.disconnect();
            headObserver = null;
        });
        headObserver.observe(document, {childList: true, subtree: true});
    }

    prevTheme = theme;
    prevFixes = fixes;
}

function removeProxy() {
    document.dispatchEvent(new CustomEvent('__darkreader__cleanUp'));
    removeNode(document.head.querySelector('.darkreader--proxy'));
}

const cleaners: Array<() => void> = [];

let pipListenerRegistered = false;

function setupDocumentPiPFontFix(): void {
    if (pipListenerRegistered) {
        return;
    }
    const docPiP = (window as any).documentPictureInPicture;
    if (!docPiP) {
        return;
    }
    pipListenerRegistered = true;

    function collectFontRules(): string[] {
        const fontRules: string[] = [];
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (rule instanceof CSSFontFaceRule) {
                        fontRules.push(rule.cssText);
                    }
                }
            } catch (e) {
                // Cross-origin sheets may throw
            }
        }
        return fontRules;
    }

    function getPipDoc(): Document | null {
        return (docPiP.window?.document as Document) ?? null;
    }

    function injectFontRules(fontRules: string[]): void {
        const pipDoc = getPipDoc();
        if (!pipDoc || pipDoc.querySelector('.darkreader--font-fix')) {
            return;
        }
        const style = pipDoc.createElement('style');
        style.classList.add('darkreader');
        style.classList.add('darkreader--font-fix');
        addPageFontStyle(style, fontRules);
    }

    function removeFontCSS(): void {
        getPipDoc()?.querySelector('.darkreader--font-fix')?.remove();
    }

    function onPiPEnter(): void {
        const pipDoc = getPipDoc();
        if (!pipDoc || pipDoc.querySelector('meta[name="darkreader-lock"]')) {
            return;
        }
        const fontRules = collectFontRules();
        if (fontRules.length === 0) {
            return;
        }
        injectFontRules(fontRules);
        const observer = new MutationObserver(() => {
            if (pipDoc.querySelector('meta[name="darkreader-lock"]')) {
                observer.disconnect();
                docPiP.removeEventListener('enter', onPiPEnter);
                removeFontCSS();
                return;
            }
            injectFontRules(fontRules);
        });
        observer.observe(pipDoc, {childList: true, subtree: true});
        cleaners.push(() => observer.disconnect());
        (docPiP.window as Window).addEventListener('unload', () => observer.disconnect());
    }

    docPiP.addEventListener('enter', onPiPEnter);
    cleaners.push(() => {
        docPiP.removeEventListener('enter', onPiPEnter);
        removeFontCSS();
        pipListenerRegistered = false;
    });
}

export function removeDynamicTheme(): void {
    document.documentElement.removeAttribute(`data-darkreader-mode`);
    document.documentElement.removeAttribute(`data-darkreader-scheme`);
    cleanDynamicThemeCache();
    removeNode(document.querySelector('.darkreader--fallback'));
    if (document.head) {
        const selectors = [
            '.darkreader--user-agent',
            '.darkreader--text',
            '.darkreader--invert',
            '.darkreader--inline',
            '.darkreader--override',
            '.darkreader--variables',
            '.darkreader--root-vars',
            'meta[name="darkreader"]',
        ];

        restoreMetaThemeColor();
        selectors.forEach((selector) => removeNode(document.head.querySelector(selector)));
        staticStyleMap = new WeakMap();
        removeProxy();
    }
    shadowRootsWithOverrides.forEach((root) => {
        removeNode(root.querySelector('.darkreader--inline'));
        removeNode(root.querySelector('.darkreader--override'));
        removeNode(root.querySelector('.darkreader--override-image'));
        removeNode(root.querySelector('.darkreader--invert'));
    });
    shadowRootsWithOverrides.clear();
    forEach(styleManagers.keys(), (el) => removeManager(el));
    loadingStyles.clear();
    cleanLoadingLinks();
    forEach(document.querySelectorAll('.darkreader'), removeNode);
    removeStyleContainer();

    adoptedStyleManagers.forEach((manager) => manager.destroy());
    adoptedStyleManagers.splice(0);

    metaObserver && metaObserver.disconnect();
    scheduleInversionStyleUpdate.cancel();

    cleaners.forEach((clean) => clean());
    cleaners.splice(0);

    if (__PLUS__) {
        removeExtendedStaticOverrides();
    }
}

export function cleanDynamicThemeCache(): void {
    variablesStore.clear();
    parsedURLCache.clear();
    cleanFilterSelectors();
    removeDocumentVisibilityListener();
    stopWatchingForUpdates();
    cleanModificationCache();
    clearColorCache();
    releaseVariablesSheet();
    prevTheme = null;
    prevFixes = null;
    staticStyleInjector = null;
}

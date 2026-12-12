import type {DetectorHint} from '../definitions';
import {getSRGBLightness, parseColorWithCache} from '../utils/color';
import {isSystemDarkModeEnabled} from '../utils/media-query';

import {recordThemeDiagnostic} from './utils/theme-diagnostics';

const COLOR_SCHEME_META_SELECTOR = 'meta[name="color-scheme"]';

function hasNativeDarkBackground(): boolean {
    let dark = 0;
    let light = 0;
    const samples: Array<{tag: string; background: string; x: number; y: number}> = [];
    const columns = 4;
    const rows = 4;
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            let element: Element | null = document.elementFromPoint((column + 0.5) * innerWidth / columns, (row + 0.5) * innerHeight / rows);
            if (!element || element.closest('img, video, canvas, svg')) {
                continue;
            }
            if (element === document.documentElement && document.body) {
                const rootStyle = getComputedStyle(element);
                const rootBackground = parseColorWithCache(rootStyle.backgroundColor);
                if (rootBackground?.a === 0 && (!rootStyle.backgroundImage || rootStyle.backgroundImage === 'none')) {
                    // With a transparent HTML background, the body's background
                    // paints the document canvas, including space outside its box.
                    element = document.body;
                }
            }
            let brightness = 0;
            let remainingAlpha = 1;
            // Resolve transparent samples against their real ancestor backgrounds.
            while (element && remainingAlpha > 0.01) {
                const color = parseColorWithCache(getComputedStyle(element).backgroundColor);
                if (color) {
                    const alpha = color.a ?? 1;
                    brightness += remainingAlpha * alpha * getSRGBLightness(color.r, color.g, color.b);
                    remainingAlpha *= 1 - alpha;
                }
                const parent: Element | null = element.parentElement;
                if (parent) {
                    element = parent;
                } else {
                    const root = element.getRootNode();
                    element = root instanceof ShadowRoot ? root.host : null;
                }
            }
            brightness += remainingAlpha;
            const pointX = (column + 0.5) * innerWidth / columns;
            const pointY = (row + 0.5) * innerHeight / rows;
            samples.push({tag: element?.tagName ?? 'unknown', background: `${Math.round(brightness * 100)}%`, x: Math.round(pointX), y: Math.round(pointY)});
            if (brightness < 0.5) {
                dark++;
            } else {
                light++;
            }
        }
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const rootColor = parseColorWithCache(rootStyle.backgroundColor);
    const bodyColor = document.body ? parseColorWithCache(getComputedStyle(document.body).backgroundColor) : null;
    const canvasLightness = rootColor && bodyColor
        ? getSRGBLightness(rootColor.r, rootColor.g, rootColor.b) * (rootColor.a ?? 1) +
            getSRGBLightness(bodyColor.r, bodyColor.g, bodyColor.b) * (bodyColor.a ?? 1) * (1 - (rootColor.a ?? 1)) +
            (1 - (rootColor.a ?? 1)) * (1 - (bodyColor.a ?? 1))
        : null;
    recordThemeDiagnostic('background-samples', {dark, light, samples, canvasLightness});
    if (canvasLightness != null && canvasLightness > 0.8) {
        return false;
    }
    return dark > light;
}

function hasBuiltInDarkTheme() {
    const rootStyle = getComputedStyle(document.documentElement);
    if (rootStyle.filter.includes('invert(1)') || rootStyle.colorScheme === 'dark') {
        return true;
    }

    const CELL_SIZE = 256;
    const MAX_ROW_COUNT = 4;
    const winWidth = innerWidth;
    const winHeight = innerHeight;
    const stepX = Math.floor(winWidth / Math.min(MAX_ROW_COUNT, Math.ceil(winWidth / CELL_SIZE)));
    const stepY = Math.floor(winHeight / Math.min(MAX_ROW_COUNT, Math.ceil(winHeight / CELL_SIZE)));

    const processedElements = new Set<Element>();

    for (let y = Math.floor(stepY / 2); y < winHeight; y += stepY) {
        for (let x = Math.floor(stepX / 2); x < winWidth; x += stepX) {
            const element = document.elementFromPoint(x, y);
            if (!element || processedElements.has(element) || element.tagName.toLocaleLowerCase() === 'img') {
                continue;
            }
            processedElements.add(element);
            const style = element === document.documentElement ? rootStyle : getComputedStyle(element);
            const bgColor = parseColorWithCache(style.backgroundColor);
            if (!bgColor) {
                return false;
            }
            if (bgColor.r === 24 && bgColor.g === 26 && bgColor.b === 27) {
                recordThemeDiagnostic('visual-rejection', {reason: 'legacy-darkreader-color', tag: element.tagName, background: style.backgroundColor});
                // For some websites changes to CSSStyleSheet.disabled and HTMLStyleElement.textContent
                // are not being applied synchronously. For example https://zorin.com/
                // Probably a browser bug. Treat as not having a dark theme.
                return false;
            }
            if (bgColor.a === 1) {
                const bgLightness = getSRGBLightness(bgColor.r, bgColor.g, bgColor.b);
                if (bgLightness > 0.6) {
                    recordThemeDiagnostic('visual-rejection', {reason: 'light-sample', tag: element.tagName, background: style.backgroundColor, color: style.color});
                    return false;
                }
            } else {
                const textColor = parseColorWithCache(style.color);
                if (!textColor) {
                    return false;
                }
                const textLightness = getSRGBLightness(textColor.r, textColor.g, textColor.b);
                if (textLightness < 0.4) {
                    recordThemeDiagnostic('visual-rejection', {reason: 'dark-text-transparent-background', tag: element.tagName, background: style.backgroundColor, color: style.color});
                    return false;
                }
            }
        }
    }

    const rootColor = parseColorWithCache(rootStyle.backgroundColor);
    if (!rootColor) {
        return false;
    }

    const bodyColor = document.body ? parseColorWithCache(getComputedStyle(document.body).backgroundColor) : {r: 0, g: 0, b: 0, a: 0};
    if (!bodyColor) {
        return false;
    }

    if (rootColor.a === 0 && bodyColor.a === 0) {
        const rootTextColor = parseColorWithCache(rootStyle.color);
        if (rootTextColor) {
            const textLightness = getSRGBLightness(rootTextColor.r, rootTextColor.g, rootTextColor.b);
            return textLightness > 0.5;
        }
    }

    const rootLightness = (1 - rootColor.a!) + rootColor.a! * getSRGBLightness(rootColor.r, rootColor.g, rootColor.b);
    const finalLightness = (1 - bodyColor.a!) * rootLightness + bodyColor.a! * getSRGBLightness(bodyColor.r, bodyColor.g, bodyColor.b);

    return finalLightness < 0.5;
}

function getDeclaredDarkTheme(): boolean | null {
    const colorSchemeMeta = document.querySelector(COLOR_SCHEME_META_SELECTOR) as HTMLMetaElement;
    if (colorSchemeMeta) {
        const content = colorSchemeMeta.content.toLocaleLowerCase();
        const isStrictlyDark = content === 'dark' || content === 'only dark';
        const isStrictlyLight = content === 'light' || content === 'only light';
        if (isStrictlyDark || isStrictlyLight) {
            return isStrictlyDark;
        }
    }

    if (
        document.documentElement.classList.contains('dark') ||
        document.body?.classList.contains('dark') ||
        document.documentElement.dataset.theme?.toLocaleLowerCase() === 'dark'
    ) {
        return true;
    }
    return null;
}

function runCheck(callback: (hasDarkTheme: boolean) => void, lightMode = false) {
    const declared = getDeclaredDarkTheme();
    if (declared != null) {
        recordThemeDiagnostic('classification', {hasDarkTheme: declared, source: 'declared-theme'});
        callback(declared);
        return;
    }

    const drSheets = Array.from(document.styleSheets).filter((s) => (s.ownerNode as HTMLElement)?.classList.contains('darkreader'))
        .concat(
            Array.isArray(document.adoptedStyleSheets) ? Array.from(document.adoptedStyleSheets).filter(
                (s) => (s.cssRules?.[0] as CSSStyleRule)?.selectorText?.startsWith('#__darkreader')
            ) : [],
        );
    const previousStates = drSheets.map((sheet) => sheet.disabled);
    let darkThemeDetected: boolean;
    try {
        drSheets.forEach((sheet) => sheet.disabled = true);
        darkThemeDetected = lightMode ? hasNativeDarkBackground() : hasBuiltInDarkTheme();
        const root = getComputedStyle(document.documentElement);
        const body = document.body ? getComputedStyle(document.body) : null;
        recordThemeDiagnostic('classification', {
            hasDarkTheme: darkThemeDetected,
            source: 'visual',
            rootBackground: root.backgroundColor,
            rootColor: root.color,
            rootScheme: root.colorScheme,
            bodyBackground: body?.backgroundColor,
            bodyColor: body?.color,
            overrideSheets: drSheets.length,
        });
    } finally {
        drSheets.forEach((sheet, index) => sheet.disabled = previousStates[index]);
    }
    callback(darkThemeDetected);
}

function hasSomeStyle() {
    if (document.querySelector(COLOR_SCHEME_META_SELECTOR) != null) {
        return true;
    }
    if (document.documentElement.style.backgroundColor || (document.body && document.body.style.backgroundColor)) {
        return true;
    }
    for (const style of document.styleSheets) {
        if (style && style.ownerNode && !((style.ownerNode as HTMLElement).classList && (style.ownerNode as HTMLElement).classList.contains('darkreader'))) {
            return true;
        }
    }
    return false;
}

let observer: MutationObserver | null;
let readyStateListener: (() => void) | null;

function canCheckForStyle() {
    // A declared theme is read from markup, never layout: Firefox paints the page
    // unstyled when layout is forced before its stylesheets load
    if (document.body && getDeclaredDarkTheme() != null) {
        return true;
    }
    if (!(
        document.body &&
        document.body.scrollHeight >= 32 &&
        document.body.clientHeight >= 32 &&
        document.body.childElementCount > 0 &&
        hasSomeStyle()
    )) {
        return false;
    }
    for (const child of document.body.children) {
        if (child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE' && child.tagName !== 'LINK') {
            return true;
        }
    }
    return false;
}

export function runDarkThemeDetector(callback: (hasDarkTheme: boolean) => void, hints: DetectorHint[] | null, lightMode = false): void {
    stopDarkThemeDetector();
    if (hints && hints.length > 0) {
        const hint = hints[0];
        if (hint.noDarkTheme) {
            callback(false);
            return;
        }
        if (hint.systemTheme && isSystemDarkModeEnabled()) {
            callback(true);
            return;
        }
        detectUsingHint(hint, () => callback(true));
        return;
    }

    if (canCheckForStyle() || document.readyState === 'complete') {
        runCheck(callback, lightMode);
        return;
    }

    observer = new MutationObserver(() => {
        if (canCheckForStyle()) {
            stopInitialThemeDetection();
            runCheck(callback, lightMode);
        }
    });
    observer.observe(document.documentElement, {childList: true, subtree: true});

    {
        readyStateListener = () => {
            if (document.readyState === 'complete') {
                stopInitialThemeDetection();
                runCheck(callback, lightMode);
            }
        };
        // readystatechange event is not cancellable and does not bubble
        document.addEventListener('readystatechange', readyStateListener);
    }
}

let lightThemeObserver: MutationObserver | null = null;
let lightThemeTimer: ReturnType<typeof setTimeout> | null = null;
let stopLightThemeEvents: (() => void) | null = null;

export function runLightThemeDetector(callback: (hasDarkTheme: boolean) => void): void {
    let previous: boolean | undefined;
    const report = (hasDarkTheme: boolean) => {
        if (previous !== hasDarkTheme) {
            previous = hasDarkTheme;
            callback(hasDarkTheme);
        }
    };
    runDarkThemeDetector(report, null, true);
    const settlingChecks = new Set<ReturnType<typeof setTimeout>>();
    const recheckAfterThemeChange = () => {
        settlingChecks.forEach(clearTimeout);
        settlingChecks.clear();
        // CSS media rules and website scripts can settle after the system event.
        // Use a bounded set of checks, never a persistent polling loop.
        for (const delay of [100, 400, 1000]) {
            const timer = setTimeout(() => {
                settlingChecks.delete(timer);
                runCheck(report, true);
            }, delay);
            settlingChecks.add(timer);
        }
    };
    const systemScheme = matchMedia('(prefers-color-scheme: dark)');
    systemScheme.addEventListener('change', recheckAfterThemeChange);
    const onStyleLoad = (event: Event) => {
        if (event.target instanceof HTMLLinkElement && event.target.rel === 'stylesheet') {
            recheckAfterThemeChange();
        }
    };
    const onClick = () => recordThemeDiagnostic('page-interaction', {type: 'click'});
    document.addEventListener('click', onClick, {passive: true, capture: true});
    document.addEventListener('load', onStyleLoad, true);
    document.addEventListener('DOMContentLoaded', recheckAfterThemeChange);
    stopLightThemeEvents = () => {
        settlingChecks.forEach(clearTimeout);
        settlingChecks.clear();
        systemScheme.removeEventListener('change', recheckAfterThemeChange);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('load', onStyleLoad, true);
        document.removeEventListener('DOMContentLoaded', recheckAfterThemeChange);
    };
    recheckAfterThemeChange();
    // Websites can react to a system change after our first classification.
    // Watch their theme attributes instead of retaining that initial result.
    lightThemeObserver = new MutationObserver(() => {
        if (lightThemeTimer != null) {
            clearTimeout(lightThemeTimer);
        }
        lightThemeTimer = setTimeout(() => {
            lightThemeTimer = null;
            runCheck(report, true);
        }, 100);
    });
    const options = {attributes: true, attributeFilter: ['class', 'style', 'dark', 'data-theme', 'data-color-mode', 'data-dark-theme']};
    lightThemeObserver.observe(document.documentElement, options);
    if (document.body) {
        lightThemeObserver.observe(document.body, options);
    }
}

export function stopDarkThemeDetector(): void {
    stopLightThemeEvents?.();
    stopLightThemeEvents = null;
    lightThemeObserver?.disconnect();
    lightThemeObserver = null;
    if (lightThemeTimer != null) {
        clearTimeout(lightThemeTimer);
        lightThemeTimer = null;
    }

    stopInitialThemeDetection();
}

function stopInitialThemeDetection(): void {
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    if (readyStateListener) {
        document.removeEventListener('readystatechange', readyStateListener);
        readyStateListener = null;
    }
    stopDetectingUsingHint();
}

let hintTargetObserver: MutationObserver;
let hintMatchObserver: MutationObserver;

function detectUsingHint(hint: DetectorHint, success: () => void) {
    stopDetectingUsingHint();

    const matchSelector = (hint.match || []).join(', ');

    function checkMatch(target: Element) {
        if (target.matches?.(matchSelector)) {
            stopDetectingUsingHint();
            success();
            return true;
        }
        return false;
    }

    function setupMatchObserver(target: Element) {
        hintMatchObserver?.disconnect();
        if (checkMatch(target)) {
            return;
        }
        hintMatchObserver = new MutationObserver(() => checkMatch(target));
        hintMatchObserver.observe(target, {attributes: true});
    }

    const target = document.querySelector(hint.target);
    if (target) {
        setupMatchObserver(target);
    } else {
        hintTargetObserver = new MutationObserver((mutations) => {
            const handledTargets = new Set<Node>();
            for (const mutation of mutations) {
                if (handledTargets.has(mutation.target)) {
                    continue;
                }
                handledTargets.add(mutation.target);
                if (mutation.target instanceof Element) {
                    const target = mutation.target.querySelector(hint.target);
                    if (target) {
                        hintTargetObserver.disconnect();
                        setupMatchObserver(target);
                        break;
                    }
                }
            }
        });
        hintTargetObserver.observe(document.documentElement, {childList: true, subtree: true});
    }
}

function stopDetectingUsingHint() {
    hintTargetObserver?.disconnect();
    hintMatchObserver?.disconnect();
}

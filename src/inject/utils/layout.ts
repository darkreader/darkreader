import {handleLayoutRequests, handleLoadChecks} from '../dynamic-theme/stylesheet-proxy';

import {areListenersAlive} from './dom';

declare const __CHROMIUM_MV2__: boolean;
declare const __CHROMIUM_MV3__: boolean;

let wereHandlersInjected = false;

export function injectPageHandlers(): void {
    const parent = document.head || document.documentElement;
    if (wereHandlersInjected || !parent) {
        return;
    }
    wereHandlersInjected = true;
    const script = document.createElement('script');
    script.classList.add('darkreader');
    script.append(`(${handleLayoutRequests})();\n(${handleLoadChecks})();`);
    parent.append(script);
    script.remove();
}

export function calculateLayout(): boolean {
    if (!__CHROMIUM_MV2__ && !__CHROMIUM_MV3__) {
        return true;
    }
    if (!areListenersAlive()) {
        return false;
    }
    if (__CHROMIUM_MV2__) {
        injectPageHandlers();
    }
    const event = new CustomEvent('__darkreader__calculateLayout', {cancelable: true});
    document.dispatchEvent(event);
    return event.defaultPrevented;
}

type SizeListener = (size: DOMRectReadOnly) => void;

let sizeListeners = new WeakMap<Element, Set<SizeListener>>();
let sizeObserver: IntersectionObserver | null = null;

function observeRenderedSize(element: Element, listener: SizeListener): void {
    if (!sizeObserver) {
        sizeObserver = new IntersectionObserver((entries, observer) => {
            entries.forEach(({target, boundingClientRect}) => {
                const listeners = sizeListeners.get(target);
                const isRendered = boundingClientRect.width > 0 || boundingClientRect.height > 0;
                if (isRendered) {
                    observer.unobserve(target);
                    sizeListeners.delete(target);
                }
                listeners?.forEach((callback) => callback(boundingClientRect));
            });
        });
    }
    if (!sizeListeners.has(element)) {
        sizeListeners.set(element, new Set());
    }
    sizeListeners.get(element)!.add(listener);
    sizeObserver.unobserve(element);
    sizeObserver.observe(element);
}

export function onSizesRendered(elements: Element[], callback: (sizes: DOMRectReadOnly[]) => void): void {
    const sizes = new Map<Element, DOMRectReadOnly>();
    elements.forEach((element) => {
        observeRenderedSize(element, (size) => {
            sizes.set(element, size);
            if (elements.every((el) => sizes.has(el))) {
                callback(elements.map((el) => sizes.get(el)!));
            }
        });
    });
}

export function stopWatchingForSizes(): void {
    sizeObserver?.disconnect();
    sizeObserver = null;
    sizeListeners = new WeakMap();
}

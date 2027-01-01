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

export function calculateLayout(target: Document | Element = document): boolean {
    if (!__CHROMIUM_MV2__ && !__CHROMIUM_MV3__) {
        return true;
    }
    if (!areListenersAlive()) {
        return false;
    }
    if (__CHROMIUM_MV2__) {
        injectPageHandlers();
    }
    const event = new CustomEvent('__darkreader__calculateLayout', {cancelable: true, composed: true});
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

export function getRenderedSizes(elements: Element[]): Promise<DOMRectReadOnly[]> {
    return new Promise((resolve) => {
        const sizes = new Map<Element, DOMRectReadOnly>();
        const observer = new IntersectionObserver((entries) => {
            entries.forEach(({target, boundingClientRect}) => sizes.set(target, boundingClientRect));
            if (elements.every((el) => sizes.has(el))) {
                observer.disconnect();
                resolve(elements.map((el) => sizes.get(el)!));
            }
        });
        elements.forEach((el) => observer.observe(el));
    });
}

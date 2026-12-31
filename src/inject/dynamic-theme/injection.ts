import {logWarn} from '../utils/log';

const hostsBreakingOnStylePosition = [
    'chat.google.com',
    'gogoprivate.com',
    'gprivate.com',
    'levtech.jp',
    'www.berlingske.dk',
    'www.bloomberg.com',
    'www.diffusioneshop.com',
    'www.weekendavisen.dk',
    'zhale.me',
];

const mode = hostsBreakingOnStylePosition.includes(location.hostname) ? 'away' : 'next';

export function getStyleInjectionMode() {
    return mode;
}

const stylesWaitingForBody = new Set<HTMLStyleElement | SVGStyleElement>();
let bodyObserver: MutationObserver | null = null;

function tryInsertRule(sheet: CSSStyleSheet, rule: string) {
    try {
        sheet.insertRule(rule, sheet.cssRules.length);
    } catch (err) {
        logWarn(err);
    }
}

export function injectStyleAway(styleElement: HTMLStyleElement | SVGStyleElement) {
    if (!document.body) {
        stylesWaitingForBody.add(styleElement);
        if (!bodyObserver) {
            bodyObserver = new MutationObserver(() => {
                if (document.body) {
                    bodyObserver!.disconnect();
                    bodyObserver = null;
                    stylesWaitingForBody.forEach((el) => injectStyleAway(el));
                    stylesWaitingForBody.clear();
                }
            });
            bodyObserver.observe(document, {childList: true, subtree: true});
        }
        return;
    }

    let container: HTMLElement | null = document.body.querySelector('.darkreader-style-container');
    if (!container) {
        container = document.createElement('div');
        container.classList.add('darkreader');
        container.classList.add('darkreader-style-container');
        container.style.display = 'none';
        document.body.append(container);

        containerObserver = new MutationObserver(() => {
            if (container?.nextElementSibling != null) {
                // Prevent clearing style overrides after container move
                const styles = Array.from(container.querySelectorAll<HTMLStyleElement>('.darkreader--sync'));
                const stylesRules = styles.map((el) => Array.from(el.sheet?.cssRules ?? []).map((rule) => rule.cssText));
                document.body.append(container);
                styles.forEach((el, i) => {
                    if (el.sheet?.cssRules.length === 0) {
                        stylesRules[i].forEach((rule) => tryInsertRule(el.sheet!, rule));
                    } else if (!el.sheet && stylesRules[i].length > 0) {
                        el.textContent = stylesRules[i].join('');
                    }
                });
            }
        });
        containerObserver.observe(document.body, {childList: true});
    }
    container.append(styleElement);
}

let containerObserver: MutationObserver;

export function removeStyleContainer() {
    bodyObserver?.disconnect();
    bodyObserver = null;
    stylesWaitingForBody.clear();
    containerObserver?.disconnect();
    document.querySelector('.darkreader-style-container')?.remove();
}

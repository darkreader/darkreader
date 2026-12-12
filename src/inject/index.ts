import type {DebugMessageBGtoCS, MessageBGtoCS, MessageCStoBG, MessageCStoUI, MessageUItoCS} from '../definitions';
import {ThemeEngine} from '../generators/theme-engines';
import {isSystemDarkModeEnabled, runColorSchemeChangeDetector, stopColorSchemeChangeDetector, emulateColorScheme} from '../utils/media-query';
import {DebugMessageTypeBGtoCS, MessageTypeBGtoCS, MessageTypeCStoBG, MessageTypeCStoUI, MessageTypeUItoCS} from '../utils/message';
import {generateUID} from '../utils/uid';
import {HOMEPAGE_URL} from '../utils/links';
import {activateTheme} from '@plus/utils/theme';

import {writeEnabledForHost} from './cache';
import {runDarkThemeDetector, runLightThemeDetector, stopDarkThemeDetector} from './detector';
import {createOrUpdateDynamicTheme, removeDynamicTheme, cleanDynamicThemeCache} from './dynamic-theme';
import {getThemeDiagnostics, recordThemeDiagnostic} from './utils/theme-diagnostics';
import {collectCSS} from './dynamic-theme/css-collection';
import {createOrUpdateStyle, removeStyle} from './style';
import {createOrUpdateSVGFilter, removeSVGFilter} from './svg-filter';
import {logWarn, logInfoCollapsed} from './utils/log';

declare const __DEBUG__: boolean;
declare const __TEST__: boolean;

let unloaded = false;
let themeRevision = 0;

let darkReaderDynamicThemeStateForTesting: 'loading' | 'ready' = 'loading';

declare const __CHROMIUM_MV2__: boolean;
declare const __CHROMIUM_MV3__: boolean;
declare const __THUNDERBIRD__: boolean;
declare const __FIREFOX_MV2__: boolean;

declare function cloneInto<T>(obj: T, scope: Window): T;

// Identifier for this particular script instance. It is used as an alternative to chrome.runtime.MessageSender.documentId
const scriptId = generateUID();

const CONNECTION_TIMEOUT = 1000;
const CONNECTION_RETRIES = 10;
let didConnect = false;
let connectionRetries = 0;
let connectionTimeoutId = 0;

function cleanup() {
    unloaded = true;
    stopConnectionRetry();
    removeEventListener('pagehide', onPageHide);
    removeEventListener('freeze', onFreeze);
    removeEventListener('resume', onResume);
    cleanDynamicThemeCache();
    stopDarkThemeDetector();
    stopColorSchemeChangeDetector();
}

function sendMessageForTesting(uuid: string) {
    document.dispatchEvent(new CustomEvent('test-message', {detail: uuid}));
}

function sendMessage(message: MessageCStoBG | MessageCStoUI): true | undefined {
    if (unloaded) {
        return;
    }
    const responseHandler = (response: MessageBGtoCS | 'unsupportedSender' | undefined) => {
        // Vivaldi bug workaround. See TabManager for details.
        if (response === 'unsupportedSender' || response?.type === MessageTypeBGtoCS.UNSUPPORTED_SENDER) {
            removeStyle();
            removeSVGFilter();
            removeDynamicTheme();
            cleanup();
        }
    };

    try {
        if (__CHROMIUM_MV3__) {
            const promise = chrome.runtime.sendMessage<MessageCStoBG | MessageCStoUI, MessageBGtoCS | 'unsupportedSender'>(message);
            promise.then(responseHandler).catch(cleanup);
        } else {
            chrome.runtime.sendMessage<MessageCStoBG | MessageCStoUI, 'unsupportedSender' | undefined>(message, responseHandler);
        }
    } catch (error: any) {
        /*
         * We get here if Background context is unreachable which occurs when:
         *  - extension was disabled
         *  - extension was uninstalled
         *  - extension was updated and this is the old instance of content script
         *
         * Any async operations can be ignored here, but sync ones should run to completion.
         *
         * Regular message passing errors are returned via rejected promise or runtime.lastError.
         */
        if (error.message === 'Extension context invalidated.') {
            console.log('Dark Reader: instance of old CS detected, cleaning up.');
            cleanup();
        } else {
            console.log('Dark Reader: unexpected error during message passing.');
        }
    }
}

function onMessage(message: MessageBGtoCS | MessageUItoCS | DebugMessageBGtoCS, _sender?: chrome.runtime.MessageSender, sendResponse?: (response: unknown) => void) {
    if (message.type === MessageTypeUItoCS.EXPORT_THEME_DIAGNOSTICS) {
        sendResponse?.(getThemeDiagnostics());
        return;
    }
    if (__DEBUG__ && message.type === DebugMessageTypeBGtoCS.RELOAD) {
        logWarn('Cleaning up before update');
        cleanup();
        return;
    }

    if ((message as MessageBGtoCS).scriptId !== scriptId && message.type !== MessageTypeUItoCS.EXPORT_CSS) {
        return;
    }

    if ((message as MessageBGtoCS).scriptId === scriptId) {
        didConnect = true;
        stopConnectionRetry();
    }

    logInfoCollapsed(`onMessage[${message.type}]`, message);
    switch (message.type) {
        case MessageTypeBGtoCS.ADD_CSS_FILTER:
        case MessageTypeBGtoCS.ADD_STATIC_THEME: {
            stopDarkThemeDetector();
            const revision = ++themeRevision;
            const {css, detectDarkTheme, detectorHints, theme} = message.data;
            removeDynamicTheme();
            createOrUpdateStyle(css, message.type === MessageTypeBGtoCS.ADD_STATIC_THEME ? 'static' : 'filter');
            writeEnabledForHost(true);
            if (detectDarkTheme) {
                runDarkThemeDetector((hasDarkTheme) => {
                    if (revision !== themeRevision) {
                        return;
                    }
                    if (theme.mode === 0 && !hasDarkTheme) {
                        removeStyle();
                        removeSVGFilter();
                        writeEnabledForHost(false);
                        return;
                    }
                    if (hasDarkTheme) {
                        if (theme.mode === 0 && theme.engine !== ThemeEngine.staticTheme) {
                            if (!theme.lightenDarkTheme) {
                                onDarkThemeDetected(true);
                            }
                            return;
                        }
                        removeStyle();
                        onDarkThemeDetected();
                    }
                }, detectorHints);
            }
            break;
        }
        case MessageTypeBGtoCS.ADD_SVG_FILTER: {
            stopDarkThemeDetector();
            const revision = ++themeRevision;
            const {css, svgMatrix, svgReverseMatrix, detectDarkTheme, detectorHints, theme} = message.data;
            removeDynamicTheme();
            createOrUpdateSVGFilter(svgMatrix, svgReverseMatrix);
            createOrUpdateStyle(css, 'filter');
            writeEnabledForHost(true);
            if (detectDarkTheme) {
                runDarkThemeDetector((hasDarkTheme) => {
                    if (revision !== themeRevision) {
                        return;
                    }
                    if (theme.mode === 0 && !hasDarkTheme) {
                        removeStyle();
                        removeSVGFilter();
                        writeEnabledForHost(false);
                        return;
                    }
                    if (hasDarkTheme) {
                        if (theme.mode === 0) {
                            if (!theme.lightenDarkTheme) {
                                onDarkThemeDetected(true);
                            }
                            return;
                        }
                        removeStyle();
                        removeSVGFilter();
                        onDarkThemeDetected();
                    }
                }, detectorHints);
            }
            break;
        }
        case MessageTypeBGtoCS.ADD_DYNAMIC_THEME: {
            stopDarkThemeDetector();
            const revision = ++themeRevision;
            const {theme, fixes, isIFrame, detectDarkTheme, detectorHints} = message.data;
            recordThemeDiagnostic('configuration', {mode: theme.mode, lightenDarkTheme: theme.lightenDarkTheme, detectDarkTheme, isIFrame, engine: theme.engine, systemDark: isSystemDarkModeEnabled()});
            removeStyle();
            removeSVGFilter();
            if (theme.mode === 0 && detectDarkTheme) {
                // Classify the native document, including shadow/adopted styles,
                // without retaining overrides from the previous scheme.
                removeDynamicTheme();
            }
            if (!detectDarkTheme || (theme.mode === 1 && detectorHints?.length > 0)) {
                createOrUpdateDynamicTheme(theme, fixes, isIFrame);
            }
            writeEnabledForHost(true);
            if (detectDarkTheme) {
                const detect = theme.mode === 0 ? runLightThemeDetector : runDarkThemeDetector;
                detect((hasDarkTheme) => {
                    if (revision !== themeRevision) {
                        return;
                    }
                    if (theme.mode === 0) {
                        recordThemeDiagnostic('light-mode-decision', {hasDarkTheme, action: hasDarkTheme ? 'apply-conversion' : 'remove-theme'});
                        if (hasDarkTheme) {
                            createOrUpdateDynamicTheme({...theme, lightenDarkTheme: true}, fixes, isIFrame);
                            writeEnabledForHost(true);
                        } else {
                            removeDynamicTheme();
                            writeEnabledForHost(false);
                        }
                        sendMessage({type: MessageTypeCStoBG.LIGHT_MODE_DETECTED, scriptId, data: {hasDarkTheme}});
                        return;
                    }
                    if (hasDarkTheme) {
                        removeDynamicTheme();
                        onDarkThemeDetected();
                    } else {
                        createOrUpdateDynamicTheme({...theme, lightenDarkTheme: false}, fixes, isIFrame);
                    }
                }, theme.mode === 0 ? null : detectorHints);
            }
            if (__TEST__) {
                darkReaderDynamicThemeStateForTesting = 'ready';
                sendMessageForTesting('darkreader-dynamic-theme-ready');
                sendMessageForTesting(`darkreader-dynamic-theme-ready-${document.location.pathname}`);
            }
            break;
        }
        case MessageTypeUItoCS.EXPORT_CSS:
            collectCSS().then((collectedCSS) => sendMessage({type: MessageTypeCStoUI.EXPORT_CSS_RESPONSE, data: collectedCSS}));
            break;
        case MessageTypeBGtoCS.UNSUPPORTED_SENDER:
        case MessageTypeBGtoCS.CLEAN_UP:
            recordThemeDiagnostic('cleanup', {reason: 'background-request'});
            themeRevision++;
            removeStyle();
            removeSVGFilter();
            removeDynamicTheme();
            stopDarkThemeDetector();
            writeEnabledForHost(false);
            break;
        default:
            break;
    }
}

// Document Picture-in-Picture windows (e.g. opened by Google Meet) may match
// prefers-color-scheme: dark regardless of the system color scheme,
// so their color scheme should not affect automation
const isPictureInPicture = matchMedia('(display-mode: picture-in-picture)').matches;

function sendConnectionOrResumeMessage(type: MessageTypeCStoBG.DOCUMENT_CONNECT | MessageTypeCStoBG.DOCUMENT_RESUME) {
    sendMessage(
        {
            type,
            scriptId,
            data: (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) ? {
                isDark: isSystemDarkModeEnabled(),
                isTopFrame: window === window.top,
                isPictureInPicture,
            } : {
                isDark: isSystemDarkModeEnabled(),
            },
        });
}

function scheduleConnectionRetry() {
    stopConnectionRetry();
    if (didConnect || unloaded || connectionRetries >= CONNECTION_RETRIES) {
        return;
    }
    connectionTimeoutId = setTimeout(() => {
        connectionTimeoutId = 0;
        if (didConnect || unloaded) {
            return;
        }
        connectionRetries++;
        sendConnectionOrResumeMessage(MessageTypeCStoBG.DOCUMENT_CONNECT);
        scheduleConnectionRetry();
    }, CONNECTION_TIMEOUT);
}

function stopConnectionRetry() {
    if (connectionTimeoutId) {
        clearTimeout(connectionTimeoutId);
        connectionTimeoutId = 0;
    }
}

if (!isPictureInPicture) {
    runColorSchemeChangeDetector((isDark) =>
        sendMessage({type: MessageTypeCStoBG.COLOR_SCHEME_CHANGE, data: {isDark}})
    );
}

chrome.runtime.onMessage.addListener(onMessage);
sendConnectionOrResumeMessage(MessageTypeCStoBG.DOCUMENT_CONNECT);
scheduleConnectionRetry();

function onPageHide(e: PageTransitionEvent) {
    if (e.persisted === false) {
        sendMessage({type: MessageTypeCStoBG.DOCUMENT_FORGET, scriptId});
    }
}

function onFreeze() {
    sendMessage({type: MessageTypeCStoBG.DOCUMENT_FREEZE});
}

function onResume() {
    sendConnectionOrResumeMessage(MessageTypeCStoBG.DOCUMENT_RESUME);
}

function onDarkThemeDetected(keepEnabled = false) {
    if (!keepEnabled) {
        writeEnabledForHost(false);
    }
    sendMessage({type: MessageTypeCStoBG.DARK_THEME_DETECTED, scriptId, data: {lightMode: keepEnabled}});
}

// Thunderbird does not have "tabs", and emails aren't 'frozen' or 'cached'.
// And will currently error: `Promise rejected after context unloaded: Actor 'Conduits' destroyed before query 'RuntimeMessage' was resolved`
if (!__THUNDERBIRD__) {
    addEventListener('pagehide', onPageHide, {passive: true});
    addEventListener('freeze', onFreeze, {passive: true});
    addEventListener('resume', onResume, {passive: true});
}

if (location.origin === HOMEPAGE_URL) {
    document.addEventListener('__darkreader_activate__', async (e) => {
        const {email, key} = (e as CustomEvent).detail;
        const result = await activateTheme(email, key);
        const detail = {result};
        document.dispatchEvent(new CustomEvent('__darkreader_activationResult__', {
            detail: __FIREFOX_MV2__ && typeof cloneInto === 'function' ? cloneInto(detail, window) : detail,
        }));
    }, {once: true});
}

if (__TEST__) {
    async function awaitDOMContentLoaded() {
        if (document.readyState === 'loading') {
            return new Promise<void>((resolve) => {
                addEventListener('DOMContentLoaded', () => resolve(), {passive: true});
            });
        }
    }

    async function awaitDarkReaderReady() {
        if (darkReaderDynamicThemeStateForTesting !== 'ready') {
            return new Promise<void>((resolve) => {
                document.addEventListener('test-message', (event) => {
                    const message = (event as CustomEvent).detail;
                    if (message === 'darkreader-dynamic-theme-ready' && darkReaderDynamicThemeStateForTesting === 'ready') {
                        resolve();
                    }
                }, {passive: true});
            });
        }
    }

    const socket = new WebSocket(`ws://localhost:8894`);
    socket.onopen = async () => {
        document.addEventListener('test-message', (e) => {
            socket.send(JSON.stringify({
                data: {
                    type: 'page',
                    uuid: (e as CustomEvent).detail,
                },
                id: null,
            }));
        }, {passive: true});

        // Wait for DOM to be complete
        // Note that here we wait only for DOM parsing and not for sub-resource load
        await awaitDOMContentLoaded();
        await awaitDarkReaderReady();
        socket.send(JSON.stringify({
            data: {
                type: 'page',
                message: 'page-ready',
                uuid: `ready-${document.location.pathname}`,
            },
            id: null,
        }));
    };

    if (__FIREFOX_MV2__) {
        socket.onmessage = (e) => {
            function respond(data: any) {
                socket.send(JSON.stringify({id, data}));
            }

            const {id, data, type} = JSON.parse(e.data);
            switch (type) {
                case 'firefox-getColorScheme': {
                    respond(isSystemDarkModeEnabled() ? 'dark' : 'light');
                    break;
                }
                case 'firefox-emulateColorScheme': {
                    emulateColorScheme(data);
                    respond(undefined);
                    break;
                }
            }
        };
    }
}

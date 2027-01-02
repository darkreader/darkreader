import type {MessageBGtoCS, MessageCStoBG} from '../../definitions';
import {MessageTypeBGtoCS, MessageTypeCStoBG} from '../../utils/message';
import {countRequestFailure, hasTooManyFailures, isLocalURL, loadAsDataURL, loadAsText, readResponseAsDataURL, REDIRECT_ERROR, shouldIgnoreCors} from '../../utils/network';
import {generateUID} from '../../utils/uid';
import {injectPageHandlers} from '../utils/layout';

declare const __CHROMIUM_MV2__: boolean;
declare const __CHROMIUM_MV3__: boolean;
declare const __FIREFOX_MV2__: boolean;
declare const __THUNDERBIRD__: boolean;
declare const __TEST__: boolean;

declare const content: {fetch: typeof fetch};

interface FetchRequest {
    url: string;
    responseType: 'data-url' | 'text';
    mimeType?: string;
    origin: string;
    originLoadable?: boolean;
    cachedOnly?: boolean;
    noReferrer?: boolean;
}

const resolvers = new Map<string, (data: string) => void>();
const rejectors = new Map<string, (reason?: any) => void>();

const loadableOrigins = new Set<string>();

export function isLoadable(url: URL): boolean {
    if (__TEST__) {
        return true;
    }
    return loadableOrigins.has(url.origin);
}

function markAsLoadable(url: string): void {
    try {
        loadableOrigins.add(new URL(url, location.href).origin);
    } catch (err) {
    }
}

const REACH_TIMEOUT = 10000;
const reachResults = new Map<string, Promise<boolean>>();

async function tryReach(url: string): Promise<boolean> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REACH_TIMEOUT);
    try {
        await fetch(url, {
            mode: 'no-cors',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            signal: controller.signal,
        });
        return true;
    } catch (err) {
        return false;
    } finally {
        clearTimeout(timeout);
    }
}

function isReachable(url: URL): Promise<boolean> {
    let result = reachResults.get(url.origin);
    if (!result) {
        result = tryReach(url.href);
        reachResults.set(url.origin, result);
    }
    return result;
}

function waitForElementLoad(element: HTMLImageElement | SVGImageElement | HTMLLinkElement, startLoading: () => boolean | void): Promise<boolean> {
    return new Promise((resolve) => {
        const done = (loaded: boolean) => {
            clearTimeout(timeout);
            element.onload = null;
            element.onerror = null;
            resolve(loaded);
        };
        const timeout = setTimeout(() => done(false), REACH_TIMEOUT);
        element.onload = (e) => e.isTrusted && done(true);
        element.onerror = (e) => (e as Event).isTrusted && done(false);
        if (startLoading() === false) {
            done(false);
        }
    });
}

const blockedImages = new Set<string>();

window.addEventListener('securitypolicyviolation', (e) => {
    if (e.isTrusted && e.disposition === 'enforce' && e.effectiveDirective === 'img-src') {
        blockedImages.add(e.blockedURI);
    }
}, true);

function shouldBlockImage(url: string): boolean {
    try {
        const pageURL = self.origin === 'null' ? location.href : self.origin;
        return isLocalURL(new URL(url)) && !isLocalURL(new URL(pageURL));
    } catch (err) {
        return false;
    }
}

function getReportedURL(url: string): string {
    try {
        const parsedURL = new URL(url);
        parsedURL.username = '';
        parsedURL.password = '';
        return parsedURL.href.split('#')[0];
    } catch (err) {
        return url;
    }
}

export function isImageBlocked(url: string): boolean {
    if (url.startsWith('data:')) {
        return false;
    }
    return blockedImages.has(getReportedURL(url)) || ((__FIREFOX_MV2__ || __THUNDERBIRD__) && shouldBlockImage(url));
}

let checkChannel: HTMLElement | null = null;

function getCheckChannel(): HTMLElement | null {
    if (!checkChannel) {
        if (__CHROMIUM_MV2__) {
            injectPageHandlers();
        }
        const channel = document.createElement('div');
        const event = new MouseEvent('__darkreader__loadChecksInit', {cancelable: true, relatedTarget: channel});
        document.dispatchEvent(event);
        if (event.defaultPrevented) {
            checkChannel = channel;
        }
    }
    return checkChannel;
}

if (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) {
    getCheckChannel();
}

function requestPageLoad(element: HTMLImageElement | HTMLLinkElement): void {
    getCheckChannel()?.dispatchEvent(new MouseEvent('__darkreader__loadCheckRequest', {relatedTarget: element}));
}

export function addPageFontStyle(style: HTMLStyleElement, rules: string[]): void {
    if (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) {
        style.dataset.css = rules.join('\n');
        getCheckChannel()?.dispatchEvent(new MouseEvent('__darkreader__loadCheckRequest', {relatedTarget: style}));
        style.removeAttribute('data-css');
        return;
    }
    const {head, documentElement} = style.ownerDocument;
    (head || documentElement).append(style);
    rules.forEach((rule) => style.sheet?.insertRule(rule));
}

async function canPageLoadImage(url: string): Promise<boolean> {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.dataset.url = url;
    const loaded = await waitForElementLoad(image, () => {
        requestPageLoad(image);
        return image.hasAttribute('src');
    });
    if (!image.hasAttribute('src')) {
        throw new Error(`Unable to check image ${url}`);
    }
    return loaded && image.naturalWidth > 0 && image.currentSrc === new URL(url).href;
}

async function canLoadImage(url: string): Promise<boolean> {
    if (__FIREFOX_MV2__ || __THUNDERBIRD__) {
        const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
        return await waitForElementLoad(image, () => {
            image.setAttribute('href', url);
        });
    }
    if (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) {
        return await canPageLoadImage(url);
    }
    if (__TEST__) {
        return true;
    }
    const image = new Image();
    return await waitForElementLoad(image, () => {
        image.src = url;
    });
}

const allowedImageChecks = new Map<string, Promise<boolean>>();

async function tryLoadImage(url: string): Promise<boolean> {
    if (isImageBlocked(url)) {
        return false;
    }
    const loaded = await canLoadImage(url);
    await new Promise((resolve) => setTimeout(resolve));
    if (!loaded) {
        allowedImageChecks.delete(url);
    }
    return loaded && !isImageBlocked(url);
}

export function checkImageAllowed(url: string): Promise<boolean> {
    let check = allowedImageChecks.get(url);
    if (!check) {
        check = tryLoadImage(url);
        allowedImageChecks.set(url, check);
    }
    return check;
}

const failedImages = new Set<string>();

function countImageFailure(request: FetchRequest): void {
    if (isImageBlocked(request.url) || failedImages.has(request.url)) {
        return;
    }
    failedImages.add(request.url);
    countRequestFailure(request.origin, !chrome?.extension?.inIncognitoContext);
}

type CSSCheckResult = 'loaded' | 'failed' | 'unavailable';

const removeHash = (url: string) => url.split('#')[0];

function createPageLink(url: string): HTMLLinkElement {
    const link = document.createElement('link');
    link.classList.add('darkreader');
    link.rel = 'stylesheet';
    link.media = 'not all';
    link.referrerPolicy = 'no-referrer';
    if (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) {
        link.dataset.url = url;
        return link;
    }
    link.href = url;
    return link.cloneNode() as HTMLLinkElement;
}

async function tryLoadCSS(url: string): Promise<CSSCheckResult> {
    const link = createPageLink(url);
    const attrCount = link.hasAttribute('href') ? 0 : 1;
    let isAvailable = true;
    let wasModified = false;
    const observer = new MutationObserver(() => {
        wasModified = true;
    });
    observer.observe(link, {attributes: true});
    const loaded = await waitForElementLoad(link, () => {
        if (attrCount === 0) {
            (document.head || document.documentElement).appendChild(link);
        } else {
            requestPageLoad(link);
        }
        isAvailable = link.isConnected;
        wasModified = observer.takeRecords().length !== attrCount;
        return isAvailable;
    });
    wasModified ||= observer.takeRecords().length > 0;
    observer.disconnect();
    const isExpected = removeHash(link.sheet?.href ?? '') === removeHash(new URL(url).href);
    link.remove();
    if (!isAvailable) {
        return 'unavailable';
    }
    return loaded && !wasModified && isExpected ? 'loaded' : 'failed';
}

const cssChecks = new Map<string, Promise<CSSCheckResult>>();

export function checkCSSLoading(url: string): Promise<CSSCheckResult> {
    if (__TEST__ && !__CHROMIUM_MV2__ && !__CHROMIUM_MV3__ && !__FIREFOX_MV2__ && !__THUNDERBIRD__) {
        return Promise.resolve('loaded');
    }
    let check = cssChecks.get(url);
    if (!check) {
        check = tryLoadCSS(url).then((result) => {
            if (result !== 'loaded') {
                cssChecks.delete(url);
            }
            return result;
        });
        cssChecks.set(url, check);
    }
    return check;
}

function hasServiceWorker(): boolean {
    try {
        return Boolean(navigator.serviceWorker?.controller);
    } catch (err) {
        return true;
    }
}

function sendFetchMessage(request: FetchRequest, originLoadable: boolean): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        const id = generateUID();
        resolvers.set(id, resolve);
        rejectors.set(id, reject);
        const data = {...request, originLoadable, hasServiceWorker: hasServiceWorker()};
        chrome.runtime.sendMessage<MessageCStoBG>({type: MessageTypeCStoBG.FETCH, data, id});
    });
}

export async function readBgCache(request: FetchRequest): Promise<string | null> {
    if (!__CHROMIUM_MV2__ && !__CHROMIUM_MV3__) {
        return null;
    }
    try {
        return await sendFetchMessage({...request, cachedOnly: true}, false);
    } catch (err) {
        return null;
    }
}

async function fetchContent(request: FetchRequest): Promise<string> {
    const {url, responseType, mimeType, noReferrer} = request;
    if (noReferrer) {
        throw new Error(`Unable to load ${url}`);
    }
    const page = (__FIREFOX_MV2__ || __THUNDERBIRD__) ? content : window;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REACH_TIMEOUT);
    try {
        const response = await page.fetch(url, {
            mode: 'cors',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            signal: controller.signal,
        });
        const contentType = response.headers.get('Content-Type');
        if (mimeType && !(contentType === mimeType || contentType?.startsWith(`${mimeType};`))) {
            throw new Error(`Mime type mismatch when loading ${url}`);
        }
        if (!response.ok) {
            throw new Error(`Unable to load ${url} ${response.status} ${response.statusText}`);
        }
        return responseType === 'data-url' ?
            await readResponseAsDataURL(response) :
            await response.text();
    } finally {
        clearTimeout(timeout);
    }
}

function getPluginFetch(): ((request: FetchRequest) => Promise<string>) | null {
    if (!Object.prototype.hasOwnProperty.call(window, 'DarkReader')) {
        return null;
    }
    const plugins = (window as any).DarkReader?.Plugins;
    return plugins?.fetch ? (request) => plugins.fetch(request) : null;
}

export async function bgFetch(request: FetchRequest): Promise<string> {
    const pluginFetch = getPluginFetch();
    if (pluginFetch) {
        return pluginFetch(request);
    }
    const parsedURL = new URL(request.url);
    const isImage = request.responseType === 'data-url';
    if (shouldIgnoreCors(parsedURL)) {
        throw new Error('Cross-origin limit reached');
    }
    const canPageLoad = (__CHROMIUM_MV2__ || __CHROMIUM_MV3__) ? canLoadImage : checkImageAllowed;
    if (isImage && !(await canPageLoad(request.url))) {
        await new Promise((resolve) => setTimeout(resolve));
        countImageFailure(request);
        throw new Error(`Image loading blocked ${request.url}`);
    }
    const originLoadable = isLoadable(parsedURL);
    if (__FIREFOX_MV2__) {
        const forceCache = !chrome?.extension?.inIncognitoContext;
        if (hasTooManyFailures(request.origin, forceCache)) {
            throw new Error(`Too many failed requests for ${request.origin}`);
        }
        if (!originLoadable) {
            if (hasServiceWorker()) {
                return await fetchContent(request);
            }
            if (request.responseType === 'text' && (await checkCSSLoading(request.url)) !== 'loaded') {
                throw new Error('Cross-origin limit reached');
            }
            if (hasServiceWorker()) {
                return await fetchContent(request);
            }
            markAsLoadable(request.url);
        }
        try {
            if (request.responseType === 'data-url') {
                return await loadAsDataURL(request.url, request.mimeType, request.origin, forceCache, originLoadable, undefined, hasServiceWorker());
            }
            return await loadAsText(request.url, request.mimeType, request.origin, forceCache, originLoadable, request.noReferrer, undefined, hasServiceWorker());
        } catch (err) {
            countRequestFailure(request.origin, forceCache);
            throw err;
        }
    }
    if (__THUNDERBIRD__ && request.responseType === 'text' && (await checkCSSLoading(request.url)) !== 'loaded') {
        throw new Error('Cross-origin limit reached');
    }
    if (!__CHROMIUM_MV2__ && !__CHROMIUM_MV3__) {
        return await sendFetchMessage(request, originLoadable);
    }
    const handleRedirect = async (err: any) => {
        if (err?.message === REDIRECT_ERROR) {
            return await fetchContent(request);
        }
        throw err;
    };
    if (originLoadable) {
        return await sendFetchMessage(request, true).catch(handleRedirect);
    }
    const forceCache = !chrome?.extension?.inIncognitoContext;
    if (hasTooManyFailures(request.origin, forceCache)) {
        throw new Error(`Too many failed requests for ${request.origin}`);
    }
    try {
        return await sendFetchMessage(request, false);
    } catch (err: any) {
        if (err?.message === REDIRECT_ERROR) {
            return await handleRedirect(err);
        }
        if (!(await isReachable(parsedURL))) {
            countRequestFailure(request.origin, forceCache);
            throw err;
        }
    }
    markAsLoadable(request.url);
    return await sendFetchMessage(request, true).catch(handleRedirect);
}

chrome.runtime.onMessage.addListener(({type, data, error, id}: MessageBGtoCS) => {
    if (type === MessageTypeBGtoCS.FETCH_RESPONSE) {
        const resolve = resolvers.get(id!);
        const reject = rejectors.get(id!);
        resolvers.delete(id!);
        rejectors.delete(id!);
        if (error) {
            reject && reject(typeof error === 'string' ? new Error(error) : error);
        } else {
            resolve && resolve(data);
        }
    }
});

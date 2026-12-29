import type {MessageBGtoCS, MessageCStoBG} from '../../definitions';
import {MessageTypeBGtoCS, MessageTypeCStoBG} from '../../utils/message';
import {countRequestFailure, hasTooManyFailures, loadAsDataURL, loadAsText, shouldIgnoreCors} from '../../utils/network';
import {generateUID} from '../../utils/uid';

declare const __FIREFOX_MV2__: boolean;
declare const __TEST__: boolean;

interface FetchRequest {
    url: string;
    responseType: 'data-url' | 'text';
    mimeType?: string;
    origin: string;
    originLoadable?: boolean;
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

export function markAsLoadable(url: string): void {
    try {
        loadableOrigins.add(new URL(url, location.href).origin);
    } catch (err) {
    }
}

export async function bgFetch(request: FetchRequest): Promise<string> {
    if ((window as any).DarkReader?.Plugins?.fetch) {
        return (window as any).DarkReader.Plugins.fetch(request);
    }
    const parsedURL = new URL(request.url);
    if (shouldIgnoreCors(parsedURL)) {
        throw new Error('Cross-origin limit reached');
    }
    const originLoadable = isLoadable(parsedURL);
    if (__FIREFOX_MV2__) {
        const forceCache = !chrome?.extension?.inIncognitoContext;
        if (hasTooManyFailures(request.origin, forceCache)) {
            throw new Error(`Too many failed requests for ${request.origin}`);
        }
        if (!originLoadable) {
            let checkWasSuccessful = false;
            const setListeners = (element: HTMLImageElement | HTMLLinkElement, resolve: (value: boolean) => void) => {
                const done = (loaded: boolean) => {
                    clearTimeout(timeout);
                    resolve(loaded);
                };
                const timeout = setTimeout(() => done(false), 10000);
                element.onload = () => done(true);
                element.onerror = () => done(false);
            };
            if (request.responseType === 'data-url') {
                checkWasSuccessful = await new Promise<boolean>((resolve) => {
                    const image = new Image();
                    setListeners(image, resolve);
                    image.src = request.url;
                });
            } else {
                checkWasSuccessful = await new Promise<boolean>((resolve) => {
                    const link = document.createElement('link');
                    link.rel = 'preload';
                    link.as = 'style';
                    setListeners(link, resolve);
                    link.href = request.url;
                    (document.head || document.documentElement).appendChild(link);
                });
            }
            if (!checkWasSuccessful) {
                throw new Error('Cross-origin limit reached');
            }
            markAsLoadable(request.url);
        }
        try {
            if (request.responseType === 'data-url') {
                return await loadAsDataURL(request.url, request.mimeType, request.origin, forceCache, originLoadable);
            }
            return await loadAsText(request.url, request.mimeType, request.origin, forceCache, originLoadable);
        } catch (err) {
            countRequestFailure(request.origin, forceCache);
            throw err;
        }
    }
    return new Promise<string>((resolve, reject) => {
        const id = generateUID();
        resolvers.set(id, resolve);
        rejectors.set(id, reject);
        const data = {...request, originLoadable};
        chrome.runtime.sendMessage<MessageCStoBG>({type: MessageTypeCStoBG.FETCH, data, id});
    });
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

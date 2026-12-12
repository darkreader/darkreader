import type {MessageBGtoCS, MessageCStoBG} from '../../definitions';
import {MessageTypeBGtoCS, MessageTypeCStoBG} from '../../utils/message';
import {countRequestFailure, hasTooManyFailures, loadAsDataURL, loadAsText, shouldIgnoreCors} from '../../utils/network';
import {generateUID} from '../../utils/uid';

declare const __FIREFOX_MV2__: boolean;
declare const __CHROMIUM_MV3__: boolean;

interface FetchRequest {
    url: string;
    responseType: 'data-url' | 'text';
    mimeType?: string;
    origin: string;
}

const resolvers = new Map<string, (data: string) => void>();
const rejectors = new Map<string, (reason?: any) => void>();

export async function bgFetch(request: FetchRequest): Promise<string> {
    if ((window as any).DarkReader?.Plugins?.fetch) {
        return (window as any).DarkReader.Plugins.fetch(request);
    }
    const parsedURL = new URL(request.url);
    if (parsedURL.origin !== request.origin && shouldIgnoreCors(parsedURL)) {
        throw new Error('Cross-origin limit reached');
    }
    if (__FIREFOX_MV2__) {
        if (hasTooManyFailures(request.origin)) {
            throw new Error(`Too many failed requests for ${request.origin}`);
        }
        const forceCache = !chrome?.extension?.inIncognitoContext;
        try {
            if (request.responseType === 'data-url') {
                return await loadAsDataURL(request.url, request.mimeType, request.origin, forceCache);
            }
            return await loadAsText(request.url, request.mimeType, request.origin, forceCache);
        } catch (err) {
            countRequestFailure(request.origin);
            throw err;
        }
    }
    return new Promise<string>((resolve, reject) => {
        const id = generateUID();
        resolvers.set(id, resolve);
        rejectors.set(id, reject);
        const fail = (error: unknown) => {
            if (rejectors.has(id)) {
                resolvers.delete(id);
                rejectors.delete(id);
                reject(error);
            }
        };
        try {
            const sent = chrome.runtime.sendMessage<MessageCStoBG>({type: MessageTypeCStoBG.FETCH, data: request, id});
            if (__CHROMIUM_MV3__) {
                sent.catch(fail);
            }
        } catch (error) {
            fail(error);
        }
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

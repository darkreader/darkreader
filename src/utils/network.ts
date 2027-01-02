import {isFirefox} from './platform';
import {getDuration} from './time';

declare const __FIREFOX_MV2__: boolean;
declare const __THUNDERBIRD__: boolean;
declare const __TEST__: boolean;

declare const content: {fetch: typeof fetch};

declare global {
    interface RequestInit {
        targetAddressSpace?: string;
    }
}

export const REDIRECT_ERROR = 'Redirect was not followed';

const removeTrailingDot = (host: string) => host.replace(/\.$/, '');

function isSameSite(hostA: string, hostB: string): boolean {
    const labelsA = removeTrailingDot(hostA).split('.').reverse();
    const labelsB = removeTrailingDot(hostB).split('.').reverse();
    const [topLevel, secondLevel = ''] = labelsA;
    const hasLongSuffix = topLevel.length === 2 && secondLevel.length <= 3;
    const count = hasLongSuffix ? 3 : 2;
    return labelsA.slice(0, count).join('.') === labelsB.slice(0, count).join('.');
}

function isSameHostOrSubdomain(resourceHost: string, pageHost: string): boolean {
    const resource = removeTrailingDot(resourceHost);
    const page = removeTrailingDot(pageHost).replace(/^www\./, '');
    return resource === page || resource.endsWith(`.${page}`);
}

export function isBlockedByResourcePolicy(policy: string | null, url: string, pageOrigin: string | undefined, hasServiceWorker = false): boolean {
    const value = policy?.trim();
    if (!pageOrigin || (value !== 'same-origin' && value !== 'same-site')) {
        return false;
    }
    try {
        const resourceURL = new URL(url);
        const pageURL = new URL(pageOrigin);
        if (value === 'same-origin') {
            return resourceURL.origin !== pageURL.origin;
        }
        if (hasServiceWorker && !isSameHostOrSubdomain(resourceURL.hostname, pageURL.hostname)) {
            return true;
        }
        return !isSameSite(resourceURL.hostname, pageURL.hostname);
    } catch (err) {
        return true;
    }
}

async function getOKResponse(url: string, mimeType: string | undefined, origin: string | undefined, forceCache: boolean | undefined, originLoadable: boolean | undefined, rejectRedirect?: boolean, pageOrigin = origin, hasServiceWorker?: boolean): Promise<Response> {
    const sameOrigin = origin && url.startsWith(`${origin}/`);
    const cache: RequestCache = forceCache === false || !sameOrigin ? 'no-store' : 'force-cache';
    const credentials = sameOrigin ? undefined : 'omit';
    const redirect = mimeType === 'text/css' ? 'manual' : 'error';
    const referrer = origin && (sameOrigin ? origin : '');
    const targetAddressSpace = (!__TEST__ && originLoadable === false) ? 'public' : undefined;
    let response = await fetch(
        url,
        {
            cache,
            credentials,
            referrer,
            redirect,
            targetAddressSpace,
        },
    );

    if (response.type === 'opaqueredirect') {
        if (rejectRedirect) {
            throw new Error(REDIRECT_ERROR);
        }
        response = (__FIREFOX_MV2__ || __THUNDERBIRD__) ? await contentFetchRedirect(url, cache) : await fetch(
            url,
            {
                cache,
                credentials: 'omit',
                referrer,
                targetAddressSpace: 'public',
            },
        );
    }

    // Firefox bug, content type is "application/x-unknown-content-type"
    if (isFirefox && mimeType === 'text/css' && url.startsWith('moz-extension://') && url.endsWith('.css')) {
        return response;
    }

    const resourcePolicy = response.headers.get('Cross-Origin-Resource-Policy');
    if (!sameOrigin && isBlockedByResourcePolicy(resourcePolicy, response.url || url, pageOrigin, hasServiceWorker)) {
        throw new Error(`Cross-origin loading is not allowed for ${url}`);
    }

    const contentType = response.headers.get('Content-Type');
    if (mimeType && !(contentType === mimeType || contentType?.startsWith(`${mimeType};`))) {
        throw new Error(`Mime type mismatch when loading ${url}`);
    }

    if (response.redirected && response.url && isRestrictedURL(new URL(response.url))) {
        throw new Error('Cross-origin limit reached');
    }

    if (!response.ok) {
        throw new Error(`Unable to load ${url} ${response.status} ${response.statusText}`);
    }

    return response;
}

export async function loadAsDataURL(url: string, mimeType?: string, origin?: string, forceCache?: boolean, originLoadable?: boolean, pageOrigin?: string, hasServiceWorker?: boolean): Promise<string> {
    const response = await getOKResponse(url, mimeType, origin, forceCache, originLoadable, false, pageOrigin, hasServiceWorker);
    return await readResponseAsDataURL(response);
}

export async function loadAsBlob(url: string, mimeType?: string, origin?: string, forceCache?: boolean, originLoadable?: boolean): Promise<Blob> {
    const response = await getOKResponse(url, mimeType, origin, forceCache, originLoadable);
    return await response.blob();
}

export async function readResponseAsDataURL(response: Response): Promise<string> {
    const blob = await response.blob();
    const dataURL = await (new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    }));
    return dataURL;
}

export async function loadAsText(url: string, mimeType?: string, origin?: string, forceCache?: boolean, originLoadable?: boolean, rejectRedirect?: boolean, pageOrigin?: string, hasServiceWorker?: boolean): Promise<string> {
    const response = await getOKResponse(url, mimeType, origin, forceCache, originLoadable, rejectRedirect, pageOrigin, hasServiceWorker);
    return await response.text();
}

const FAILURE_THRESHOLD = 16;
const FAILURE_TTL = getDuration({minutes: 10});
const failureCounters = new Map<string, number>();
const failureExpires = new Map<string, number>();

function getFailureKey(origin: string, forceCache: boolean) {
    return `${forceCache ? 'c' : 'n'} ${origin}`;
}

export function hasTooManyFailures(origin: string, forceCache: boolean): boolean {
    const key = getFailureKey(origin, forceCache);
    const failures = failureCounters.get(key);
    if (failures == null) {
        return false;
    }
    if (Date.now() > (failureExpires.get(key) ?? 0)) {
        failureCounters.delete(key);
        failureExpires.delete(key);
        return false;
    }
    return failures >= FAILURE_THRESHOLD;
}

export function countRequestFailure(origin: string, forceCache: boolean): void {
    const key = getFailureKey(origin, forceCache);
    const now = Date.now();
    const expires = failureExpires.get(key) ?? 0;
    failureCounters.set(key, now > expires ? 1 : (failureCounters.get(key) ?? 0) + 1);
    failureExpires.set(key, now + FAILURE_TTL);
}

const REDIRECT_TIMEOUT = 10000;

async function contentFetchRedirect(url: string, cache: RequestCache): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REDIRECT_TIMEOUT);
    try {
        return await content.fetch(url, {
            mode: 'cors',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache,
            signal: controller.signal,
        });
    } finally {
        clearTimeout(timeout);
    }
}

const MAX_CORS_HOSTS = 16;
const corsHosts = new Set<string>();
const checkedOrigins = new Set<string>();
const localAliases = [
    '127-0-0-1.org.uk',
    '42foo.com',
    'domaincontrol.com',
    'fbi.com',
    'fuf.me',
    'lacolhost.com',
    'local.sisteminha.com',
    'localfabriek.nl',
    'localhost',
    'localhst.co.uk',
    'localmachine.info',
    'localmachine.name',
    'localtest.me',
    'lvh.me',
    'mouse-potato.com',
    'nip.io',
    'sslip.io',
    'vcap.me',
    'xip.io',
    'yoogle.com',
];
const localSubDomains = [
    '.corp',
    '.direct',
    '.home',
    '.internal',
    '.intranet',
    '.lan',
    '.local',
    '.localdomain',
    '.test',
    '.zz',
    ...localAliases.map((alias) => `.${alias}`),
];

function isIPHost(hostname: string): boolean {
    if (hostname.startsWith('[')) {
        return true;
    }
    const labels = hostname.split('.');
    const last = labels[labels.length - 1];
    return /^(0x[0-9a-f]+|\d+)$/i.test(last);
}

export function isRestrictedURL(url: URL): boolean {
    if (__TEST__) {
        return false;
    }
    return (
        url.protocol !== 'https:' ||
        url.port !== '' ||
        isLocalURL(url)
    );
}

export function isLocalURL(url: URL): boolean {
    if (__TEST__ || !['http:', 'https:'].includes(url.protocol)) {
        return false;
    }
    let hostname = url.hostname.replace(/\.+/g, '.');
    if (hostname.endsWith('.')) {
        hostname = hostname.slice(0, -1);
    }
    return (
        !hostname.includes('.') ||
        localAliases.includes(hostname) ||
        localSubDomains.some((sub) => hostname.endsWith(sub)) ||
        isIPHost(hostname)
    );
}

export function shouldIgnoreCors(url: URL): boolean {
    if (__TEST__) {
        return false;
    }
    const {host} = url;
    if (!corsHosts.has(host)) {
        corsHosts.add(host);
    }
    if (checkedOrigins.has(url.origin)) {
        return false;
    }
    if (corsHosts.size >= MAX_CORS_HOSTS || isRestrictedURL(url)) {
        return true;
    }
    checkedOrigins.add(url.origin);
    return false;
}

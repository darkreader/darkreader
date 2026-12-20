import {isFirefox} from './platform';
import {getDuration} from './time';

declare const __TEST__: boolean;

declare global {
    interface RequestInit {
        targetAddressSpace?: string;
    }
}

async function getOKResponse(url: string, mimeType: string | undefined, origin: string | undefined, forceCache: boolean | undefined): Promise<Response> {
    const cache: RequestCache = forceCache === false ? 'no-store' : 'force-cache';
    const sameOrigin = origin && url.startsWith(`${origin}/`);
    const credentials = sameOrigin ? undefined : 'omit';
    const redirect = mimeType === 'text/css' ? (sameOrigin ? 'manual' : undefined) : 'error';
    // const targetAddressSpace = __TEST__ || sameOrigin ? undefined : 'public';
    let response = await fetch(
        url,
        {
            cache,
            credentials,
            referrer: origin,
            redirect,
            // targetAddressSpace,
        },
    );

    if (response.type === 'opaqueredirect') {
        response = await fetch(
            url,
            {
                cache,
                credentials: 'omit',
                referrer: origin,
            },
        );
    }

    // Firefox bug, content type is "application/x-unknown-content-type"
    if (isFirefox && mimeType === 'text/css' && url.startsWith('moz-extension://') && url.endsWith('.css')) {
        return response;
    }

    const contentType = response.headers.get('Content-Type');
    if (mimeType && !(contentType === mimeType || contentType?.startsWith(`${mimeType};`))) {
        throw new Error(`Mime type mismatch when loading ${url}`);
    }

    if (response.redirected && response.url && shouldIgnoreCors(new URL(response.url))) {
        throw new Error('Cross-origin limit reached');
    }

    if (!response.ok) {
        throw new Error(`Unable to load ${url} ${response.status} ${response.statusText}`);
    }

    return response;
}

export async function loadAsDataURL(url: string, mimeType?: string, origin?: string, forceCache?: boolean): Promise<string> {
    const response = await getOKResponse(url, mimeType, origin, forceCache);
    return await readResponseAsDataURL(response);
}

export async function loadAsBlob(url: string, mimeType?: string, origin?: string, forceCache?: boolean): Promise<Blob> {
    const response = await getOKResponse(url, mimeType, origin, forceCache);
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

export async function loadAsText(url: string, mimeType?: string, origin?: string, forceCache?: boolean): Promise<string> {
    const response = await getOKResponse(url, mimeType, origin, forceCache);
    return await response.text();
}

const FAILURE_THRESHOLD = 16;
const FAILURE_TTL = getDuration({minutes: 10});
const MAX_FAILURE_ENTRIES = 256;

interface FailureStore {
    counters: Map<string, number>;
    expires: Map<string, number>;
}

// Keep file: and web (HTTP(S)) failure counters in separate stores, each with
// its own cap. Sharing one map let many distinct local files evict still-active
// web-origin limits (and the other way around).
const fileFailures: FailureStore = {counters: new Map(), expires: new Map()};
const webFailures: FailureStore = {counters: new Map(), expires: new Map()};

function getFailureStore(key: string): FailureStore {
    try {
        if (new URL(key).protocol === 'file:') {
            return fileFailures;
        }
    } catch {
        // Not a parseable URL (e.g. the opaque origin "null"): treat as web.
    }
    return webFailures;
}

function cleanupExpiredFailures(store: FailureStore): void {
    const now = Date.now();
    for (const [key, expires] of store.expires) {
        if (now > expires) {
            store.expires.delete(key);
            store.counters.delete(key);
        }
    }
}

function evictOldestFailures(store: FailureStore): void {
    // Map preserves insertion order, so the first entries are the oldest.
    while (store.counters.size > MAX_FAILURE_ENTRIES) {
        const oldestKey = store.counters.keys().next().value;
        if (oldestKey == null) {
            break;
        }
        store.counters.delete(oldestKey);
        store.expires.delete(oldestKey);
    }
}

export function hasTooManyFailures(key: string): boolean {
    const store = getFailureStore(key);
    const failures = store.counters.get(key);
    if (failures == null) {
        return false;
    }
    if (Date.now() > (store.expires.get(key) ?? 0)) {
        store.counters.delete(key);
        store.expires.delete(key);
        return false;
    }
    return failures >= FAILURE_THRESHOLD;
}

export function countRequestFailure(key: string): void {
    const store = getFailureStore(key);
    const now = Date.now();
    const expires = store.expires.get(key) ?? 0;
    store.counters.set(key, now > expires ? 1 : (store.counters.get(key) ?? 0) + 1);
    store.expires.set(key, now + FAILURE_TTL);

    // Prevent unbounded growth per store: drop expired entries, then evict the
    // oldest ones if still over the cap (e.g. many distinct file:// URLs).
    if (store.counters.size > MAX_FAILURE_ENTRIES) {
        cleanupExpiredFailures(store);
        evictOldestFailures(store);
    }
}

/**
 * Determines if a stylesheet should be routed through background script.
 * Exported for testing.
 */
export function shouldRouteViaBackground(protocol: string, isChromiumBuild: boolean): boolean {
    // file:// URLs: Chromium extension builds route through bgFetch to bypass CORS
    // (Chromium treats file:// origin as opaque "null", blocking fetch from content scripts).
    // Firefox and non-extension builds (npm darkreader package) use direct loadAsText path.
    return isChromiumBuild && protocol === 'file:';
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

export function shouldIgnoreCors(url: URL) {
    if (__TEST__) {
        return false;
    }
    const {host, port, protocol} = url;
    const hostname = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
    if (!corsHosts.has(host)) {
        corsHosts.add(host);
    }
    if (checkedOrigins.has(url.origin)) {
        return false;
    }
    if (
        corsHosts.size >= MAX_CORS_HOSTS ||
        protocol !== 'https:' ||
        port !== '' ||
        localAliases.includes(hostname) ||
        localSubDomains.some((sub) => hostname.endsWith(sub)) ||
        isIPHost(hostname)
    ) {
        return true;
    }
    checkedOrigins.add(url.origin);
    return false;
}

import {isFirefox, isEdge} from '../../utils/platform';
import {getDuration} from '../../utils/time';
import {isPDF} from '../../utils/url';

export function canInjectScript(url: string | null | undefined): boolean {
    if (url === 'about:blank') {
        return false;
    }
    if (isFirefox) {
        return Boolean(url
            && !url.startsWith('about:')
            && !url.startsWith('moz')
            && !url.startsWith('view-source:')
            && !url.startsWith('resource:')
            && !url.startsWith('chrome:')
            && !url.startsWith('jar:')
            && !url.startsWith('https://addons.mozilla.org/')
            && !isPDF(url)
        );
    }
    if (isEdge) {
        return Boolean(url
            && !url.startsWith('chrome')
            && !url.startsWith('data')
            && !url.startsWith('devtools')
            && !url.startsWith('edge')
            && !url.startsWith('https://chrome.google.com/webstore')
            && !url.startsWith('https://chromewebstore.google.com/')
            && !url.startsWith('https://microsoftedge.microsoft.com/addons')
            && !url.startsWith('view-source')
        );
    }
    return Boolean(url
        && !url.startsWith('chrome')
        && !url.startsWith('https://chrome.google.com/webstore')
        && !url.startsWith('https://chromewebstore.google.com/')
        && !url.startsWith('data')
        && !url.startsWith('devtools')
        && !url.startsWith('view-source')
    );
}

const MAX_SPLIT_COUNT = 32;

function isValidSplitCount(count: any) {
    return typeof count === 'number' && Number.isInteger(count) && count > 0 && count <= MAX_SPLIT_COUNT;
}

export async function readSyncStorage<T extends {[key: string]: any}>(defaults: T): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
        chrome.storage.sync.get(null, (sync: any) => {
            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                resolve(null);
                return;
            }

            syncRecordPartCounts.clear();

            for (const key in sync) {
                // Just to be sure: https://github.com/darkreader/darkreader/issues/7270
                // The value of sync[key] shouldn't be null.
                if (!sync[key]) {
                    continue;
                }
                const metaKeysCount = sync[key].__meta_split_count;
                if (!metaKeysCount) {
                    continue;
                }
                if (!isValidSplitCount(metaKeysCount)) {
                    console.error(`sync[${key}]: Wrong number of record parts`);
                    resolve(null);
                    return;
                }
                syncRecordPartCounts.set(key, metaKeysCount);

                let string = '';
                for (let i = 0; i < metaKeysCount; i++) {
                    string += sync[getSplitKey(key, i)];
                    delete sync[getSplitKey(key, i)];
                }
                try {
                    sync[key] = JSON.parse(string);
                } catch (error) {
                    console.error(`sync[${key}]: Could not parse record from sync storage: ${string.slice(0, 1024)}`);
                    resolve(null);
                    return;
                }
            }

            sync = {
                ...defaults,
                ...sync,
            };

            resolve(sync);
        });
    });
}

export async function readLocalStorage<T extends {[key: string]: any}>(defaults: T): Promise<T> {
    return new Promise<T>((resolve) => {
        chrome.storage.local.get(defaults, (local: any) => {
            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                resolve(defaults);
                return;
            }

            for (const key in defaults) {
                const count = local[key]?.__meta_split_count;
                if (count && !isValidSplitCount(count)) {
                    console.error(`${key}: Wrong number of record parts in local storage`);
                    local[key] = defaults[key];
                }
            }

            // Recover failed records
            const splitKeys = Object.keys(defaults).filter((key) => local[key] && local[key].__meta_split_count);
            if (splitKeys.length === 0) {
                resolve(local as T);
                return;
            }

            const partKeys: string[] = [];
            for (const key of splitKeys) {
                for (let i = 0; i < local[key].__meta_split_count; i++) {
                    partKeys.push(getSplitKey(key, i));
                }
            }

            chrome.storage.local.get(partKeys, (parts: any) => {
                if (chrome.runtime.lastError) {
                    console.error(chrome.runtime.lastError.message);
                    for (const key of splitKeys) {
                        local[key] = defaults[key];
                    }
                    resolve(local as T);
                    return;
                }

                const repaired: {[key: string]: any} = {};
                for (const key of splitKeys) {
                    let string = '';
                    for (let i = 0; i < local[key].__meta_split_count; i++) {
                        string += parts[getSplitKey(key, i)];
                    }
                    try {
                        local[key] = JSON.parse(string);
                    } catch (error) {
                        console.error(`${key}: Could not recover split record from local storage`);
                        local[key] = defaults[key];
                    }
                    repaired[key] = local[key];
                }

                chrome.storage.local.set(repaired, () => {
                    if (chrome.runtime.lastError) {
                        console.error(chrome.runtime.lastError.message);
                    }
                    chrome.storage.local.remove(partKeys, () => {
                        if (chrome.runtime.lastError) {
                            console.error(chrome.runtime.lastError.message);
                        }
                        resolve(local as T);
                    });
                });
            });
        });
    });
}

function getSplitKey(key: string, index: number): string {
    return `${key}_${index.toString(36)}`;
}

// Record size as measured by the browser
function getSyncRecordSize(key: string, value: any): number {
    return key.length + new TextEncoder().encode(JSON.stringify(value)).length;
}

const syncRecordPartCounts = new Map<string, number>();

function prepareSyncStorage<T extends {[key: string]: any}>(values: T): {[key: string]: any} {
    const prepared: {[key: string]: any} = {...values};
    // Firefox doesn't expose the constant but uses the same value
    const quota = chrome.storage.sync.QUOTA_BYTES_PER_ITEM ?? 8192;
    for (const key in values) {
        const value = values[key];
        // The maximum size of any one item that each extension is allowed to store in the sync storage area,
        // as measured by the JSON stringification of the item's value plus the length of its key.
        // Source: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/sync
        if (getSyncRecordSize(key, value) > quota) {
            const string = JSON.stringify(value);
            let count = 0;
            for (let start = 0; start < string.length; count++) {
                const partKey = getSplitKey(key, count);
                let end = Math.min(string.length, start + quota);
                let excess: number;
                while ((excess = getSyncRecordSize(partKey, string.substring(start, end)) - quota) > 0) {
                    end -= Math.min(excess, Math.ceil((end - start) / 2));
                }
                prepared[partKey] = string.substring(start, end);
                start = end;
            }
            prepared[key] = {
                __meta_split_count: count,
            };
        }
    }
    return prepared;
}

export async function writeSyncStorage<T extends {[key: string]: any}>(values: T): Promise<void> {
    const packaged = prepareSyncStorage(values);

    await new Promise<void>((resolve, reject) => {
        chrome.storage.sync.set(packaged, () => {
            if (chrome.runtime.lastError) {
                reject(chrome.runtime.lastError);
                return;
            }
            resolve();
        });
    });

    const stale: string[] = [];
    for (const key of Object.keys(values)) {
        const prevCount = syncRecordPartCounts.get(key) ?? 0;
        const count = (packaged[key] && packaged[key].__meta_split_count) || 0;
        for (let i = count; i < prevCount; i++) {
            stale.push(getSplitKey(key, i));
        }
        if (count > 0) {
            syncRecordPartCounts.set(key, count);
        } else {
            syncRecordPartCounts.delete(key);
        }
    }
    if (stale.length > 0) {
        await new Promise<void>((resolve) => {
            chrome.storage.sync.remove(stale, () => {
                if (chrome.runtime.lastError) {
                    console.error(chrome.runtime.lastError.message);
                }
                resolve();
            });
        });
    }
}

export async function writeLocalStorage<T extends {[key: string]: any}>(values: T): Promise<void> {
    return new Promise<void>((resolve) => {
        chrome.storage.local.set(values, () => {
            resolve();
        });
    });
}

export async function removeSyncStorage(keys: string[]): Promise<void> {
    return new Promise<void>((resolve) => {
        chrome.storage.sync.remove(keys, () => {
            resolve();
        });
    });
}

export async function removeLocalStorage(keys: string[]): Promise<void> {
    return new Promise<void>((resolve) => {
        chrome.storage.local.remove(keys, () => {
            resolve();
        });
    });
}

export async function getCommands(): Promise<chrome.commands.Command[]> {
    return new Promise<chrome.commands.Command[]>((resolve) => {
        if (!chrome.commands) {
            resolve([]);
            return;
        }
        chrome.commands.getAll((commands) => {
            if (commands) {
                resolve(commands);
            } else {
                resolve([]);
            }
        });
    });
}

export function keepListeningToEvents(): () => void {
    let intervalId = 0;
    const keepHopeAlive = () => {
        intervalId = setInterval(chrome.runtime.getPlatformInfo, getDuration({seconds: 10}));
    };
    chrome.runtime.onStartup.addListener(keepHopeAlive);
    keepHopeAlive();
    const stopListening = () => {
        clearInterval(intervalId);
        chrome.runtime.onStartup.removeListener(keepHopeAlive);
    };
    return stopListening;
}

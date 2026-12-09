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

export async function readSyncStorage<T extends {[key: string]: any}>(defaults: T): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
        chrome.storage.sync.get(null, (sync: any) => {
            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                resolve(null);
                return;
            }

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

                let string = '';
                for (let i = 0; i < metaKeysCount; i++) {
                    string += sync[`${key}_${i.toString(36)}`];
                    delete sync[`${key}_${i.toString(36)}`];
                }
                try {
                    sync[key] = JSON.parse(string);
                } catch (error) {
                    console.error(`sync[${key}]: Could not parse record from sync storage: ${string}`);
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

            // Recover failed records
            const splitKeys = Object.keys(defaults).filter((key) => local[key] && local[key].__meta_split_count);
            if (splitKeys.length === 0) {
                resolve(local as T);
                return;
            }

            chrome.storage.local.get(null, (all: any) => {
                if (chrome.runtime.lastError) {
                    console.error(chrome.runtime.lastError.message);
                    for (const key of splitKeys) {
                        local[key] = defaults[key];
                    }
                    resolve(local as T);
                    return;
                }

                const repaired: {[key: string]: any} = {};
                const stale: string[] = [];
                for (const key of splitKeys) {
                    const count = all[key] && all[key].__meta_split_count;
                    if (!count) {
                        local[key] = defaults[key];
                        repaired[key] = defaults[key];
                        continue;
                    }
                    let string = '';
                    for (let i = 0; i < count; i++) {
                        string += all[`${key}_${i.toString(36)}`];
                        stale.push(`${key}_${i.toString(36)}`);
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
                    if (stale.length === 0) {
                        resolve(local as T);
                        return;
                    }
                    chrome.storage.local.remove(stale, () => {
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

// Record size as measured by the browser
function getSyncRecordSize(key: string, value: any): number {
    return key.length + new TextEncoder().encode(JSON.stringify(value)).length;
}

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
                const partKey = `${key}_${count.toString(36)}`;
                let end = Math.min(string.length, start + quota);
                let excess: number;
                // Escaped characters take more space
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
    const keys = Object.keys(values);

    const prevCounts = await new Promise<{[key: string]: number}>((resolve) => {
        chrome.storage.sync.get(keys, (stored: any) => {
            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                resolve({});
                return;
            }
            const counts: {[key: string]: number} = {};
            for (const key of keys) {
                const count = stored && stored[key] && stored[key].__meta_split_count;
                if (count) {
                    counts[key] = count;
                }
            }
            resolve(counts);
        });
    });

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

    // Remove parts left by longer values
    const stale: string[] = [];
    for (const key of keys) {
        const prevCount = prevCounts[key] ?? 0;
        const count = (packaged[key] && packaged[key].__meta_split_count) || 0;
        for (let i = count; i < prevCount; i++) {
            stale.push(`${key}_${i.toString(36)}`);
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

/**
 * Validation for privileged `file:` stylesheet fetches handled by the
 * tab-manager FETCH handler.
 *
 * Non-file requests are not privileged and are left to the existing flow.
 * A `file:` URL is only allowed when it comes from a `file:` document and
 * asks for a CSS text response, because content scripts cannot fetch local
 * files directly in Chromium.
 */

export interface FileFetchValidationParams {
    url: string;
    senderUrl: string;
    mimeType?: string;
    responseType: string;
}

export type FileFetchValidationResult = {allowed: true} | {allowed: false; error: string};

function getURLProtocol(value: string): string {
    try {
        return new URL(value).protocol;
    } catch {
        return '';
    }
}

function isFileURL(value: string): boolean {
    return getURLProtocol(value) === 'file:';
}

export function validateFileFetchRequest({url, senderUrl, mimeType, responseType}: FileFetchValidationParams): FileFetchValidationResult {
    if (!isFileURL(url)) {
        return {allowed: true};
    }
    if (!isFileURL(senderUrl)) {
        return {allowed: false, error: 'file: requests only allowed from file: pages'};
    }
    if (mimeType !== 'text/css') {
        return {allowed: false, error: 'file: requests only allowed for text/css'};
    }
    if (responseType !== 'text') {
        return {allowed: false, error: 'file: requests only allowed for text responses'};
    }
    return {allowed: true};
}

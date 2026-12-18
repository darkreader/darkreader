import {validateFileFetchRequest} from '../../../src/background/utils/fetch-validation';
import type {FileFetchValidationParams} from '../../../src/background/utils/fetch-validation';

function validate(overrides: Partial<FileFetchValidationParams> = {}) {
    return validateFileFetchRequest({
        url: 'file:///styles/site.css',
        senderUrl: 'file:///pages/index.html',
        mimeType: 'text/css',
        responseType: 'text',
        ...overrides,
    });
}

describe('validateFileFetchRequest', () => {
    it('allows a file: stylesheet text request from a file: page', () => {
        expect(validate()).toEqual({allowed: true});
    });

    it('allows non-file requests, which are not privileged', () => {
        expect(validate({url: 'https://example.com/style.css', senderUrl: 'https://example.com/'})).toEqual({allowed: true});
        expect(validate({url: 'data:text/css,body{}', senderUrl: 'file:///page.html'})).toEqual({allowed: true});
    });

    it('rejects a file: request when the sender URL is missing', () => {
        expect(validate({senderUrl: ''})).toEqual({
            allowed: false,
            error: 'file: requests only allowed from file: pages',
        });
    });

    it('rejects a file: request from a non-file sender', () => {
        expect(validate({senderUrl: 'https://example.com/page.html'})).toEqual({
            allowed: false,
            error: 'file: requests only allowed from file: pages',
        });
        expect(validate({senderUrl: 'chrome-extension://abc/page.html'})).toEqual({
            allowed: false,
            error: 'file: requests only allowed from file: pages',
        });
    });

    it('rejects a file: request with a non-CSS mime type', () => {
        expect(validate({mimeType: 'text/plain'})).toEqual({
            allowed: false,
            error: 'file: requests only allowed for text/css',
        });
        expect(validate({mimeType: undefined})).toEqual({
            allowed: false,
            error: 'file: requests only allowed for text/css',
        });
    });

    it('rejects a file: request that does not ask for a text response', () => {
        expect(validate({responseType: 'data-url'})).toEqual({
            allowed: false,
            error: 'file: requests only allowed for text responses',
        });
    });

    it('detects the FILE: protocol case-insensitively', () => {
        expect(validate({url: 'FILE:///styles/site.css', senderUrl: 'FILE:///pages/index.html'})).toEqual({allowed: true});
    });

    it('treats unparseable URLs as non-file and rejects them as a sender', () => {
        // Covers the getURLProtocol catch branch for both fields.
        expect(validate({url: 'not a url'})).toEqual({allowed: true});
        expect(validate({senderUrl: 'not a url'})).toEqual({
            allowed: false,
            error: 'file: requests only allowed from file: pages',
        });
    });
});

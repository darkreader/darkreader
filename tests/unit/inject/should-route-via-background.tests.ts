import {shouldRouteViaBackground} from '../../../src/utils/network';

function protocolOf(url: string): string {
    return new URL(url).protocol;
}

describe('shouldRouteViaBackground', () => {
    describe('file:// URLs', () => {
        it('routes file:// through background in Chromium builds', () => {
            expect(shouldRouteViaBackground(protocolOf('file:///C:/styles/site.css'), true)).toBe(true);
        });

        it('does not route file:// through background in non-Chromium builds', () => {
            expect(shouldRouteViaBackground(protocolOf('file:///C:/styles/site.css'), false)).toBe(false);
        });

        it('normalizes uppercase FILE:// via URL parsing', () => {
            expect(protocolOf('FILE:///C:/styles/site.css')).toBe('file:');
            expect(shouldRouteViaBackground(protocolOf('FILE:///C:/styles/site.css'), true)).toBe(true);
        });
    });

    describe('http(s) URLs', () => {
        it('does not route same-origin http URLs through background', () => {
            expect(shouldRouteViaBackground(protocolOf('http://example.com/style.css'), true)).toBe(false);
            expect(shouldRouteViaBackground(protocolOf('http://example.com/style.css'), false)).toBe(false);
        });

        it('does not route cross-origin http URLs through background', () => {
            expect(shouldRouteViaBackground(protocolOf('http://cdn.other.test/style.css'), true)).toBe(false);
            expect(shouldRouteViaBackground(protocolOf('http://cdn.other.test/style.css'), false)).toBe(false);
        });

        it('does not route https URLs through background', () => {
            expect(shouldRouteViaBackground(protocolOf('https://example.com/style.css'), true)).toBe(false);
            expect(shouldRouteViaBackground(protocolOf('https://cdn.other.test/style.css'), false)).toBe(false);
        });
    });

    describe('other protocols', () => {
        it('does not route extension, data or blob URLs through background', () => {
            expect(shouldRouteViaBackground(protocolOf('chrome-extension://abc/style.css'), true)).toBe(false);
            expect(shouldRouteViaBackground(protocolOf('moz-extension://abc/style.css'), true)).toBe(false);
            expect(shouldRouteViaBackground('data:', true)).toBe(false);
            expect(shouldRouteViaBackground('blob:', true)).toBe(false);
        });
    });
});

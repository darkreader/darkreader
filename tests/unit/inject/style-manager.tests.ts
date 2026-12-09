import {shouldLoadStylesheetViaBackground} from '../../../src/utils/url';

describe('shouldLoadStylesheetViaBackground', () => {
    it('returns true for file:// URLs', () => {
        expect(shouldLoadStylesheetViaBackground('file:///C:/Users/test/page/style.css')).toBe(true);
        expect(shouldLoadStylesheetViaBackground('file:///home/user/style.css')).toBe(true);
        expect(shouldLoadStylesheetViaBackground('file:///path/to/file.css')).toBe(true);
    });

    it('returns false for http:// URLs', () => {
        expect(shouldLoadStylesheetViaBackground('http://example.com/style.css')).toBe(false);
        expect(shouldLoadStylesheetViaBackground('http://localhost:8080/style.css')).toBe(false);
    });

    it('returns false for https:// URLs', () => {
        expect(shouldLoadStylesheetViaBackground('https://example.com/style.css')).toBe(false);
        expect(shouldLoadStylesheetViaBackground('https://cdn.example.com/style.css')).toBe(false);
    });

    it('returns false for data: URLs', () => {
        expect(shouldLoadStylesheetViaBackground('data:text/css,body{color:red}')).toBe(false);
    });

    it('returns false for extension URLs', () => {
        expect(shouldLoadStylesheetViaBackground('chrome-extension://abc123/style.css')).toBe(false);
        expect(shouldLoadStylesheetViaBackground('moz-extension://abc123/style.css')).toBe(false);
    });

    it('returns false for blob: URLs', () => {
        expect(shouldLoadStylesheetViaBackground('blob:https://example.com/abc')).toBe(false);
    });
});

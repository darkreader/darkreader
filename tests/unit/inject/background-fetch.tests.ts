import type * as NetworkModule from '../../../src/inject/dynamic-theme/network';

jest.mock('../../../src/utils/network', () => ({shouldIgnoreCors: () => false}));
jest.mock('../../../src/utils/uid', () => ({generateUID: () => 'request-id'}));

describe('content fetch transport failures', () => {
    const descriptors = new Map<string, PropertyDescriptor | undefined>();
    let send: jest.Mock;
    let bgFetch: typeof NetworkModule.bgFetch;
    function setGlobal(name: string, value: unknown) {
        descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    }
    beforeEach(async () => {
        jest.resetModules();
        send = jest.fn();
        setGlobal('window', {});
        setGlobal('__CHROMIUM_MV3__', true);
        setGlobal('chrome', {runtime: {sendMessage: send, onMessage: {addListener: jest.fn()}}});
        bgFetch = (await import('../../../src/inject/dynamic-theme/network')).bgFetch;
    });
    afterEach(() => {
        descriptors.forEach((descriptor, name) => {
            if (descriptor) {
                Object.defineProperty(globalThis, name, descriptor);
            } else {
                Reflect.deleteProperty(globalThis, name);
            }
        });
        descriptors.clear();
    });
    const request = {url: 'https://example.com/style.css', origin: 'https://example.com', responseType: 'text' as const};
    it('rejects when sending to the service worker fails', async () => {
        send.mockRejectedValue(new Error('No background receiver'));
        await expect(bgFetch(request)).rejects.toThrow('No background receiver');
    });
    it('rejects when the extension context is invalidated synchronously', async () => {
        send.mockImplementation(() => {
            throw new Error('Extension context invalidated');
        });
        await expect(bgFetch(request)).rejects.toThrow('context invalidated');
    });
});

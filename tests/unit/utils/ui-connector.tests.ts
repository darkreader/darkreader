import Connector from '../../../src/ui/connect/connector';

let mockFirefox = false;
jest.mock('../../../src/utils/platform', () => ({get isFirefox() {
    return mockFirefox;
}}));

describe('UI background connection failures', () => {
    afterEach(() => Reflect.deleteProperty(globalThis, 'chrome'));
    it('rejects a missing response instead of throwing while destructuring it', async () => {
        mockFirefox = false;
        Object.defineProperty(globalThis, 'chrome', {configurable: true, value: {runtime: {
            lastError: {message: 'Background unavailable'},
            sendMessage: (_message: unknown, callback: (response?: unknown) => void) => callback(),
        }}});
        await expect(new Connector().getData()).rejects.toThrow('Background unavailable');
    });
    it('reports a Firefox port disconnect with a useful error', async () => {
        mockFirefox = true;
        let disconnect: () => void = () => undefined;
        Object.defineProperty(globalThis, 'chrome', {configurable: true, value: {runtime: {
            lastError: undefined,
            connect: () => ({
                onDisconnect: {addListener: (callback: () => void) => disconnect = callback},
                onMessage: {addListener: jest.fn()},
            }),
        }}});
        const response = new Connector().getData();
        disconnect();
        await expect(response).rejects.toThrow('background connection closed');
    });
});

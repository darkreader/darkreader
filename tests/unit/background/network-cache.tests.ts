import {createFileLoader} from '../../../src/background/utils/network';
import {loadAsText} from '../../../src/utils/network';

jest.mock('../../../src/utils/network', () => ({
    loadAsText: jest.fn(),
    loadAsDataURL: jest.fn(),
    hasTooManyFailures: () => false,
    countRequestFailure: jest.fn(),
}));

describe('network response cache', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        Object.defineProperty(globalThis, 'chrome', {configurable: true, value: {alarms: {create: jest.fn(), onAlarm: {addListener: jest.fn()}}}});
        jest.mocked(loadAsText).mockReset();
    });
    afterEach(() => {
        jest.useRealTimers();
        Reflect.deleteProperty(globalThis, 'chrome');
    });
    it('reloads expired data even if the browser has not fired the cleanup alarm', async () => {
        jest.mocked(loadAsText).mockResolvedValueOnce('old').mockResolvedValueOnce('fresh');
        const loader = createFileLoader();
        const request = {url: 'https://example.com/theme.css', responseType: 'text' as const};
        expect(await loader.get(request)).toEqual({data: 'old'});
        jest.setSystemTime(Date.now() + 11 * 60 * 1000);
        expect(await loader.get(request)).toEqual({data: 'fresh'});
        expect(loadAsText).toHaveBeenCalledTimes(2);
    });
    it('caches empty responses instead of fetching them repeatedly', async () => {
        jest.mocked(loadAsText).mockResolvedValue('');
        const loader = createFileLoader();
        const request = {url: 'https://example.com/empty.css', responseType: 'text' as const};
        expect(await loader.get(request)).toEqual({data: ''});
        expect(await loader.get(request)).toEqual({data: ''});
        expect(loadAsText).toHaveBeenCalledTimes(1);
    });
});

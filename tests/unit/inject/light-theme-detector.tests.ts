import {runLightThemeDetector, stopDarkThemeDetector} from '../../../src/inject/detector';

describe('light-mode background detection', () => {
    const originals = new Map<string, PropertyDescriptor | undefined>();
    let background: string;
    let sheet: {disabled: boolean; ownerNode: {classList: {contains: () => boolean}}};

    function mockGlobal(name: string, value: unknown) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    }

    beforeEach(() => {
        jest.useFakeTimers();
        background = 'rgb(36, 39, 44)';
        const root = {
            style: {backgroundColor: background},
            classList: {contains: () => false},
            dataset: {},
            parentElement: null,
            getRootNode: () => ({}),
        };
        const sample = {parentElement: root, closest: () => null};
        sheet = {disabled: false, ownerNode: {classList: {contains: () => true}}};
        mockGlobal('ShadowRoot', class {});
        mockGlobal('innerWidth', 1024);
        mockGlobal('innerHeight', 768);
        mockGlobal('matchMedia', () => ({addEventListener: jest.fn(), removeEventListener: jest.fn()}));
        mockGlobal('MutationObserver', class {
            observe() { /* No external mutations in this fixture. */ }
            disconnect() { /* No external mutations in this fixture. */ }
        });
        mockGlobal('document', {
            documentElement: root,
            body: null,
            readyState: 'complete',
            styleSheets: [sheet],
            adoptedStyleSheets: [],
            querySelector: () => null,
            elementFromPoint: () => sample,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        });
        mockGlobal('getComputedStyle', (element: unknown) => ({
            backgroundColor: element === root ? background : 'rgba(0, 0, 0, 0)',
            color: element === root ? 'rgb(255, 255, 255)' : 'rgb(24, 26, 27)',
            colorScheme: 'normal',
        }));
    });

    afterEach(() => {
        stopDarkThemeDetector();
        jest.useRealTimers();
        originals.forEach((descriptor, name) => {
            if (descriptor) {
                Object.defineProperty(globalThis, name, descriptor);
            } else {
                Reflect.deleteProperty(globalThis, name);
            }
        });
        originals.clear();
    });

    it('keeps a dark page classified dark when a transparent widget has dark text', () => {
        const callback = jest.fn();
        runLightThemeDetector(callback);
        jest.advanceTimersByTime(1100);
        expect(callback.mock.calls).toEqual([[true]]);
        expect(sheet.disabled).toBe(false);
    });

    it('preserves a light native background despite a transparent dark-text sample', () => {
        background = 'rgb(255, 255, 255)';
        const callback = jest.fn();
        runLightThemeDetector(callback);
        jest.advanceTimersByTime(1100);
        expect(callback.mock.calls).toEqual([[false]]);
    });
});

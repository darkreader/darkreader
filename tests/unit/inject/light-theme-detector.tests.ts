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
            backgroundColor: element === (root as unknown as Element) ? background : 'rgba(0, 0, 0, 0)',
            color: element === (root as unknown as Element) ? 'rgb(255, 255, 255)' : 'rgb(24, 26, 27)',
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

    it('keeps a light document classified light when most viewport samples are dark player content', () => {
        background = 'rgb(255, 255, 255)';
        const root = document.documentElement;
        const body = {parentElement: root, classList: {contains: () => false}};
        Object.defineProperty(document, 'body', {configurable: true, value: body});
        const player = {parentElement: body, closest: () => null};
        Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => player});
        jest.spyOn(globalThis, 'getComputedStyle').mockImplementation((element) => ({
            backgroundColor: element === (player as unknown as Element) ? 'rgb(20, 20, 20)' : element === (root as unknown as Element) ? 'rgb(255, 255, 255)' : 'rgba(0, 0, 0, 0)',
            color: 'rgb(0, 0, 0)',
            colorScheme: 'normal',
        }) as CSSStyleDeclaration);
        const callback = jest.fn();
        runLightThemeDetector(callback);
        expect(callback).toHaveBeenCalledWith(false);
    });

    it('preserves a light native background despite a transparent dark-text sample', () => {
        background = 'rgb(255, 255, 255)';
        const callback = jest.fn();
        runLightThemeDetector(callback);
        jest.advanceTimersByTime(1100);
        expect(callback.mock.calls).toEqual([[false]]);
    });
    it('uses the body background when it paints the transparent document canvas', () => {
        const root = document.documentElement;
        const body = {parentElement: root, classList: {contains: () => false}};
        Object.defineProperty(document, 'body', {configurable: true, value: body});
        // Return the root itself so this reproduces the early-loading HTML sample.
        Object.defineProperty(root, 'closest', {configurable: true, value: () => null});
        Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => root});
        const compute = jest.spyOn(globalThis, 'getComputedStyle').mockImplementation((element) => ({
            backgroundColor: element === (body as unknown as Element) ? 'rgb(0, 0, 0)' : 'rgba(0, 0, 0, 0)',
            backgroundImage: 'none',
            color: 'rgb(255, 255, 255)',
            colorScheme: 'normal',
        }) as CSSStyleDeclaration);
        try {
            const callback = jest.fn();
            runLightThemeDetector(callback);
            expect(callback).toHaveBeenCalledWith(true);
        } finally {
            compute.mockRestore();
        }
    });
});

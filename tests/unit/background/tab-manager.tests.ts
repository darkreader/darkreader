import {afterEach, describe, expect, it, jest} from '@jest/globals';

import {MessageTypeCStoBG, MessageTypeUItoBG} from '../../../src/utils/message';
import type * as PlatformModule from '../../../src/utils/platform';

type OnMessageListener = (
    message: any,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
) => any;

async function setupTabManager(isFirefox: boolean) {
    jest.resetModules();

    let messageListener: OnMessageListener | null = null;
    const onColorSchemeChange = jest.fn<(isDark: boolean) => void>();

    (globalThis as any).chrome = {
        runtime: {
            onMessage: {
                addListener: jest.fn((listener: OnMessageListener) => {
                    messageListener = listener;
                }),
            },
        },
        tabs: {
            onRemoved: {
                addListener: jest.fn(),
            },
            sendMessage: jest.fn(),
        },
    };

    jest.doMock('../../../src/utils/platform', () => {
        const actual = jest.requireActual<typeof PlatformModule>('../../../src/utils/platform');
        return {
            ...actual,
            isFirefox,
        };
    });

    const {default: TabManager} = await import('../../../src/background/tab-manager');
    TabManager.init({
        getConnectionMessage: async () => undefined as any,
        getTabMessage: () => ({type: 'none'}) as any,
        onColorSchemeChange,
        waitUntilReady: async () => {},
    });

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    async function sendMessage(
        message: any,
        sender: Partial<chrome.runtime.MessageSender> = {
            frameId: 0,
            url: 'https://example.com/',
            tab: {id: 1, url: 'https://example.com/'} as chrome.tabs.Tab,
        },
    ) {
        messageListener!(message, sender as chrome.runtime.MessageSender, jest.fn());
        await flush();
    }

    return {
        onColorSchemeChange,
        sendMessage,
    };
}

describe('TabManager color scheme handling', () => {
    afterEach(() => {
        delete (globalThis as any).chrome;
        jest.dontMock('../../../src/utils/platform');
        jest.resetModules();
    });

    it('ignores page color-scheme reports on Firefox across connect, resume, and change messages', async () => {
        const {onColorSchemeChange, sendMessage} = await setupTabManager(true);

        await sendMessage({
            type: MessageTypeCStoBG.DOCUMENT_CONNECT,
            scriptId: 'script-1',
            data: {isDark: false},
        });
        await sendMessage({
            type: MessageTypeCStoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: false},
        });
        await sendMessage({
            type: MessageTypeCStoBG.DOCUMENT_RESUME,
            scriptId: 'script-1',
            data: {isDark: false},
        });
        await sendMessage({
            type: MessageTypeCStoBG.DOCUMENT_CONNECT,
            scriptId: 'script-2',
            data: undefined,
        });
        await sendMessage({
            type: MessageTypeUItoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: false},
        }, {frameId: 0} as chrome.runtime.MessageSender);

        expect(onColorSchemeChange).not.toHaveBeenCalled();
    });

    it('forwards top-frame color-scheme reports on non-Firefox platforms and ignores subframes/PiP', async () => {
        const {onColorSchemeChange, sendMessage} = await setupTabManager(false);

        await sendMessage({
            type: MessageTypeCStoBG.DOCUMENT_CONNECT,
            scriptId: 'script-1',
            data: {isDark: true},
        });
        await sendMessage({
            type: MessageTypeCStoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: false},
        });
        await sendMessage({
            type: MessageTypeUItoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: true},
        }, {frameId: 0} as chrome.runtime.MessageSender);

        // Subframe and Picture-in-Picture messages should still be ignored
        await sendMessage({
            type: MessageTypeCStoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: false},
        }, {
            frameId: 1,
            url: 'https://example.com/subframe',
            tab: {id: 1, url: 'https://example.com/'} as chrome.tabs.Tab,
        });
        await sendMessage({
            type: MessageTypeCStoBG.COLOR_SCHEME_CHANGE,
            data: {isDark: false, isPictureInPicture: true},
        });

        expect(onColorSchemeChange).toHaveBeenCalledTimes(3);
        expect(onColorSchemeChange).toHaveBeenNthCalledWith(1, true);
        expect(onColorSchemeChange).toHaveBeenNthCalledWith(2, false);
        expect(onColorSchemeChange).toHaveBeenNthCalledWith(3, true);
    });
});

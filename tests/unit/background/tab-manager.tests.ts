import {beforeAll, beforeEach, describe, expect, jest, test} from '@jest/globals';

import type TabManagerType from '../../../src/background/tab-manager';
import {MessageTypeBGtoCS, MessageTypeCStoBG} from '../../../src/utils/message';

describe('TabManager dark theme detection', () => {
    const tab = {id: 1, url: 'https://www.bilibili.com/'} as chrome.tabs.Tab;
    const active = {tab, frameId: 0, documentId: 'visible', url: tab.url, documentLifecycle: 'active'} as const;
    const prerender = {tab, frameId: 5, documentId: 'prerender', url: 'https://x.com/', documentLifecycle: 'prerender'} as const;
    const detected = {type: MessageTypeCStoBG.DARK_THEME_DETECTED};
    const sendMessage = jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined);
    const setIcon = jest.fn();
    let TabManager: typeof TabManagerType;
    let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0];

    beforeAll(async () => {
        Object.assign(globalThis, {
            __CHROMIUM_MV3__: true,
            chrome: {
                runtime: {onMessage: {addListener: (listener: typeof onMessage) => onMessage = listener}},
                tabs: {onRemoved: {addListener: jest.fn()}, sendMessage},
                storage: {session: null},
            },
        });
        const {default: IconManager} = await import('../../../src/background/icon-manager');
        jest.spyOn(IconManager, 'setIcon').mockImplementation(setIcon);
        TabManager = (await import('../../../src/background/tab-manager')).default;
    });

    async function connect(sender: chrome.runtime.MessageSender, isTopFrame: boolean) {
        await new Promise<void>((resolve) => {
            sendMessage.mockImplementationOnce(async () => resolve());
            onMessage({
                type: MessageTypeCStoBG.DOCUMENT_CONNECT,
                scriptId: `script-${sender.documentId}`,
                data: {isDark: false, isTopFrame, isPictureInPicture: false},
            }, sender, jest.fn());
        });
        sendMessage.mockClear();
        setIcon.mockClear();
    }

    beforeEach(async () => {
        TabManager.init({
            getConnectionMessage: async () => ({type: MessageTypeBGtoCS.ADD_DYNAMIC_THEME}),
            getTabMessage: () => ({type: MessageTypeBGtoCS.CLEAN_UP}),
            onColorSchemeChange: jest.fn(),
            waitUntilReady: () => Promise.resolve(),
        });
        await connect(active, true);
    });

    test.each(['prerender', 'cached', 'pending_deletion'] as const)('ignores detection from a document with lifecycle %s', async (documentLifecycle) => {
        const sender = {...prerender, documentLifecycle};
        await connect(sender, true);

        onMessage(detected, sender, jest.fn());

        expect(TabManager.isTabDarkThemeDetected(tab)).toBeNull();
        expect(sendMessage).not.toHaveBeenCalled();
        expect(setIcon).not.toHaveBeenCalled();
    });

    test('handles detection after a prerender reconnects as the top frame', async () => {
        await connect(prerender, true);
        onMessage(detected, prerender, jest.fn());

        const activated = {...prerender, tab: {...tab, url: prerender.url}, frameId: 0, documentLifecycle: 'active'} as const;
        await connect(activated, true);
        expect(TabManager.getTabDocumentId(tab)).toBe(prerender.documentId);

        onMessage(detected, activated, jest.fn());

        expect(TabManager.isTabDarkThemeDetected(tab)).toBe(true);
        expect(sendMessage).toHaveBeenCalledTimes(1);
        expect(sendMessage).toHaveBeenCalledWith(tab.id, {type: MessageTypeBGtoCS.CLEAN_UP, scriptId: 'script-prerender'}, {documentId: prerender.documentId});
    });

    test.each(['active', undefined] as const)('handles a top frame with documentLifecycle %s', (documentLifecycle) => {
        onMessage(detected, {...active, documentLifecycle}, jest.fn());

        expect(TabManager.isTabDarkThemeDetected(tab)).toBe(true);
        expect(sendMessage).toHaveBeenCalledWith(tab.id, {type: MessageTypeBGtoCS.CLEAN_UP, scriptId: 'script-visible'}, {documentId: active.documentId});
        expect(setIcon).toHaveBeenCalledWith({tabId: tab.id, isActive: false});
    });

    test('cleans up both frames when an active iframe detects a dark theme', async () => {
        const iframe = {...active, frameId: 2, documentId: 'iframe', url: 'https://word-edit.officeapps.live.com/'};
        await connect(iframe, false);

        onMessage(detected, iframe, jest.fn());

        expect(TabManager.isTabDarkThemeDetected(tab)).toBe(true);
        expect(sendMessage).toHaveBeenCalledWith(tab.id, {type: MessageTypeBGtoCS.CLEAN_UP, scriptId: 'script-visible'}, {documentId: active.documentId});
        expect(sendMessage).toHaveBeenCalledWith(tab.id, {type: MessageTypeBGtoCS.CLEAN_UP, scriptId: 'script-iframe'}, {documentId: iframe.documentId});
    });
});

import {m} from 'malevic';
import {withState, useState} from 'malevic/state';

import type {ExtWrapper} from '../../../../definitions';
import {getLocalMessage} from '../../../../utils/locales';
import {Button, TextList, Shortcut, CheckBox} from '../../../controls';

interface SiteListSettingsProps extends ExtWrapper {
    isFocused: boolean;
}

function SiteListSettings({data, actions, isFocused}: SiteListSettingsProps) {
    const {state, setState} = useState({showEnabled: false, isLight: data.activeTab.effectiveMode === 0});
    const {isLight} = state;
    const enabledSites = isLight ? data.settings.enabledForLight : data.settings.enabledFor;
    const disabledSites = isLight ? data.settings.disabledForLight : data.settings.disabledFor;
    function isSiteUrlValid(value: string) {
        return /^([^\.\s]+?\.?)+$/.test(value);
    }

    return (
        <section class="site-list-settings">
            <div class="site-list-settings__policy">
                <CheckBox
                    checked={data.settings.enabledByDefault}
                    onchange={(event: {target: HTMLInputElement}) => actions.changeSettings({enabledByDefault: event.target.checked})}
                >{getLocalMessage('site_list_default')}</CheckBox>
            </div>
            <div class="site-list-settings__editor">
                <div class="site-list-settings__tabs" role="group" aria-label={getLocalMessage('mode')}>
                    {[false, true].map((light) => (
                        <Button
                            class={{'site-list-settings__tab': true, 'site-list-settings__tab--active': isLight === light}}
                            aria-pressed={isLight === light}
                            onclick={() => setState({isLight: light})}
                        >{getLocalMessage(light ? 'light_mode_label' : 'dark_mode_label')}</Button>
                    ))}
                </div>
                <div class="site-list-settings__tabs site-list-settings__tabs--lists" role="group">
                    {[true, false].map((enabled) => (
                        <Button
                            class={{'site-list-settings__tab': true, 'site-list-settings__tab--active': state.showEnabled === enabled}}
                            aria-pressed={state.showEnabled === enabled}
                            onclick={() => setState({showEnabled: enabled})}
                        >
                            {getLocalMessage(enabled ? 'site_list_enable_short' : 'site_list_disable_short')}
                            <span class="site-list-settings__count">{String((enabled ? enabledSites : disabledSites).length)}</span>
                        </Button>
                    ))}
                </div>
                <p class="site-list-settings__hint">{getLocalMessage('site_list_edit_hint')}</p>
                <TextList
                    class="site-list-settings__text-list"
                    placeholder="google.com/maps"
                    values={state.showEnabled ? enabledSites : disabledSites}
                    isFocused={isFocused}
                    onChange={(values) => {
                        const siteList = values.filter(isSiteUrlValid);
                        const changes = !state.showEnabled
                            ? (isLight ? {disabledForLight: siteList} : {disabledFor: siteList})
                            : (isLight ? {enabledForLight: siteList} : {enabledFor: siteList});
                        actions.changeSettings(changes);
                    }}
                />
            </div>
            <Shortcut
                class="site-list-settings__shortcut"
                commandName="addSite"
                shortcuts={data.shortcuts}
                textTemplate={(hotkey) => (hotkey
                    ? `${getLocalMessage('add_site_to_list')}: ${hotkey}`
                    : getLocalMessage('setup_add_site_hotkey')
                )}
                onSetShortcut={(shortcut) => actions.setShortcut('addSite', shortcut)}
            />
        </section>
    );
}

export default withState(SiteListSettings as any);

import {m} from 'malevic';
import {withState, useState} from 'malevic/state';

import type {ExtWrapper} from '../../../../definitions';
import {getLocalMessage} from '../../../../utils/locales';
import {Toggle, TextList, Shortcut, CheckBox} from '../../../controls';

interface SiteListSettingsProps extends ExtWrapper {
    isFocused: boolean;
}

function SiteListSettings({data, actions, isFocused}: SiteListSettingsProps) {
    const {state, setState} = useState({showEnabled: !data.settings.enabledByDefault});
    const isLight = data.activeTab.effectiveMode === 0;
    function isSiteUrlValid(value: string) {
        return /^([^\.\s]+?\.?)+$/.test(value);
    }

    return (
        <section class="site-list-settings">
            <Toggle
                class="site-list-settings__toggle"
                checked={state.showEnabled}
                labelOn={getLocalMessage('site_list_enabled')}
                labelOff={getLocalMessage('site_list_disabled')}
                onChange={(value) => setState({showEnabled: value})}
            />
            <CheckBox
                checked={data.settings.enabledByDefault}
                onchange={(event: {target: HTMLInputElement}) => actions.changeSettings({enabledByDefault: event.target.checked})}
            >{getLocalMessage('site_list_default')}</CheckBox>
            <label>{isLight ? getLocalMessage('light_mode_label') : getLocalMessage('dark_mode_label')}</label>
            <TextList
                class="site-list-settings__text-list"
                placeholder="google.com/maps"
                values={!state.showEnabled ? (isLight ? data.settings.disabledForLight : data.settings.disabledFor) : (isLight ? data.settings.enabledForLight : data.settings.enabledFor)}
                isFocused={isFocused}
                onChange={(values) => {
                    const siteList = values.filter(isSiteUrlValid);
                    const changes = !state.showEnabled
                        ? (isLight ? {disabledForLight: siteList} : {disabledFor: siteList})
                        : (isLight ? {enabledForLight: siteList} : {enabledFor: siteList});
                    actions.changeSettings(changes);
                }}
            />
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

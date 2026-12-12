import {m} from 'malevic';
import {getLocalMessage} from '../../../utils/locales';

import type {ViewProps} from '../../../definitions';
import {CheckButton} from '../../controls';

export function DetectDarkTheme(props: ViewProps): Malevic.Child {
    function onDetectDarkThemeChange(checked: boolean) {
        props.actions.changeSettings({detectDarkTheme: checked});
    }

    return (
        <div>
            <CheckButton
                checked={props.data.settings.detectDarkTheme}
                label="Detect dark theme"
                description={getLocalMessage('detect_dark_sites_description')}
                onChange={onDetectDarkThemeChange}
            />
            <CheckButton
                checked={props.data.settings.convertDarkSitesToLight}
                label={getLocalMessage('convert_dark_sites_to_light')}
                description={getLocalMessage('convert_dark_sites_description')}
                onChange={(checked: boolean) => props.actions.changeSettings({convertDarkSitesToLight: checked})}
            />
        </div>
    );
}

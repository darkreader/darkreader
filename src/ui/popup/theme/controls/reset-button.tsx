import {m} from 'malevic';

import type {ViewProps} from '../../../../definitions';
import {ControlGroup, ResetButton} from '../../../controls';
import {getCurrentThemePreset} from '../utils';

export default function ResetButtonGroup(props: ViewProps) {
    function reset() {
        getCurrentThemePreset(props).reset();
    }

    return (
        <ControlGroup>
            <ControlGroup.Control>
                <ResetButton onClick={reset}>
                    Reset to defaults
                </ResetButton>
            </ControlGroup.Control>
            <ControlGroup.Description>
                Restore current theme values to defaults
            </ControlGroup.Description>
        </ControlGroup>
    );
}

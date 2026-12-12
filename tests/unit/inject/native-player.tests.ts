import {DEFAULT_THEME} from '../../../src/defaults';
import {excludeNativePlayer, getNativePlayerScope} from '../../../src/inject/dynamic-theme/native-player';

describe('native video player preservation', () => {
    it('only protects Netflix player containers in light mode', () => {
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'www.netflix.com')).toContain('.PlayerControlsNeo__layout');
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 1}, 'www.netflix.com')).toBeNull();
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'notnetflix.com')).toBeNull();
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'www.youtube.com')).toBeNull();
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'www.dailymotion.com')).toBeNull();
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'www.netflix.com')).not.toContain('.watch-video');
        expect(getNativePlayerScope({...DEFAULT_THEME, mode: 0}, 'example.com')).toBeNull();
    });
    it('leaves the selector untouched when no player scope applies', () => {
        expect(excludeNativePlayer('button, svg', null)).toBe('button, svg');
    });
    it('excludes the player without splitting commas inside attributes or functions', () => {
        const result = excludeNativePlayer(':is(button, a), [data-value="a,b"]', '.watch-video');
        expect(result).toBe(':is(button, a):not(:where(.watch-video, .watch-video *)), [data-value="a,b"]:not(:where(.watch-video, .watch-video *))');
    });
    it('inserts the exclusion before pseudo-elements, preserving valid CSS', () => {
        expect(excludeNativePlayer('button::before, a:after', '.watch-video'))
            .toBe('button:not(:where(.watch-video, .watch-video *))::before, a:not(:where(.watch-video, .watch-video *)):after');
    });
});

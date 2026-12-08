import type {HSLA} from '../../../src/utils/color';
import {lowerCalcExpression, parse, hslToRGB, rgbToHSL, rgbToString, rgbToHexString, hslToString, getRGBValues} from '../../../src/utils/color';

test('Color parsing', () => {
    expect(parse('rgb(255,0,153)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255, 0, 153)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(100%,0%,60%)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(100%, 0%, 60%)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255 0 153)')).toEqual({r: 255, g: 0, b: 153, a: 1});

    expect(parse('rgb(255, 0, 153, 1)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255, 0, 153, 100%)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255 0 153 / 1)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255 0 153 / 100%)')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('rgb(255, 0, 153.6, 1)')).toEqual({r: 255, g: 0, b: 154, a: 1});
    expect(parse('rgb(0 0 0/0.04)')).toEqual({r: 0, g: 0, b: 0, a: 0.04});
    expect(parse('rgb(1e2, .5e1, .5e0, +.25e2%)')).toEqual({r: 100, g: 5, b: 1, a: 0.25});

    expect(parse('rgba(51, 170, 51, .1)')).toEqual({r: 51, g: 170, b: 51, a: 0.1});
    expect(parse('rgba(51, 170, 51, .4)')).toEqual({r: 51, g: 170, b: 51, a: 0.4});
    expect(parse('rgba(51, 170, 51, .7)')).toEqual({r: 51, g: 170, b: 51, a: 0.7});
    expect(parse('rgba(51, 170, 51, 1)')).toEqual({r: 51, g: 170, b: 51, a: 1});
    expect(parse('rgba(51 170 51 / 0.4)')).toEqual({r: 51, g: 170, b: 51, a: 0.4});
    expect(parse('rgba(51 170 51 / 40%)')).toEqual({r: 51, g: 170, b: 51, a: 0.4});
    expect(parse('rgba(255, 0, 153.6, 1)')).toEqual({r: 255, g: 0, b: 154, a: 1});
    expect(parse('rgba(1e2, .5e1, .5e0, +.25e2%)')).toEqual({r: 100, g: 5, b: 1, a: 0.25});

    expect(parse('hsl(270,60%,70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});
    expect(parse('hsl(270, 60%, 70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});
    expect(parse('hsl(270 60% 70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});
    expect(parse('hsl(270deg, 60%, 70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});
    expect(parse('hsl(4.71239rad, 60%, 70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});
    expect(parse('hsl(.75turn, 60%, 70%)')).toEqual({r: 179, g: 133, b: 224, a: 1});

    expect(parse('hsl(270, 60%, 50%, .15)')).toEqual({r: 128, g: 51, b: 204, a: 0.15});
    expect(parse('hsl(270, 60%, 50%, 15%)')).toEqual({r: 128, g: 51, b: 204, a: 0.15});
    expect(parse('hsl(270 60% 50% / .15)')).toEqual({r: 128, g: 51, b: 204, a: 0.15});
    expect(parse('hsl(270 60% 50% / 15%)')).toEqual({r: 128, g: 51, b: 204, a: 0.15});

    expect(parse('hsla(240, 100%, 50%, .05)')).toEqual({r: 0, g: 0, b: 255, a: 0.05});
    expect(parse('hsla(240, 100%, 50%, .4)')).toEqual({r: 0, g: 0, b: 255, a: 0.4});
    expect(parse('hsla(240, 100%, 50%, .7)')).toEqual({r: 0, g: 0, b: 255, a: 0.7});
    expect(parse('hsla(240, 100%, 50%, 1)')).toEqual({r: 0, g: 0, b: 255, a: 1});
    expect(parse('hsla(240 100% 50% / .05)')).toEqual({r: 0, g: 0, b: 255, a: 0.05});
    expect(parse('hsla(240 100% 50% / 5%)')).toEqual({r: 0, g: 0, b: 255, a: 0.05});

    expect(parse('#f09')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('#F09')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('#ff0099')).toEqual({r: 255, g: 0, b: 153, a: 1});
    expect(parse('#FF0099')).toEqual({r: 255, g: 0, b: 153, a: 1});

    expect(parse('#3a30')).toEqual({r: 51, g: 170, b: 51, a: 0});
    expect(parse('#3A3F')).toEqual({r: 51, g: 170, b: 51, a: 1});
    expect(parse('#33aa3300')).toEqual({r: 51, g: 170, b: 51, a: 0});
    expect(parse('#33AA3388')).toEqual({r: 51, g: 170, b: 51, a: 136 / 255});

    expect(parse('rebeccapurple')).toEqual({r: 102, g: 51, b: 153, a: 1});

    expect(parse('transparent')).toEqual({r: 0, g: 0, b: 0, a: 0});

    expect(parse('InfoBackground')).toEqual({r: 251, g: 252, b: 197, a: 1});
    expect(parse('-webkit-focus-ring-color')).toEqual({r: 229, g: 151, b: 0, a: 1});

    expect(parse('color(srgb 1 1 1)')).toEqual({r: 255, g: 255, b: 255, a: 1});
    expect(parse('color(srgb 0.999867 1.00006 1)')).toEqual({r: 255, g: 255, b: 255, a: 1});
    expect(parse('color(srgb 0.225845 0.590611 0.259696 / 0.5)')).toEqual({r: 58, g: 151, b: 66, a: 0.5});
    expect(parse('color(srgb 1 0 0/0.5)')).toEqual({r: 255, g: 0, b: 0, a: 0.5});
    expect(parse('color(srgb 100% 50% 0% / 25%)')).toEqual({r: 255, g: 128, b: 0, a: 0.25});
    expect(parse('color(srgb 1.09302 -0.22669 -0.150073)')).toEqual({r: 255, g: 0, b: 0, a: 1});
    expect(parse('color(srgb 0.5 0.5 0.5 / 1.5)')).toEqual({r: 128, g: 128, b: 128, a: 1});
    expect(parse('color(srgb 0.5 0.5 0.5 / -0.5)')).toEqual({r: 128, g: 128, b: 128, a: 0});
    expect(parse('color(srgb 1 0 5.96046e-8 / 0.02)')).toEqual({r: 255, g: 0, b: 0, a: 0.02});
    expect(parse('color(srgb 1 none 0)')).toEqual({r: 255, g: 0, b: 0, a: 1});
    expect(parse('color(srgb 1 0 0 / none)')).toEqual({r: 255, g: 0, b: 0, a: 0});
    expect(parse('color(srgb calc(infinity) calc(-infinity) calc(nan))')).toEqual({r: 255, g: 0, b: 0, a: 1});
    expect(Object.is(parse('color(srgb -0 0 0)')!.r, 0)).toBe(true);

    expect(parse('sponge')).toBeNull();
    expect(parse('hsl(0, 0%, 0%) rgb(0, 0, 0)')).toBeNull();
    expect(parse('#hello')).toBeNull();
    expect(parse('color(srgb 1. 0 0)')).toBeNull();
    expect(parse('color(srgb 1 0.5)')).toBeNull();
    expect(parse('color(srgb 1 0.5 0 /)')).toBeNull();
    expect(parse('color(srgb 1 0.5 0 / 0.5 / 0.5)')).toBeNull();
    expect(parse('color(srgb 1 0 0) color(srgb 0 1 0)')).toBeNull();
});

test('Stringify color', () => {
    expect(rgbToString({r: 255, g: 0, b: 153})).toEqual('rgb(255, 0, 153)');
    expect(rgbToString({r: 255, g: 0, b: 153, a: 1})).toEqual('rgb(255, 0, 153)');
    expect(rgbToString({r: 255, g: 0, b: 153, a: 0.25003})).toEqual('rgba(255, 0, 153, 0.25)');

    expect(rgbToHexString({r: 255, g: 0, b: 153})).toEqual('#ff0099');
    expect(rgbToHexString({r: 255, g: 0, b: 153, a: 1})).toEqual('#ff0099');
    expect(rgbToHexString({r: 255, g: 0, b: 153, a: 0.25003})).toEqual('#ff009940');

    expect(hslToString({h: 270, s: 0.6, l: 0.7})).toEqual('hsl(270, 60%, 70%)');
    expect(hslToString({h: 270, s: 0.6, l: 0.7, a: 1})).toEqual('hsl(270, 60%, 70%)');
    expect(hslToString({h: 270.25, s: 0.5988, l: 0.702, a: 0.33333})).toEqual('hsla(270, 60%, 70%, 0.33)');
    expect(hslToString({h: 270.25, s: 0.5988, l: 0.702, a: 0.00032})).toEqual('hsla(270, 60%, 70%, 0)');
});

test('Color conversion', () => {
    expect(hslToRGB({h: 180, s: 1, l: 0.5, a: 0.25})).toEqual({r: 0, g: 255, b: 255, a: 0.25});
    expect(hslToRGB({h: 0, s: 1, l: 0.25, a: 0.5})).toEqual({r: 128, g: 0, b: 0, a: 0.5});
    expect(hslToRGB({h: 12, s: 0.78, l: 0.61})).toEqual({r: 233, g: 109, b: 78, a: 1});
    expect(hslToRGB({h: 192, s: 0.57, l: 0.10})).toEqual({r: 11, g: 34, b: 40, a: 1});
    expect(hslToRGB({h: 0, s: 0, l: 0.5})).toEqual({r: 128, g: 128, b: 128, a: 1});

    const round = (color: HSLA) => Object.entries(color).reduce((c, [k, v]) => (c[k as keyof HSLA] = k === 'h' ? Math.round(v) : Math.round(v * 100) / 100, c), {} as HSLA);
    expect(round(rgbToHSL({r: 0, g: 255, b: 255, a: 0.25}))).toEqual({h: 180, s: 1, l: 0.5, a: 0.25});
    expect(round(rgbToHSL({r: 128, g: 0, b: 0, a: 0.5}))).toEqual({h: 0, s: 1, l: 0.25, a: 0.5});
    expect(round(rgbToHSL({r: 233, g: 109, b: 78}))).toEqual({h: 12, s: 0.78, l: 0.61, a: 1});
    expect(round(rgbToHSL({r: 11, g: 34, b: 40}))).toEqual({h: 192, s: 0.57, l: 0.10, a: 1});
    expect(round(rgbToHSL({r: 161, g: 28, b: 61}))).toEqual({h: 345, s: 0.7, l: 0.37, a: 1});
});

test('Lower calc expressions', () => {
    expect(lowerCalcExpression('hsl(0, 0%, calc(95% - 3%))')).toEqual('hsl(0, 0%, 92%)');
    expect(lowerCalcExpression('hsl(0, calc(25% + 12%), calc(95% - 3%))')).toEqual('hsl(0, 37%, 92%)');
    expect(lowerCalcExpression('rgb(calc(216.75 + 153 * .15), calc(216.75 + 205 * .15), calc(216.75 + 255 * .15))')).toEqual('rgb(240, 248, 255)');
});

test('RGB numbers', () => {
    expect(getRGBValues('0 0 0')).toEqual([0, 0, 0, 1]);
    expect(getRGBValues('255 255 255')).toEqual([255, 255, 255, 1]);

    expect(getRGBValues('0, 0, 0')).toEqual([0, 0, 0, 1]);
    expect(getRGBValues('255, 255, 255')).toEqual([255, 255, 255, 1]);

    expect(getRGBValues('0 0 0 / 0.5')).toEqual([0, 0, 0, 0.5]);
    expect(getRGBValues('255 255 255 / 0.25')).toEqual([255, 255, 255, 0.25]);

    expect(getRGBValues('0, 0, 0, 0.5')).toEqual([0, 0, 0, 0.5]);
    expect(getRGBValues('255, 255, 255, 0.25')).toEqual([255, 255, 255, 0.25]);

    expect(getRGBValues('0, 0, 0, .5')).toEqual([0, 0, 0, 0.5]);
    expect(getRGBValues('255, 255, 255, .25')).toEqual([255, 255, 255, 0.25]);

    expect(getRGBValues('0 0 0 / 50%')).toEqual([0, 0, 0, 0.5]);
    expect(getRGBValues('255 255 255 / 50%')).toEqual([255, 255, 255, 0.5]);

    expect(getRGBValues('50% 0 25% / 50%')).toEqual([128, 0, 64, 0.5]);
    expect(getRGBValues('.8% 0 255 / 12.5%')).toEqual([2, 0, 255, 0.125]);

    expect(getRGBValues('255 , 255 , 255')).toEqual([255, 255, 255, 1]);
    expect(getRGBValues('50%0%25%/50%')).toEqual([128, 0, 64, 0.5]);

    expect(getRGBValues('0')).toEqual(null);
    expect(getRGBValues('0 0')).toEqual(null);
    expect(getRGBValues('0, 0')).toEqual(null);
    expect(getRGBValues('0%, 0%, 0%, 0%')).toEqual(null);
    expect(getRGBValues('0%, 0%, 0% / 0%')).toEqual(null);
    expect(getRGBValues('%')).toEqual(null);
    expect(getRGBValues('.')).toEqual(null);
    expect(getRGBValues('. . .')).toEqual(null);
});

test('DOM color parsing avoids canvas getImageData farbling', () => {
    const serializedMap: Record<string, string> = {
        '#000000': '#000000',
        '#ffffff': '#ffffff',
        'lab(100% 0 0)': 'lab(100 0 0)',
        'color-mix(in srgb, lab(100 0 0) 100%, transparent)': 'color(srgb 0.999867 1.00006 1)',
        'lab(0% 0 0)': '#000000',
        'lab(100% 0 0 / 0)': 'lab(100 0 0 / 0)',
        'color-mix(in srgb, lab(100 0 0 / 0) 100%, transparent)': 'color(srgb 0 0 0 / 0)',
        'oklch(0.6 0.15 145 / 0.5)': 'oklch(0.6 0.15 145 / 0.5)',
        'color-mix(in srgb, oklch(0.6 0.15 145 / 0.5) 100%, transparent)': 'color(srgb 0.225845 0.590611 0.259696 / 0.5)',
        'oklch(from #ff0000 l c h)': 'oklch(0.627966 0.257704 29.2346)',
        'color-mix(in srgb, oklch(0.627966 0.257704 29.2346) 100%, transparent)': 'color(srgb 1 0 0)',
        'color-mix(in oklch, red 30%, blue)': 'oklch(0.504777 0.296558 301.606)',
        'color-mix(in srgb, oklch(0.504777 0.296558 301.606) 100%, transparent)': 'color(srgb 0.535115 -0.15669 0.926398)',
        'hwb(120 20% 30%)': '#33b333',
        'hwb(120 20% 30% / 0.5)': 'rgba(51, 179, 51, 0.5)',
        'color(display-p3 1 0 0)': 'color(display-p3 1 0 0)',
        'color-mix(in srgb, color(display-p3 1 0 0) 100%, transparent)': 'color(srgb 1.09302 -0.22669 -0.150073)',
        'lab(50% 40 30)': 'lab(50 40 30)',
    };

    let currentFillStyle = '#000000';
    const clearRect = jest.fn();
    const fillRect = jest.fn();
    const getImageData = jest.fn(() => ({
        data: new Uint8ClampedArray([255, 254, 254, 255]),
    }));

    const mockContext = {
        get fillStyle() {
            return currentFillStyle;
        },
        set fillStyle(value: string) {
            if (Object.prototype.hasOwnProperty.call(serializedMap, value)) {
                currentFillStyle = serializedMap[value];
            }
        },
        clearRect,
        fillRect,
        getImageData,
    };

    const originalDocument = globalThis.document;
    (globalThis as any).document = {
        createElement: () => ({
            width: 0,
            height: 0,
            getContext: () => mockContext,
        }),
    };

    try {
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const {parse: isolatedParse} = require('../../../src/utils/color') as {parse: typeof parse};

            expect(isolatedParse('lab(100% 0 0)')).toEqual({r: 255, g: 255, b: 255, a: 1});
            expect(isolatedParse('lab(0% 0 0)')).toEqual({r: 0, g: 0, b: 0, a: 1});
            expect(isolatedParse('lab(100% 0 0 / 0)')).toEqual({r: 0, g: 0, b: 0, a: 0});
            expect(isolatedParse('oklch(0.6 0.15 145 / 0.5)')).toEqual({r: 58, g: 151, b: 66, a: 0.5});
            expect(isolatedParse('oklch(from #ff0000 l c h)')).toEqual({r: 255, g: 0, b: 0, a: 1});
            expect(isolatedParse('color-mix(in oklch, red 30%, blue)')).toEqual({r: 136, g: 0, b: 236, a: 1});
            expect(isolatedParse('hwb(120 20% 30%)')).toEqual({r: 51, g: 179, b: 51, a: 1});
            expect(isolatedParse('hwb(120 20% 30% / 0.5)')).toEqual({r: 51, g: 179, b: 51, a: 0.5});
            expect(isolatedParse('color(display-p3 1 0 0)')).toEqual({r: 255, g: 0, b: 0, a: 1});
            expect(isolatedParse('lab(invalid)')).toBeNull();
            expect(getImageData).not.toHaveBeenCalled();

            // Fallback when color-mix() is not supported by an older browser
            expect(isolatedParse('lab(50% 40 30)')).toEqual({r: 255, g: 254, b: 254, a: 1});
            expect(clearRect).toHaveBeenCalledWith(0, 0, 1, 1);
            expect(fillRect).toHaveBeenCalledWith(0, 0, 1, 1);
            expect(getImageData).toHaveBeenCalledTimes(1);
        });

        (globalThis as any).document = {
            createElement: () => ({
                width: 0,
                height: 0,
                getContext: () => null,
            }),
        };
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const {parse: isolatedParse} = require('../../../src/utils/color') as {parse: typeof parse};
            expect(isolatedParse('lab(100% 0 0)')).toBeNull();
        });
    } finally {
        if (originalDocument === undefined) {
            delete (globalThis as any).document;
        } else {
            globalThis.document = originalDocument;
        }
    }
});

import {disableExternalCSS} from '../../../src/utils/css-text/validation';
import {formatCSS} from '../../../src/utils/css-text/format-css';
import {getParenthesesRange} from '../../../src/utils/text';

test('CSS formatting', () => {
    expect(formatCSS('div { color: red; }'))
        .toEqual([
            'div {',
            '    color: red;',
            '}',
        ].join('\n'));

    expect(formatCSS('div { color: red; } .list-item { background: rgb(0, 0, 0); color: white; }'))
        .toEqual([
            'div {',
            '    color: red;',
            '}',
            '.list-item {',
            '    background: rgb(0, 0, 0);',
            '    color: white;',
            '}',
        ].join('\n'));

    expect(formatCSS('@media screen { div { color: red; } span { color: red; } } @media all { p { color: green; } }'))
        .toEqual([
            '@media screen {',
            '    div {',
            '        color: red;',
            '    }',
            '    span {',
            '        color: red;',
            '    }',
            '}',
            '@media all {',
            '    p {',
            '        color: green;',
            '    }',
            '}',
        ].join('\n'));

    expect(formatCSS('div, span { background: green; color: red; }'))
        .toEqual([
            'div,',
            'span {',
            '    background: green;',
            '    color: red;',
            '}',
        ].join('\n'));

    expect(formatCSS('@media print, screen and (min-width: 20rem) { div, span { background: green; color: red; } }'))
        .toEqual([
            '@media print, screen and (min-width: 20rem) {',
            '    div,',
            '    span {',
            '        background: green;',
            '        color: red;',
            '    }',
            '}',
        ].join('\n'));

    expect(formatCSS('.icon { background-image: url(data:image/gif;base64,XYZ); }'))
        .toEqual([
            '.icon {',
            '    background-image: url(data:image/gif;base64,XYZ);',
            '}',
        ].join('\n'));

    expect(formatCSS('img[src*="a,b;c"] { filter: invert(1); }'))
        .toEqual([
            'img[src*="a,b;c"] {',
            '    filter: invert(1);',
            '}',
        ].join('\n'));

    expect(formatCSS('img[src*="a,b;c"] {\n    filter: invert(1); \n}'))
        .toEqual([
            'img[src*="a,b;c"] {',
            '    filter: invert(1);',
            '}',
        ].join('\n'));

    expect(formatCSS('div { } span { color: red; } button { }'))
        .toEqual([
            'span {',
            '    color: red;',
            '}',
        ].join('\n'));

    expect(formatCSS('@media all { div { } span { color: red; } } @media all { div { } } @media all { button { color: green; } }'))
        .toEqual([
            '@media all {',
            '    span {',
            '        color: red;',
            '    }',
            '}',
            '@media all {',
            '    button {',
            '        color: green;',
            '    }',
            '}',
        ].join('\n'));
});

test('Parenthesis Range', () => {
    expect(getParenthesesRange('missing')).toBe(null);
    expect(getParenthesesRange('()')).toEqual({start: 0, end: 2});
    expect(getParenthesesRange('rgb(0, 0, 0)')).toEqual({start: 3, end: 12});
    expect(getParenthesesRange('rgb(0, 0, 0), rgb(0, 0, 0)')).toEqual({start: 3, end: 12});
    expect(getParenthesesRange('rgb(0, 0, 0), rgb(0, 0, 0)', 12)).toEqual({start: 17, end: 26});
    expect(getParenthesesRange('rgb(0, var(--x, var(--y)), 0)')).toEqual({start: 3, end: 29});
    expect(getParenthesesRange('rgb(0, var(--x, var(--y)), 0)', 4)).toEqual({start: 10, end: 25});
    expect(getParenthesesRange('rgb(0, var(--x, var(--y)), 0), rgb(0, 0, 0)')).toEqual({start: 3, end: 29});
});

test('CSS formatting with nested rules', () => {
    expect(formatCSS('@import "a.css"; @layer a, b; @font-face { font-family: "A"; src: url(a.woff); } .a { color: red; & .b { color: blue; top: 0 } left: 0; } .c { color: ${black}; }'))
        .toEqual([
            '@import "a.css";',
            '@layer a, b;',
            '@font-face {',
            '    font-family: "A";',
            '    src: url(a.woff);',
            '}',
            '.a {',
            '    color: red;',
            '    left: 0;',
            '    & .b {',
            '        color: blue;',
            '        top: 0;',
            '    }',
            '}',
            '.c {',
            '    color: ${black};',
            '}',
        ].join('\n'));
});

test('Disable external resources in CSS', () => {
    [
        '/* url(https://a.com) */ .b { top: 0; color: red } .a::before { content: "\\f101" }',
        '/* a */ .b { top: 0; background: url("data:image/gif;base64,XYZ") } .c { fill: url(#d) }',
    ].forEach((safe) => expect(disableExternalCSS(safe)).toEqual(safe));

    const result = disableExternalCSS([
        '@import "https://a.com/a.css"; @font-face { font-family: A; src: url(https://a.com/a.woff) }',
        '.a { color: red; background: url(//a.com/a.png); }',
        '.b { background: u\\72l(https://a.com/b.png); mask: IMAGE-SET("https://a.com/c.png" 1x) !important; --x: "*/"; }',
        '.c[title="url(x)"] { color: red; content: "*/"; }',
        '@media print { .d { background-image: URL( \'/d.png\' ); color: blue } }',
        '.e { .f { background: url(f.png) } }',
    ].join('\n'));
    expect(result).toEqual([
        '/* @import "https://a.com/a.css"; */',
        '@font-face {',
        '    font-family: A;',
        '    /* src: url(https://a.com/a.woff); */',
        '}',
        '.a {',
        '    /* background: url(//a.com/a.png); */',
        '    color: red;',
        '}',
        '.b {',
        '    --x: "*/";',
        '    /* background: u\\72l(https://a.com/b.png); */',
        '    /* mask: IMAGE-SET("https://a.com/c.png" 1x) !important; */',
        '}',
        '/* .c[title="url(x)"] {',
        '    color: red;',
        '    content: "* /";',
        '} */',
        '@media print {',
        '    .d {',
        '        /* background-image: URL( \'/d.png\' ); */',
        '        color: blue;',
        '    }',
        '}',
        '.e {',
        '    .f {',
        '        /* background: url(f.png); */',
        '    }',
        '}',
    ].join('\n'));

    // Processed CSS should stay the same after another processing
    expect(disableExternalCSS(result)).toEqual(result);

    expect(disableExternalCSS('.a { a: url(data:x\\); b: src(() } .b { background: url(//a.com) } .c { ) }')).toEqual([
        '.a {',
        '    /* a: url(data:x\\); */',
        '    /* b: src(() } .b { background: url(//a.com) } .c { ); */',
        '}',
    ].join('\n'));
});

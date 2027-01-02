import {closingBrackets} from '../text';

const newLine = '\\r\\n|[\\n\\r\\f]';
const whitespace = '[ \\t\\n\\r\\f]';

const stringEscape = `\\\\(?:[0-9a-fA-F]{1,6}(?:${newLine})|\\r\\n|[\\s\\S])`;

export const cssStringRegex = new RegExp(['"', "'"]
    .map((quote) => `${quote}[^${quote}\\\\\\n\\r\\f]*(?:${stringEscape}[^${quote}\\\\\\n\\r\\f]*)*${quote}`)
    .join('|'));

const stringOrUnclosedString = cssStringRegex.source.replace(/(["'])(?=\||$)/g, '$1?');

export const cssURLKeyword = [['u', '[57]5'], ['r', '[57]2'], ['l', '[46][cC]']]
    .map(([char, code]) => `(?:\\\\?[${char}${char.toUpperCase()}]|\\\\0{0,4}${code}(?:\\r\\n|${whitespace})?)`)
    .join('');
const unquotedURLRest = `(?!${whitespace}*["'])[^)\\\\]*(?:\\\\[\\s\\S][^)\\\\]*)*\\)?`;

const comment = '/\\*[\\s\\S]*?(?:\\*/|$)';
const escapedChar = `\\\\(?:[0-9a-fA-F]{1,6}(?:\\r\\n|${whitespace})?|[^\\n\\r\\f])`;

const urlStartRegex = new RegExp(`^${cssURLKeyword}\\(`);
const nameEndRegex = /[\w\-#@]|[\u0080-\uffff]/;

interface CSSMatch {
    text: string;
    offset: number;
}

interface CSSPart extends CSSMatch {
    isMatch: boolean;
}

function createCSSPartsMatcher(regex: RegExp): (cssText: string) => CSSPart[] {
    const source = `${stringOrUnclosedString}|(${regex.source})|(${cssURLKeyword}\\()|(${escapedChar})|(${comment}|<!--)`;
    const partsRegex = new RegExp(source, regex.flags);
    const urlRestRegex = new RegExp(unquotedURLRest, 'y');
    return (cssText) => {
        const parts: CSSPart[] = [];
        let escapeEnd = -1;
        let separatorEnd = -1;
        let m: RegExpExecArray | null;
        partsRegex.lastIndex = 0;
        while ((m = partsRegex.exec(cssText))) {
            const [text, match, urlStart, escaped, separator] = m;
            const offset = m.index;
            if (escaped) {
                escapeEnd = partsRegex.lastIndex;
                continue;
            }
            if (separator) {
                separatorEnd = partsRegex.lastIndex;
                continue;
            }
            if (urlStart || (match && urlStartRegex.test(text))) {
                const prevChar = cssText.charAt(offset - 1);
                const isNamePart = offset === escapeEnd || (offset !== separatorEnd && (nameEndRegex.test(prevChar) || prevChar === '\0'));
                if (isNamePart) {
                    // Other function, like `my-url(...)`
                    partsRegex.lastIndex = offset + text.indexOf('(') + 1;
                    continue;
                }
            }
            if (urlStart) {
                urlRestRegex.lastIndex = partsRegex.lastIndex;
                if (urlRestRegex.test(cssText)) {
                    partsRegex.lastIndex = urlRestRegex.lastIndex;
                    parts.push({text: cssText.substring(offset, urlRestRegex.lastIndex), offset, isMatch: false});
                }
                continue;
            }
            parts.push({text, offset, isMatch: Boolean(match)});
        }
        return parts;
    };
}

function replaceParts(cssText: string, parts: CSSMatch[], replacer: (part: CSSMatch) => string) {
    const result: string[] = [];
    let index = 0;
    parts.forEach((part) => {
        result.push(cssText.substring(index, part.offset), replacer(part));
        index = part.offset + part.text.length;
    });
    result.push(cssText.substring(index));
    return result.join('');
}

export function createCSSMatcher(regex: RegExp): (cssText: string) => CSSMatch[] {
    const matchParts = createCSSPartsMatcher(regex);
    return (cssText) => matchParts(cssText)
        .filter(({isMatch}) => isMatch)
        .map(({text, offset}) => ({text, offset}));
}

export function createCSSReplacer(regex: RegExp): (cssText: string, replacer: (match: string) => string) => string {
    const match = createCSSMatcher(regex);
    return (cssText, replacer) => replaceParts(cssText, match(cssText), ({text}) => replacer(text));
}

const matchCSSComments = createCSSMatcher(new RegExp(`(?:${comment})+`, 'g'));
const tokenStartRegex = /[\w\-*(\\]|[\u0080-\uffff]|\0/;
const tokenEndRegex = /(?:[\w\-#@\/\\]|[\u0080-\uffff]|\0|\\[\s\S]|\\[0-9a-f]{1,6}(?:\r\n|\s))$/i;
const hexEscapeEndRegex = /\\[0-9a-f]{1,6}$/i;
const commentTagPartRegex = /^(?:<!|!-|->)$/;
const MAX_ESCAPE_LENGTH = 9;

function getTokenSeparator(textBefore: string, charAfter: string): string {
    const shouldSeparate = (
        (tokenEndRegex.test(textBefore) && tokenStartRegex.test(charAfter)) ||
        (hexEscapeEndRegex.test(textBefore) && /\s/.test(charAfter)) ||
        commentTagPartRegex.test(textBefore.slice(-1) + charAfter)
    );
    return shouldSeparate ? '/**/' : '';
}

export function removeCSSComments(cssText: string): string {
    return replaceParts(cssText, matchCSSComments(cssText), ({text, offset}) => {
        return getTokenSeparator(cssText.substring(offset - MAX_ESCAPE_LENGTH, offset), cssText.charAt(offset + text.length));
    });
}

export function joinCSSTokens(parts: string[]): string {
    const result: string[] = [];
    let textBefore = '';
    parts.forEach((part) => {
        if (part) {
            const separator = textBefore.endsWith('\\') ? '/**/' : getTokenSeparator(textBefore, part[0]);
            result.push(separator, part);
            textBefore = (textBefore + separator + part.slice(-MAX_ESCAPE_LENGTH)).slice(-MAX_ESCAPE_LENGTH);
        }
    });
    return result.join('');
}

const matchNothing = createCSSPartsMatcher(/(?!)/g);
const quoteOrURLRegex = /["']|\\|url\(/i;

export function maskCSSStrings(cssText: string): string {
    if (!quoteOrURLRegex.test(cssText)) {
        return cssText;
    }
    return replaceParts(cssText, matchNothing(cssText), ({text}) => '_'.repeat(text.length))
        .replace(/\\[^\n\r\f]/g, '__');
}

const isCSSSpace = (char: string) => ' \t\n\r\f'.includes(char);

export function trimCSS(text: string): string {
    let start = 0;
    let end = text.length;
    while (start < end && isCSSSpace(text[start])) {
        start++;
    }
    while (end > start && isCSSSpace(text[end - 1])) {
        end--;
    }
    let slashCount = 0;
    while (end - slashCount > start && text[end - slashCount - 1] === '\\') {
        slashCount++;
    }
    if (slashCount % 2 === 1 && end < text.length) {
        end++;
    }
    return text.substring(start, end);
}

export function splitCSS(cssText: string, separator: string): string[] {
    const maskedText = maskCSSStrings(cssText);
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    const addPart = (end: number) => {
        parts.push(trimCSS(cssText.substring(start, end)));
    };
    for (let i = 0; i < maskedText.length; i++) {
        const char = maskedText[i];
        if (char === '(' || char === '[' || char === '{') {
            depth++;
        } else if (char === ')' || char === ']' || char === '}') {
            depth--;
        } else if (char === separator && depth === 0) {
            addPart(i);
            start = i + 1;
        }
    }
    addPart(maskedText.length);
    return parts;
}

export function getCSSAtRuleRange(maskedText: string, start: number): {end: number; hasBlock: boolean} {
    const closing: string[] = [];
    const tokenRegex = /[;{}()[\]]/g;
    tokenRegex.lastIndex = start;
    let hasBlock = false;
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(maskedText))) {
        const [char] = m;
        if (closing.length === 0 && char === ';') {
            return {end: tokenRegex.lastIndex, hasBlock};
        }
        if (char === '{' || char === '(' || char === '[') {
            hasBlock ||= closing.length === 0 && char === '{';
            closing.push(char === '{' ? '}' : char === '(' ? ')' : ']');
        } else if (char === closing[closing.length - 1]) {
            closing.pop();
            if (closing.length === 0 && char === '}') {
                return {end: tokenRegex.lastIndex, hasBlock};
            }
        }
    }
    return {end: maskedText.length, hasBlock};
}

const closedStringRegex = new RegExp(`^(?:${cssStringRegex.source})$`);
const closedURLRegex = /^[^)\\]*(?:\\[\s\S][^)\\]*)*\)$/;

export function closeCSS(cssText: string): string {
    const trailingSlashes = cssText.match(/\\*$/)![0].length;
    let text = trailingSlashes % 2 === 1 ? cssText.slice(0, -1) : cssText;

    const lastPart = matchNothing(text).pop();
    if (lastPart && lastPart.offset + lastPart.text.length === text.length) {
        const quote = lastPart.text[0];
        const isString = quote === '"' || quote === '\'';
        if (isString && !closedStringRegex.test(lastPart.text)) {
            text += quote;
        } else if (!isString && !closedURLRegex.test(lastPart.text)) {
            text += ')';
        }
    }

    const maskedText = maskCSSStrings(text);
    const closing: string[] = [];
    let lastRuleEnd = 0;
    for (let i = 0; i < maskedText.length; i++) {
        const char = maskedText[i];
        if (closingBrackets[char]) {
            closing.push(closingBrackets[char]);
        } else if (char === closing[closing.length - 1]) {
            closing.pop();
            if (char === '}' && closing.length === 0) {
                lastRuleEnd = i + 1;
            }
        }
    }
    const isInsideBlock = closing[0] === '}';
    text += closing.reverse().join('');

    if (!isInsideBlock && trimCSS(maskedText.substring(lastRuleEnd))) {
        text += '{}';
    }
    return text;
}

const escapeRegex = new RegExp(`\\\\(?:([0-9a-f]{1,6})(?:\\r\\n|${whitespace})?|(${newLine})|([\\s\\S]))`, 'gi');

export function unescapeCSS(text: string): string {
    return text.replace(escapeRegex, (_, hex: string, lineBreak: string, char: string) => {
        if (hex) {
            const code = parseInt(hex, 16);
            const isValid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
            return isValid ? String.fromCodePoint(code) : '\ufffd';
        }
        return lineBreak ? '' : char;
    });
}

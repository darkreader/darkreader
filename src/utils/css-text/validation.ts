import {removeCSSComments} from './css-text';
import {formatParsedCSS} from './format-css';
import {isParsedStyleRule, parseCSS} from './parse-css';
import type {ParsedAtRule, ParsedCSS, ParsedDeclaration, ParsedStyleRule} from './parse-css';

const loadingRegex = /@import|(?:url|src|image-set)\(/i;
const externalLoadingRegex = /@import|(?:src|image-set)\(|url\((?!\s*["']?\s*(?:data:|#))/i;

function unescapeCSS(text: string): string {
    return text.replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_, hex: string, char: string) => {
        if (char) {
            return char === '\n' ? '' : char;
        }
        const code = parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    });
}

function canLoadExternalResource(text: string): boolean {
    return externalLoadingRegex.test(unescapeCSS(text));
}

function hasUnclosedURL(text: string): boolean {
    const withoutEscapedParens = text.replace(/\\(?:0{0,4}29\s?|\))/g, '');
    const unescaped = unescapeCSS(withoutEscapedParens).toLowerCase();
    return unescaped.lastIndexOf('url(') > unescaped.lastIndexOf(')');
}

function shouldCommentOut(text: string): boolean {
    return canLoadExternalResource(text) || hasUnclosedURL(text);
}

function commentOutDeclarations(declarations: ParsedDeclaration[]) {
    declarations.forEach((declaration) => {
        const {property, value} = declaration;
        declaration.isCommentedOut = shouldCommentOut(`${property}: ${value}`);
    });
}

function commentOutRules(rules: ParsedCSS) {
    rules.forEach((rule: ParsedAtRule | ParsedStyleRule) => {
        const key = isParsedStyleRule(rule) ? rule.selectors.join(', ') : `${rule.type} ${rule.query}`;
        rule.isCommentedOut = shouldCommentOut(key);
        if (!rule.isCommentedOut) {
            rule.declarations && commentOutDeclarations(rule.declarations);
            rule.rules && commentOutRules(rule.rules);
        }
    });
}

export function disableExternalCSS(cssText: string): string {
    const normalized = cssText.replace(/\r\n?|\f/g, '\n');
    const isEverythingInComments = !loadingRegex.test(unescapeCSS(removeCSSComments(normalized)));
    if (isEverythingInComments || !canLoadExternalResource(normalized)) {
        return cssText;
    }
    const parsed = parseCSS(normalized);
    commentOutRules(parsed);
    return formatParsedCSS(parsed);
}

import {isParsedStyleRule, parseCSS} from '../css-text/parse-css';
import type {ParsedAtRule, ParsedCSS, ParsedDeclaration, ParsedStyleRule} from '../css-text/parse-css';

export function formatCSS(cssText: string): string {
    const parsed = parseCSS(cssText);
    return formatParsedCSS(parsed);
}

export function formatParsedCSS(parsed: ParsedCSS): string {
    const lines: string[] = [];
    const tab = '    ';

    function commentOut(startLine: number, indent: string) {
        const text = lines.splice(startLine).join('\n').trim();
        lines.push(`${indent}/* ${text.replaceAll('*/', '* /')} */`);
    }

    function formatRule(rule: ParsedAtRule | ParsedStyleRule, indent: string) {
        const startLine = lines.length;
        if (isParsedStyleRule(rule)) {
            formatStyleRule(rule as ParsedStyleRule, indent);
        } else {
            formatAtRule(rule, indent);
        }
        if (rule.isCommentedOut) {
            commentOut(startLine, indent);
        }
    }

    function formatAtRule({type, query, rules, declarations, isStatement}: ParsedAtRule, indent: string) {
        const key = `${indent}${type}${query ? ` ${query}` : ''}`;
        if (isStatement) {
            lines.push(`${key};`);
            return;
        }
        lines.push(`${key} {`);
        declarations && formatDeclarations(declarations, `${indent}${tab}`);
        rules.forEach((child) => formatRule(child, `${indent}${tab}`));
        lines.push(`${indent}}`);
    }

    function formatStyleRule({selectors, declarations, rules}: ParsedStyleRule, indent: string) {
        const lastSelectorIndex = selectors.length - 1;
        selectors.forEach((selector, i) => {
            lines.push(`${indent}${selector}${i < lastSelectorIndex ? ',' : ' {'}`);
        });
        formatDeclarations(declarations, `${indent}${tab}`);
        rules?.forEach((child) => formatRule(child, `${indent}${tab}`));
        lines.push(`${indent}}`);
    }

    function formatDeclarations(declarations: ParsedDeclaration[], indent: string) {
        sortDeclarations(declarations).forEach(({property, value, important, isCommentedOut}) => {
            const startLine = lines.length;
            lines.push(`${indent}${property}: ${value}${important ? ' !important' : ''};`);
            if (isCommentedOut) {
                commentOut(startLine, indent);
            }
        });
    }

    clearEmptyRules(parsed);
    parsed.forEach((rule) => formatRule(rule, ''));
    return lines.join('\n');
}

function sortDeclarations(declarations: ParsedDeclaration[]) {
    const prefixRegex = /^-[a-z]-/;
    return [...declarations].sort((a, b) => {
        const aProp = a.property;
        const bProp = b.property;
        const aPrefix = aProp.match(prefixRegex)?.[0] ?? '';
        const bPrefix = bProp.match(prefixRegex)?.[0] ?? '';
        const aNorm = aPrefix ? aProp.replace(prefixRegex, '') : aProp;
        const bNorm = bPrefix ? bProp.replace(prefixRegex, '') : bProp;
        if (aNorm === bNorm) {
            return aPrefix.localeCompare(bPrefix);
        }
        return aNorm.localeCompare(bNorm);
    });
}

function clearEmptyRules(rules: Array<ParsedAtRule | ParsedStyleRule>) {
    for (let i = rules.length - 1; i >= 0; i--) {
        const rule = rules[i];
        rule.rules && clearEmptyRules(rule.rules);
        const isStatement = !isParsedStyleRule(rule) && rule.isStatement;
        if (!isStatement && !rule.rules?.length && !rule.declarations?.length) {
            rules.splice(i, 1);
        }
    }
}

import {getOpenCloseRange, splitExcluding} from '../text';
import type {TextRange} from '../text';

import {removeCSSComments} from './css-text';

export interface ParsedDeclaration {
    property: string;
    value: string;
    important: boolean;
    isCommentedOut?: boolean;
}

export interface ParsedStyleRule {
    selectors: string[];
    declarations: ParsedDeclaration[];
    rules?: ParsedCSS;
    isCommentedOut?: boolean;
}

export interface ParsedAtRule {
    type: string;
    query: string;
    rules: Array<ParsedAtRule | ParsedStyleRule>;
    declarations?: ParsedDeclaration[];
    isStatement?: boolean;
    isCommentedOut?: boolean;
}

export type ParsedCSS = Array<ParsedAtRule | ParsedStyleRule>;

interface ParsedBlock {
    declarations: ParsedDeclaration[];
    rules: ParsedCSS;
}

export function parseCSS(cssText: string): ParsedCSS {
    return parseBlock(removeCSSComments(cssText)).rules;
}

function parseBlock(cssText: string): ParsedBlock {
    cssText = cssText.trim();
    const block: ParsedBlock = {declarations: [], rules: []};
    if (!cssText) {
        return block;
    }

    // Find {...} ranges excluding inside of "...", [...] etc.
    const excludeRanges = getTokenExclusionRanges(cssText);
    const bracketRanges = getAllOpenCloseRanges(cssText, '{', '}', excludeRanges);

    let ruleStart = 0;
    bracketRanges.forEach((brackets) => {
        const statements = splitStatements(cssText.substring(ruleStart, brackets.start));
        const key = statements.pop()!;
        statements.forEach((statement) => parseStatement(statement, block));
        const {declarations, rules} = parseBlock(cssText.substring(brackets.start + 1, brackets.end - 1));

        if (key.startsWith('@')) {
            const rule: ParsedAtRule = {...parseAtRuleKey(key), rules};
            if (declarations.length > 0) {
                rule.declarations = declarations;
            }
            block.rules.push(rule);
        } else {
            const rule: ParsedStyleRule = {selectors: parseSelectors(key), declarations};
            if (rules.length > 0) {
                rule.rules = rules;
            }
            block.rules.push(rule);
        }

        ruleStart = brackets.end;
    });
    splitStatements(cssText.substring(ruleStart)).forEach((statement) => parseStatement(statement, block));

    return block;
}

function parseAtRuleKey(key: string) {
    const typeEndIndex = key.search(/[\s\("']/);
    return {
        type: typeEndIndex < 0 ? key : key.substring(0, typeEndIndex),
        query: typeEndIndex < 0 ? '' : key.substring(typeEndIndex).trim(),
    };
}

function getAllOpenCloseRanges(
    input: string,
    openToken: string,
    closeToken: string,
    excludeRanges: TextRange[] = [],
) {
    const ranges: TextRange[] = [];
    let i = 0;
    let range: TextRange | null;
    while ((range = getOpenCloseRange(input, i, openToken, closeToken, excludeRanges))) {
        ranges.push(range);
        i = range.end;
    }
    return ranges;
}

function getTokenExclusionRanges(cssText: string) {
    const singleQuoteGoesFirst = cssText.indexOf("'") < cssText.indexOf('"');
    const firstQuote = singleQuoteGoesFirst ? "'" : '"';
    const secondQuote = singleQuoteGoesFirst ? '"' : "'";
    const excludeRanges: TextRange[] = getAllOpenCloseRanges(cssText, firstQuote, firstQuote);
    excludeRanges.push(...getAllOpenCloseRanges(cssText, secondQuote, secondQuote, excludeRanges));
    excludeRanges.push(...getAllOpenCloseRanges(cssText, '[', ']', excludeRanges));
    excludeRanges.push(...getAllOpenCloseRanges(cssText, '(', ')', excludeRanges));
    // Color templates used in sites fixes like ${black}
    excludeRanges.push(...getAllOpenCloseRanges(cssText, '${', '}', excludeRanges));
    excludeRanges.push(...getAllOpenCloseRanges(cssText, '#{', '}', excludeRanges));
    return excludeRanges;
}

function parseSelectors(selectorText: string) {
    const excludeRanges = getTokenExclusionRanges(selectorText);
    return splitExcluding(selectorText, ',', excludeRanges);
}

function splitStatements(cssText: string) {
    return splitExcluding(cssText, ';', getTokenExclusionRanges(cssText));
}

function parseStatement(statement: string, block: ParsedBlock) {
    if (statement.startsWith('@')) {
        block.rules.push({...parseAtRuleKey(statement), rules: [], isStatement: true});
        return;
    }
    const colonIndex = statement.indexOf(':');
    if (colonIndex > 0) {
        const importantIndex = statement.indexOf('!important');
        block.declarations.push({
            property: statement.substring(0, colonIndex).trim(),
            value: statement.substring(colonIndex + 1, importantIndex > 0 ? importantIndex : statement.length).trim(),
            important: importantIndex > 0,
        });
    }
}

export function isParsedStyleRule(rule: ParsedAtRule | ParsedStyleRule): rule is ParsedStyleRule {
    return 'selectors' in rule;
}

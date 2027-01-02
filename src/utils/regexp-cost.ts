interface PatternCost {
    paths: number;
    pieces: number;
}

const classRegex = /\[(?:\\[\s\S]|[^\]\\])*\]/y;
const quantifierRegex = /(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/y;
const escapeOrClassRegex = /\\[^1-9k]|\[(?:\\[\s\S]|[^\]\\])*\]/g;
const unsupportedRegex = /\\|\(\?(?!:)/;

export function getRegExpCost(source: string, textLength: number): number {
    try {
        new RegExp(source).test('');
    } catch (err) {
        return Infinity;
    }

    if (unsupportedRegex.test(source.replace(escapeOrClassRegex, '_'))) {
        return Infinity;
    }

    let index = 0;

    const read = (regex: RegExp) => {
        regex.lastIndex = index;
        const match = regex.exec(source);
        if (match) {
            index = regex.lastIndex;
        }
        return match;
    };

    const readAtom = (): PatternCost => {
        if (source[index] === '(') {
            index += source.startsWith('(?:', index) ? 3 : 1;
            const group = readAlternatives(false);
            index++;
            return group;
        }
        if (!read(classRegex)) {
            index += source[index] === '\\' ? 2 : 1;
        }
        return {paths: 1, pieces: 1};
    };

    const readRepeated = (isTopLevel: boolean): PatternCost => {
        const {paths, pieces: atoms} = readAtom();
        const quantifier = read(quantifierRegex);
        if (!quantifier) {
            return {paths, pieces: atoms};
        }
        const [, sign, from, comma, to] = quantifier;
        const min = sign ? (sign === '+' ? 1 : 0) : Number(from);
        const max = sign ? (sign === '?' ? 1 : Infinity) : (comma ? (to ? Number(to) : Infinity) : min);
        if (max < min) {
            return {paths: Infinity, pieces: atoms};
        }
        const isLast = isTopLevel && paths === 1 && (index >= source.length || source[index] === '|');
        const counts = isLast ? 1 : Math.min(max, textLength) - Math.min(min, textLength) + 1;
        return {
            paths: counts * (paths === 1 ? 1 : paths ** max),
            pieces: atoms * Math.max(1, Math.min(min, textLength)),
        };
    };

    const readAlternatives = (isTopLevel: boolean): PatternCost => {
        const total: PatternCost = {paths: 0, pieces: 0};
        let hasMore = true;
        while (hasMore) {
            let paths = isTopLevel && source[index] !== '^' ? textLength : 1;
            let atoms = 1;
            while (index < source.length && source[index] !== '|' && (isTopLevel || source[index] !== ')')) {
                const item = readRepeated(isTopLevel);
                paths *= item.paths;
                atoms += item.pieces;
            }
            total.paths += paths;
            total.pieces += atoms;
            hasMore = source[index] === '|';
            if (hasMore) {
                index++;
            }
        }
        return total;
    };

    try {
        const {paths, pieces: atoms} = readAlternatives(true);
        return paths * atoms;
    } catch (err) {
        return Infinity;
    }
}

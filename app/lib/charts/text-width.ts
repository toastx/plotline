// Text widths for the card's font, Plus Jakarta Sans (the PNG renderer lays text out itself, so it needs them). Kerning is ignored.
// Advances in 1/1000 em from the font files in assets/fonts (regular 400 and medium 500) for printable ASCII from the space, plus the few other characters the card prints.
// `tabular` is the card's `font-variant-numeric: tabular-nums`: every digit is 600 wide.
const ASCII = { 400: [170,282,395,790,646,974,734,245,295,295,479,606,270,498,286,429,732,371,600,609,630,616,597,543,628,597,286,306,606,606,606,499,929,652,693,781,742,612,581,821,736,256,383,654,531,836,736,878,643,878,641,646,512,700,652,984,597,623,584,315,429,315,606,598,352,572,667,600,667,615,393,662,573,229,229,548,229,908,573,655,667,667,338,509,388,573,517,797,487,536,449,317,300,317,606],
    500: [173,312,429,832,646,998,754,267,323,323,499,624,299,532,317,455,724,382,599,610,638,616,599,548,629,599,317,337,624,624,624,527,928,672,692,779,741,606,583,817,735,264,386,662,535,855,738,878,645,878,648,646,522,706,667,996,618,635,580,349,455,349,624,620,362,575,669,603,669,614,397,659,580,237,237,558,237,913,580,654,669,669,350,511,396,580,533,826,511,553,460,344,332,344,624] };
const OTHER: Record<number, Record<string, number>> = { 400: {"−": 606, "·": 286, "…": 686, "–": 568, "’": 270, "₀": 513, "₁": 302, "₂": 427, "₃": 436, "₄": 469, "₅": 444, "₆": 420, "₇": 383, "₈": 454, "₉": 420}, 500: {"−": 624, "·": 317, "…": 717, "–": 597, "’": 299, "₀": 501, "₁": 306, "₂": 421, "₃": 432, "₄": 471, "₅": 438, "₆": 420, "₇": 384, "₈": 452, "₉": 420} };

export function textWidth(s: string, fs: number, weight: 400 | 500 = 400, tabular = false, letterSpacing = 0): number {
    let em = 0;
    for (const c of s) {
        const code = c.charCodeAt(0);
        em += tabular && code >= 48 && code <= 57 ? 600 : ASCII[weight][code - 32] ?? OTHER[weight][c] ?? 600;
    }
    return (em * fs) / 1000 + letterSpacing * [...s].length;
}

/** Distance from the top of a line box `lineH` tall to the baseline of `fs`-tall text: Plus Jakarta Sans (ascent 1.038, descent 0.222), or Geist Mono (1.005, 0.295). */
export function baseline(lineH: number, fs: number, mono = false): number {
    const [a, d] = mono ? [1.005, 0.295] : [1.038, 0.222];
    return (lineH - (a + d) * fs) / 2 + a * fs;
}

/** Greedy word wrap into lines at most `maxW` wide by `width`; a word wider than that stays whole, line breaks are kept (CSS `pre-wrap`). */
export function wrapText(s: string, maxW: number, width: (t: string) => number): string[] {
    return s.split('\n').flatMap(para => {
        const lines: string[] = [];
        for (const word of para.split(' ')) {
            const last = lines.length - 1;
            if (last >= 0 && width(`${lines[last]} ${word}`) <= maxW) lines[last] += ` ${word}`;
            else lines.push(word);
        }
        return lines;
    });
}

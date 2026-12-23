export interface ReadingFontOption {
    id: string;
    name: string;
    familyName: string;
    fontFamily: string;
    descriptor: string;
    category: 'serif' | 'sans' | 'focus';
    variable: boolean;
}

export const READING_FONTS: ReadingFontOption[] = [
    {
        id: 'literata',
        name: 'Literata',
        familyName: 'Literata',
        fontFamily: "'Literata', Georgia, serif",
        descriptor: 'E-book serif · Optical sizing',
        category: 'serif',
        variable: true,
    },
    {
        id: 'newsreader',
        name: 'Newsreader',
        familyName: 'Newsreader',
        fontFamily: "'Newsreader', Georgia, serif",
        descriptor: 'Editorial serif · Crisp italics',
        category: 'serif',
        variable: true,
    },
    {
        id: 'source-serif-4',
        name: 'Source Serif 4',
        familyName: 'Source Serif 4',
        fontFamily: "'Source Serif 4', Georgia, serif",
        descriptor: 'Non-fiction & technical · Balanced',
        category: 'serif',
        variable: true,
    },
    {
        id: 'charis-sil',
        name: 'Charis SIL',
        familyName: 'Charis SIL',
        fontFamily: "'Charis SIL', Georgia, serif",
        descriptor: 'Low contrast · Dark mode & diacritics',
        category: 'serif',
        variable: false,
    },
    {
        id: 'atkinson-hyperlegible-next',
        name: 'Atkinson Hyperlegible',
        familyName: 'Atkinson Hyperlegible Next',
        fontFamily: "'Atkinson Hyperlegible Next', sans-serif",
        descriptor: 'Max clarity · Distinct glyphs',
        category: 'sans',
        variable: true,
    },
    {
        id: 'lexend',
        name: 'Lexend',
        familyName: 'Lexend',
        fontFamily: "'Lexend', sans-serif",
        descriptor: 'Reading fluency · Low crowding',
        category: 'sans',
        variable: true,
    },
    {
        id: 'ia-writer-quattro',
        name: 'iA Writer Quattro',
        familyName: 'iA Writer Quattro',
        fontFamily: "'iA Writer Quattro', sans-serif",
        descriptor: 'Quasi-proportional · Deep focus',
        category: 'focus',
        variable: false,
    },
];

export const DEFAULT_READING_FONT = READING_FONTS[0].fontFamily;

const LEGACY_FONT_MAP: Record<string, string> = {
    'Inter, sans-serif': READING_FONTS.find((f) => f.id === 'atkinson-hyperlegible-next')!.fontFamily,
    'Merriweather, serif': READING_FONTS.find((f) => f.id === 'literata')!.fontFamily,
    'Fira Code, monospace': READING_FONTS.find((f) => f.id === 'ia-writer-quattro')!.fontFamily,
};

export function resolveReadingFontOption(fontFamily?: string): ReadingFontOption {
    if (!fontFamily) return READING_FONTS[0];
    const mapped = LEGACY_FONT_MAP[fontFamily] || fontFamily;
    const direct = READING_FONTS.find(
        (f) =>
            f.fontFamily === mapped ||
            f.familyName.toLowerCase() === mapped.toLowerCase() ||
            mapped.toLowerCase().includes(f.familyName.toLowerCase())
    );
    return direct || READING_FONTS[0];
}

export function normalizeReadingFont(fontFamily?: string): string {
    return resolveReadingFontOption(fontFamily).fontFamily;
}

const cssCache = new Map<string, Promise<string>>();

async function buildFontFaceCss(id: string): Promise<string> {
    switch (id) {
        case 'literata': {
            const [normal, italic] = await Promise.all([
                import('@fontsource-variable/literata/files/literata-latin-standard-normal.woff2?inline'),
                import('@fontsource-variable/literata/files/literata-latin-standard-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Literata';
  font-style: normal;
  font-weight: 200 900;
  font-display: swap;
  src: url("${normal.default}") format('woff2');
}
@font-face {
  font-family: 'Literata';
  font-style: italic;
  font-weight: 200 900;
  font-display: swap;
  src: url("${italic.default}") format('woff2');
}`;
        }
        case 'newsreader': {
            const [normal, italic] = await Promise.all([
                import('@fontsource-variable/newsreader/files/newsreader-latin-standard-normal.woff2?inline'),
                import('@fontsource-variable/newsreader/files/newsreader-latin-standard-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Newsreader';
  font-style: normal;
  font-weight: 200 800;
  font-display: swap;
  src: url("${normal.default}") format('woff2');
}
@font-face {
  font-family: 'Newsreader';
  font-style: italic;
  font-weight: 200 800;
  font-display: swap;
  src: url("${italic.default}") format('woff2');
}`;
        }
        case 'source-serif-4': {
            const [normal, italic] = await Promise.all([
                import('@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2?inline'),
                import('@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Source Serif 4';
  font-style: normal;
  font-weight: 200 900;
  font-display: swap;
  src: url("${normal.default}") format('woff2');
}
@font-face {
  font-family: 'Source Serif 4';
  font-style: italic;
  font-weight: 200 900;
  font-display: swap;
  src: url("${italic.default}") format('woff2');
}`;
        }
        case 'charis-sil': {
            const [r400, i400, r700, i700] = await Promise.all([
                import('@fontsource/charis-sil/files/charis-sil-latin-400-normal.woff2?inline'),
                import('@fontsource/charis-sil/files/charis-sil-latin-400-italic.woff2?inline'),
                import('@fontsource/charis-sil/files/charis-sil-latin-700-normal.woff2?inline'),
                import('@fontsource/charis-sil/files/charis-sil-latin-700-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Charis SIL';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url("${r400.default}") format('woff2');
}
@font-face {
  font-family: 'Charis SIL';
  font-style: italic;
  font-weight: 400;
  font-display: swap;
  src: url("${i400.default}") format('woff2');
}
@font-face {
  font-family: 'Charis SIL';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url("${r700.default}") format('woff2');
}
@font-face {
  font-family: 'Charis SIL';
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url("${i700.default}") format('woff2');
}`;
        }
        case 'atkinson-hyperlegible-next': {
            const [normal, italic] = await Promise.all([
                import('@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?inline'),
                import('@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Atkinson Hyperlegible Next';
  font-style: normal;
  font-weight: 200 800;
  font-display: swap;
  src: url("${normal.default}") format('woff2');
}
@font-face {
  font-family: 'Atkinson Hyperlegible Next';
  font-style: italic;
  font-weight: 200 800;
  font-display: swap;
  src: url("${italic.default}") format('woff2');
}`;
        }
        case 'lexend': {
            const [normal] = await Promise.all([
                import('@fontsource-variable/lexend/files/lexend-latin-wght-normal.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'Lexend';
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url("${normal.default}") format('woff2');
}`;
        }
        case 'ia-writer-quattro': {
            const [r400, i400, r700, i700] = await Promise.all([
                import('@fontsource/ia-writer-quattro/files/ia-writer-quattro-latin-400-normal.woff2?inline'),
                import('@fontsource/ia-writer-quattro/files/ia-writer-quattro-latin-400-italic.woff2?inline'),
                import('@fontsource/ia-writer-quattro/files/ia-writer-quattro-latin-700-normal.woff2?inline'),
                import('@fontsource/ia-writer-quattro/files/ia-writer-quattro-latin-700-italic.woff2?inline'),
            ]);
            return `
@font-face {
  font-family: 'iA Writer Quattro';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url("${r400.default}") format('woff2');
}
@font-face {
  font-family: 'iA Writer Quattro';
  font-style: italic;
  font-weight: 400;
  font-display: swap;
  src: url("${i400.default}") format('woff2');
}
@font-face {
  font-family: 'iA Writer Quattro';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url("${r700.default}") format('woff2');
}
@font-face {
  font-family: 'iA Writer Quattro';
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url("${i700.default}") format('woff2');
}`;
        }
        default:
            return '';
    }
}

export function getReadingFontCss(fontFamily?: string): Promise<string> {
    const opt = resolveReadingFontOption(fontFamily);
    let cached = cssCache.get(opt.id);
    if (!cached) {
        cached = buildFontFaceCss(opt.id);
        cssCache.set(opt.id, cached);
    }
    return cached;
}

/**
 * Injects the active reading font's offline @font-face declarations into a document
 * (works inside both the main renderer window and sandboxed/srcdoc epub.js iframes).
 */
export async function injectReadingFont(doc: Document | null | undefined, fontFamily?: string): Promise<void> {
    if (!doc?.head) return;
    const opt = resolveReadingFontOption(fontFamily);
    const css = await getReadingFontCss(opt.fontFamily);
    if (!css) return;

    const styleId = `gnoril-reading-font-${opt.id}`;
    let styleEl = doc.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = styleId;
        doc.head.appendChild(styleEl);
    }
    if (styleEl.textContent !== css) {
        styleEl.textContent = css;
    }
}

/**
 * Preloads all 7 curated reading fonts into the parent document so the
 * ReaderSettings font picker renders true live typography previews.
 */
export async function preloadAllReadingFontPreviews(doc: Document | null | undefined): Promise<void> {
    if (!doc?.head) return;
    await Promise.all(READING_FONTS.map((f) => injectReadingFont(doc, f.fontFamily)));
}

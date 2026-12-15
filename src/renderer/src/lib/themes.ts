export interface ThemePalette {
    id: string;
    name: string;
    mode: 'light' | 'dark';
    swatches: [string, string, string, string]; // [bg, surface, accent, text]
    vars: Record<string, string>;
    reader: {
        bg: string;
        fg: string;
        link: string;
    };
}

export const THEME_PALETTES: ThemePalette[] = [
    // Light Palettes
    {
        id: 'paper',
        name: 'Paper',
        mode: 'light',
        swatches: ['#ffffff', '#f4f4f5', '#18181b', '#09090b'],
        vars: {
            '--background': '#ffffff',
            '--foreground': '#09090b',
            '--card': '#ffffff',
            '--card-foreground': '#09090b',
            '--popover': '#ffffff',
            '--popover-foreground': '#09090b',
            '--primary': '#18181b',
            '--primary-foreground': '#fafafa',
            '--secondary': '#f4f4f5',
            '--secondary-foreground': '#18181b',
            '--muted': '#f4f4f5',
            '--muted-foreground': '#71717a',
            '--accent': '#f4f4f5',
            '--accent-foreground': '#18181b',
            '--border': '#e4e4e7',
            '--input': '#e4e4e7',
            '--sidebar': '#fafafa',
            '--sidebar-foreground': '#09090b',
            '--sidebar-border': '#e4e4e7',
        },
        reader: { bg: '#ffffff', fg: '#18181b', link: '#2563eb' },
    },
    {
        id: 'sepia',
        name: 'Warm Paper',
        mode: 'light',
        swatches: ['#f6f0e4', '#ece3d0', '#8b5e34', '#3b2f24'],
        vars: {
            '--background': '#f6f0e4',
            '--foreground': '#3b2f24',
            '--card': '#f2eadb',
            '--card-foreground': '#3b2f24',
            '--popover': '#f6f0e4',
            '--popover-foreground': '#3b2f24',
            '--primary': '#8b5e34',
            '--primary-foreground': '#fdfbf7',
            '--secondary': '#ece3d0',
            '--secondary-foreground': '#3b2f24',
            '--muted': '#ece3d0',
            '--muted-foreground': '#786652',
            '--accent': '#e5dac3',
            '--accent-foreground': '#3b2f24',
            '--border': '#ded1b8',
            '--input': '#ded1b8',
            '--sidebar': '#efe7d6',
            '--sidebar-foreground': '#3b2f24',
            '--sidebar-border': '#ded1b8',
        },
        reader: { bg: '#f6f0e4', fg: '#3b2f24', link: '#8b5e34' },
    },
    {
        id: 'catppuccin-latte',
        name: 'Catppuccin Latte',
        mode: 'light',
        swatches: ['#eff1f5', '#e6e9ef', '#8839ef', '#4c4f69'],
        vars: {
            '--background': '#eff1f5',
            '--foreground': '#4c4f69',
            '--card': '#e6e9ef',
            '--card-foreground': '#4c4f69',
            '--popover': '#eff1f5',
            '--popover-foreground': '#4c4f69',
            '--primary': '#8839ef',
            '--primary-foreground': '#eff1f5',
            '--secondary': '#dce0e8',
            '--secondary-foreground': '#4c4f69',
            '--muted': '#e6e9ef',
            '--muted-foreground': '#6c6f85',
            '--accent': '#dce0e8',
            '--accent-foreground': '#4c4f69',
            '--border': '#ccd0da',
            '--input': '#ccd0da',
            '--sidebar': '#e6e9ef',
            '--sidebar-foreground': '#4c4f69',
            '--sidebar-border': '#ccd0da',
        },
        reader: { bg: '#eff1f5', fg: '#4c4f69', link: '#1e66f5' },
    },
    {
        id: 'solarized-light',
        name: 'Solarized Light',
        mode: 'light',
        swatches: ['#fdf6e3', '#eee8d5', '#268bd2', '#586e75'],
        vars: {
            '--background': '#fdf6e3',
            '--foreground': '#586e75',
            '--card': '#eee8d5',
            '--card-foreground': '#586e75',
            '--popover': '#fdf6e3',
            '--popover-foreground': '#586e75',
            '--primary': '#268bd2',
            '--primary-foreground': '#fdf6e3',
            '--secondary': '#eee8d5',
            '--secondary-foreground': '#586e75',
            '--muted': '#eee8d5',
            '--muted-foreground': '#93a1a1',
            '--accent': '#e4ddc8',
            '--accent-foreground': '#586e75',
            '--border': '#dcd5c0',
            '--input': '#dcd5c0',
            '--sidebar': '#eee8d5',
            '--sidebar-foreground': '#586e75',
            '--sidebar-border': '#dcd5c0',
        },
        reader: { bg: '#fdf6e3', fg: '#586e75', link: '#268bd2' },
    },

    // Dark Palettes
    {
        id: 'charcoal',
        name: 'Charcoal',
        mode: 'dark',
        swatches: ['#18181b', '#27272a', '#a1a1aa', '#f4f4f5'],
        vars: {
            '--background': '#18181b',
            '--foreground': '#f4f4f5',
            '--card': '#202024',
            '--card-foreground': '#f4f4f5',
            '--popover': '#202024',
            '--popover-foreground': '#f4f4f5',
            '--primary': '#f4f4f5',
            '--primary-foreground': '#18181b',
            '--secondary': '#27272a',
            '--secondary-foreground': '#f4f4f5',
            '--muted': '#27272a',
            '--muted-foreground': '#a1a1aa',
            '--accent': '#27272a',
            '--accent-foreground': '#f4f4f5',
            '--border': '#2e2e33',
            '--input': '#2e2e33',
            '--sidebar': '#141417',
            '--sidebar-foreground': '#f4f4f5',
            '--sidebar-border': '#2e2e33',
        },
        reader: { bg: '#18181b', fg: '#e4e4e7', link: '#60a5fa' },
    },
    {
        id: 'nord',
        name: 'Nord',
        mode: 'dark',
        swatches: ['#2e3440', '#3b4252', '#88c0d0', '#eceff4'],
        vars: {
            '--background': '#2e3440',
            '--foreground': '#eceff4',
            '--card': '#3b4252',
            '--card-foreground': '#eceff4',
            '--popover': '#3b4252',
            '--popover-foreground': '#eceff4',
            '--primary': '#88c0d0',
            '--primary-foreground': '#2e3440',
            '--secondary': '#434c5e',
            '--secondary-foreground': '#eceff4',
            '--muted': '#3b4252',
            '--muted-foreground': '#d8dee9',
            '--accent': '#434c5e',
            '--accent-foreground': '#eceff4',
            '--border': '#4c566a',
            '--input': '#4c566a',
            '--sidebar': '#272c36',
            '--sidebar-foreground': '#eceff4',
            '--sidebar-border': '#434c5e',
        },
        reader: { bg: '#2e3440', fg: '#eceff4', link: '#88c0d0' },
    },
    {
        id: 'catppuccin-mocha',
        name: 'Catppuccin Mocha',
        mode: 'dark',
        swatches: ['#1e1e2e', '#313244', '#cba6f7', '#cdd6f4'],
        vars: {
            '--background': '#1e1e2e',
            '--foreground': '#cdd6f4',
            '--card': '#262637',
            '--card-foreground': '#cdd6f4',
            '--popover': '#262637',
            '--popover-foreground': '#cdd6f4',
            '--primary': '#cba6f7',
            '--primary-foreground': '#1e1e2e',
            '--secondary': '#313244',
            '--secondary-foreground': '#cdd6f4',
            '--muted': '#313244',
            '--muted-foreground': '#a6adc8',
            '--accent': '#45475a',
            '--accent-foreground': '#cdd6f4',
            '--border': '#313244',
            '--input': '#313244',
            '--sidebar': '#181825',
            '--sidebar-foreground': '#cdd6f4',
            '--sidebar-border': '#313244',
        },
        reader: { bg: '#1e1e2e', fg: '#cdd6f4', link: '#89b4fa' },
    },
    {
        id: 'tokyo-night',
        name: 'Tokyo Night',
        mode: 'dark',
        swatches: ['#1a1b26', '#24283b', '#7aa2f7', '#c0caf5'],
        vars: {
            '--background': '#1a1b26',
            '--foreground': '#c0caf5',
            '--card': '#24283b',
            '--card-foreground': '#c0caf5',
            '--popover': '#24283b',
            '--popover-foreground': '#c0caf5',
            '--primary': '#7aa2f7',
            '--primary-foreground': '#1a1b26',
            '--secondary': '#292e42',
            '--secondary-foreground': '#c0caf5',
            '--muted': '#24283b',
            '--muted-foreground': '#a9b1d6',
            '--accent': '#292e42',
            '--accent-foreground': '#c0caf5',
            '--border': '#2f3549',
            '--input': '#2f3549',
            '--sidebar': '#16161e',
            '--sidebar-foreground': '#c0caf5',
            '--sidebar-border': '#292e42',
        },
        reader: { bg: '#1a1b26', fg: '#c0caf5', link: '#7aa2f7' },
    },
    {
        id: 'gruvbox-dark',
        name: 'Gruvbox Dark',
        mode: 'dark',
        swatches: ['#282828', '#3c3836', '#fabd2f', '#ebdbb2'],
        vars: {
            '--background': '#282828',
            '--foreground': '#ebdbb2',
            '--card': '#32302f',
            '--card-foreground': '#ebdbb2',
            '--popover': '#32302f',
            '--popover-foreground': '#ebdbb2',
            '--primary': '#fabd2f',
            '--primary-foreground': '#282828',
            '--secondary': '#3c3836',
            '--secondary-foreground': '#ebdbb2',
            '--muted': '#3c3836',
            '--muted-foreground': '#bdae93',
            '--accent': '#504945',
            '--accent-foreground': '#ebdbb2',
            '--border': '#504945',
            '--input': '#504945',
            '--sidebar': '#1d2021',
            '--sidebar-foreground': '#ebdbb2',
            '--sidebar-border': '#3c3836',
        },
        reader: { bg: '#282828', fg: '#ebdbb2', link: '#83a598' },
    },
    {
        id: 'rose-pine',
        name: 'Rosé Pine',
        mode: 'dark',
        swatches: ['#191724', '#1f1d2e', '#ebbcba', '#e0def4'],
        vars: {
            '--background': '#191724',
            '--foreground': '#e0def4',
            '--card': '#1f1d2e',
            '--card-foreground': '#e0def4',
            '--popover': '#1f1d2e',
            '--popover-foreground': '#e0def4',
            '--primary': '#ebbcba',
            '--primary-foreground': '#191724',
            '--secondary': '#26233a',
            '--secondary-foreground': '#e0def4',
            '--muted': '#26233a',
            '--muted-foreground': '#908caa',
            '--accent': '#26233a',
            '--accent-foreground': '#e0def4',
            '--border': '#2a273f',
            '--input': '#2a273f',
            '--sidebar': '#15131f',
            '--sidebar-foreground': '#e0def4',
            '--sidebar-border': '#26233a',
        },
        reader: { bg: '#191724', fg: '#e0def4', link: '#9ccfd8' },
    },
    {
        id: 'dracula',
        name: 'Dracula',
        mode: 'dark',
        swatches: ['#282a36', '#343746', '#bd93f9', '#f8f8f2'],
        vars: {
            '--background': '#282a36',
            '--foreground': '#f8f8f2',
            '--card': '#343746',
            '--card-foreground': '#f8f8f2',
            '--popover': '#343746',
            '--popover-foreground': '#f8f8f2',
            '--primary': '#bd93f9',
            '--primary-foreground': '#282a36',
            '--secondary': '#44475a',
            '--secondary-foreground': '#f8f8f2',
            '--muted': '#44475a',
            '--muted-foreground': '#bfc7d5',
            '--accent': '#44475a',
            '--accent-foreground': '#f8f8f2',
            '--border': '#44475a',
            '--input': '#44475a',
            '--sidebar': '#21222c',
            '--sidebar-foreground': '#f8f8f2',
            '--sidebar-border': '#44475a',
        },
        reader: { bg: '#282a36', fg: '#f8f8f2', link: '#8be9fd' },
    },
    {
        id: 'oled',
        name: 'OLED Black',
        mode: 'dark',
        swatches: ['#000000', '#121212', '#ffffff', '#fafafa'],
        vars: {
            '--background': '#000000',
            '--foreground': '#fafafa',
            '--card': '#0a0a0a',
            '--card-foreground': '#fafafa',
            '--popover': '#0a0a0a',
            '--popover-foreground': '#fafafa',
            '--primary': '#fafafa',
            '--primary-foreground': '#000000',
            '--secondary': '#18181b',
            '--secondary-foreground': '#fafafa',
            '--muted': '#18181b',
            '--muted-foreground': '#a1a1aa',
            '--accent': '#18181b',
            '--accent-foreground': '#fafafa',
            '--border': '#27272a',
            '--input': '#27272a',
            '--sidebar': '#000000',
            '--sidebar-foreground': '#fafafa',
            '--sidebar-border': '#27272a',
        },
        reader: { bg: '#000000', fg: '#fafafa', link: '#60a5fa' },
    },
];

export function getPaletteById(id?: string | null): ThemePalette {
    if (id) {
        const found = THEME_PALETTES.find((p) => p.id === id);
        if (found) return found;
    }
    const legacyMode = typeof localStorage !== 'undefined' ? localStorage.getItem('gnoril-theme') : null;
    return legacyMode === 'dark'
        ? THEME_PALETTES.find((p) => p.id === 'charcoal')!
        : THEME_PALETTES[0];
}

export function getActivePalette(): ThemePalette {
    const savedId = typeof localStorage !== 'undefined' ? localStorage.getItem('gnoril-palette') : null;
    return getPaletteById(savedId);
}

export function applyThemePalette(paletteId?: string | null): ThemePalette {
    const palette = getPaletteById(paletteId);
    const root = document.documentElement;
    root.dataset.theme = palette.id;
    root.classList.toggle('dark', palette.mode === 'dark');

    for (const [key, value] of Object.entries(palette.vars)) {
        root.style.setProperty(key, value);
    }

    try {
        localStorage.setItem('gnoril-palette', palette.id);
        localStorage.setItem('gnoril-theme', palette.mode);
    } catch {
        // ignore storage errors
    }

    window.dispatchEvent(new CustomEvent('gnoril-theme-change', { detail: palette }));
    return palette;
}

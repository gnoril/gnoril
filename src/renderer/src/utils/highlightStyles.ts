// Direct style injection for epub.js highlights
export const injectHighlightStyles = (viewerElement: HTMLElement | null) => {
    if (!viewerElement) return;

    const iframe = viewerElement.querySelector('iframe');
    if (!iframe?.contentDocument) return;

    const doc = iframe.contentDocument;

    // Remove old style if exists
    const oldStyle = doc.getElementById('epub-highlight-colors');
    if (oldStyle) oldStyle.remove();

    // Create and inject new style
    const style = doc.createElement('style');
    style.id = 'epub-highlight-colors';
    style.textContent = `
        .highlight-yellow, .highlight-yellow rect { 
            fill: rgb(255, 255, 0) !important; 
            background-color: rgb(255, 255, 0) !important; 
            fill-opacity: 1 !important;
            opacity: 1 !important;
            mix-blend-mode: difference !important;
        }
        .highlight-red, .highlight-red rect { 
            fill: rgb(255, 0, 0) !important; 
            background-color: rgb(255, 0, 0) !important; 
            fill-opacity: 1 !important;
            opacity: 1 !important;
            mix-blend-mode: difference !important;
        }
        .highlight-green, .highlight-green rect { 
            fill: rgb(0, 255, 0) !important; 
            background-color: rgb(0, 255, 0) !important; 
            fill-opacity: 1 !important;
            opacity: 1 !important;
            mix-blend-mode: difference !important;
        }
        .highlight-blue, .highlight-blue rect { 
            fill: rgb(0, 0, 255) !important; 
            background-color: rgb(0, 0, 255) !important; 
            fill-opacity: 1 !important;
            opacity: 1 !important;
            mix-blend-mode: difference !important;
        }
        .highlight-purple, .highlight-purple rect { 
            fill: rgb(128, 0, 128) !important; 
            background-color: rgb(128, 0, 128) !important; 
            fill-opacity: 1 !important;
            opacity: 1 !important;
            mix-blend-mode: difference !important;
        }
    `;
    doc.head.appendChild(style);
    console.log('✅ Highlight styles injected directly into iframe');
};

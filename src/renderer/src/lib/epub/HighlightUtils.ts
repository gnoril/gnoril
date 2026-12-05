/**
 * HighlightUtils
 * Simplified highlighting using CSS Custom Highlight API.
 */

// Types for CSS Custom Highlight API
declare global {
    interface CSS {
        highlights: Map<string, Highlight>;
    }
}

export class HighlightUtils {
    /**
     * Adds a range to the specified highlight group.
     * Note: Styles must be defined in CSS using ::highlight(className)
     */
    static highlight(range: Range, className: string) {
        if (typeof CSS === 'undefined' || !CSS.highlights) {
            console.warn('CSS Custom Highlight API not supported');
            return;
        }

        const highlight = CSS.highlights.get(className) || new Highlight();
        highlight.add(range);
        CSS.highlights.set(className, highlight);
    }

    /**
     * Removes a range from the specified highlight group.
     */
    static remove(range: Range, className: string) {
        if (typeof CSS === 'undefined' || !CSS.highlights) return;

        const highlight = CSS.highlights.get(className);
        if (highlight) {
            highlight.delete(range);
            // Clean up if empty
            if (highlight.size === 0) {
                CSS.highlights.delete(className);
            }
        }
    }

    /**
     * Clears all ranges from a highlight group.
     */
    static clear(className: string) {
        if (typeof CSS === 'undefined' || !CSS.highlights) return;
        CSS.highlights.delete(className);
    }
}

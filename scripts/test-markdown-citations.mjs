import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('chat citations work without turning links or code into controls', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const server = await createServer({
        root,
        configFile: false,
        server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
        const { MarkdownRenderer } = await server.ssrLoadModule(
            '/src/renderer/src/components/chat/MarkdownRenderer.tsx',
        );
        const html = renderToStaticMarkup(createElement(MarkdownRenderer, {
            content: 'Read [1] and 【2】. [3] is not a source.\n\n' +
                '[1](https://example.test) and [**reference [2]**](https://example.test/2). Code: `[1]`.',
            references: [{ location: 'first' }, { location: 'second' }],
            onNavigate: () => {},
        }));

        assert.deepEqual([...html.matchAll(/<button[^>]*title="Go to source (\d+)"/g)].map((match) => match[1]), ['1', '2']);
        assert.equal((html.match(/<button\b/g) ?? []).length, 2);
        assert.match(html, /\[3\] is not a source/);
        assert.match(html, /<a href="https:\/\/example\.test"[^>]*>1<\/a>/);
        assert.match(html, /<a href="https:\/\/example\.test\/2"[^>]*><strong[^>]*>reference \[2\]<\/strong><\/a>/);
        assert.match(html, /<code[^>]*>\[1\]<\/code>/);
    } finally {
        await server.close();
    }
});

import React, { useEffect, useRef, useState } from 'react';

interface TikzRendererProps {
    code: string;
}

export const TikzRenderer: React.FC<TikzRendererProps> = ({ code }) => {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [height, setHeight] = useState(200);

    useEffect(() => {
        if (!iframeRef.current) return;

        const iframe = iframeRef.current;

        // Create HTML document for the iframe
        const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <link rel="stylesheet" type="text/css" href="https://tikzjax.com/v1/fonts.css">
    <script src="https://tikzjax.com/v1/tikzjax.js"></script>
    <style>
        body {
            margin: 0;
            padding: 16px;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100px;
            background: transparent;
        }
        svg {
            max-width: 100%;
            height: auto;
        }
        .loading {
            color: #888;
            font-family: system-ui, sans-serif;
            font-size: 12px;
        }
        .error {
            color: #f87171;
            font-family: system-ui, sans-serif;
            font-size: 12px;
            text-align: center;
        }
    </style>
</head>
<body>
    <div class="loading" id="loader">Loading TikZ...</div>
    <script type="text/tikz">
${code}
    </script>
    <script>
        // Wait for tikzjax to process
        let attempts = 0;
        const maxAttempts = 150; // 15 seconds
        
        const checkRendered = setInterval(() => {
            const svg = document.querySelector('svg');
            const loader = document.getElementById('loader');
            
            if (svg) {
                clearInterval(checkRendered);
                if (loader) loader.style.display = 'none';
                // Notify parent of height
                window.parent.postMessage({
                    type: 'tikz-rendered',
                    height: document.body.scrollHeight
                }, '*');
            } else {
                attempts++;
                if (attempts >= maxAttempts) {
                    clearInterval(checkRendered);
                    if (loader) {
                        loader.className = 'error';
                        loader.textContent = 'TikZ rendering failed. Check console for errors.';
                    }
                    window.parent.postMessage({
                        type: 'tikz-error',
                        message: 'Rendering timeout'
                    }, '*');
                }
            }
        }, 100);
    </script>
</body>
</html>`;

        // Listen for messages from iframe
        const handleMessage = (event: MessageEvent) => {
            if (event.data?.type === 'tikz-rendered') {
                setLoading(false);
                setHeight(Math.max(event.data.height + 20, 100));
            } else if (event.data?.type === 'tikz-error') {
                setError(event.data.message);
                setLoading(false);
            }
        };

        window.addEventListener('message', handleMessage);

        // Set iframe content
        const blob = new Blob([html], { type: 'text/html' });
        iframe.src = URL.createObjectURL(blob);

        // Timeout fallback
        const timeout = setTimeout(() => {
            if (loading) {
                setError('TikZ rendering timed out');
                setLoading(false);
            }
        }, 20000);

        return () => {
            window.removeEventListener('message', handleMessage);
            clearTimeout(timeout);
            URL.revokeObjectURL(iframe.src);
        };
    }, [code]);

    if (error) {
        return (
            <div className="bg-red-900/20 border border-red-500/30 rounded-lg p-3 my-2">
                <div className="text-red-400 text-xs font-medium mb-1">TikZ Error</div>
                <div className="text-red-300/70 text-xs mb-2">{error}</div>
                <details className="text-xs">
                    <summary className="cursor-pointer text-foreground/50 hover:text-foreground/70">Show TikZ code</summary>
                    <pre className="mt-2 text-foreground/50 bg-black/20 p-2 rounded overflow-x-auto whitespace-pre-wrap text-[10px]">
                        {code}
                    </pre>
                </details>
            </div>
        );
    }

    return (
        <div className="my-2 relative bg-white rounded-lg overflow-hidden">
            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10">
                    <div className="flex items-center gap-2 text-xs text-gray-500">
                        <div className="w-4 h-4 border-2 border-blue-300 border-t-blue-600 rounded-full animate-spin" />
                        Rendering TikZ diagram...
                    </div>
                </div>
            )}
            <iframe
                ref={iframeRef}
                title="TikZ Diagram"
                className="w-full border-0"
                style={{ height: `${height}px`, background: 'white' }}
                sandbox="allow-scripts"
            />
        </div>
    );
};

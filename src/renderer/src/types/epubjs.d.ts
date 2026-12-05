declare module 'epubjs' {
    export interface Book {
        renderTo(element: HTMLElement | string, options?: any): Rendition;
        destroy(): void;
        loaded: {
            metadata: Promise<any>;
            navigation: Promise<any>;
        };
        spine: {
            get(target: string): { index: number;[key: string]: any } | null;
            [key: string]: any;
        };
    }

    export interface Themes {
        fontSize(size: string): void;
        font(name: string): void;
        register(name: string, styles: object | string): void;
        select(name: string): void;
        default(properties: object): void;
        override(name: string, properties: object): void;
    }

    export interface Rendition {
        themes: Themes;
        annotations: {
            add(type: string, cfiRange: string, data?: any, cb?: Function, className?: string): void;
            remove(cfiRange: string, type: string): void;
        };
        location: {
            start: {
                cfi: string;
            };
        };
        display(target?: string): Promise<void>;
        next(): Promise<void>;
        prev(): Promise<void>;
        resize(width?: string | number, height?: string | number): void;
        on(event: string, listener: Function): void;
    }

    function ePub(data: string | ArrayBuffer): Book;
    export default ePub;
}

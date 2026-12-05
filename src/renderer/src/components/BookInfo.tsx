import React from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";

export interface BookMetadata {
    title?: string;
    creator?: string;
    description?: string;
    pubdate?: string;
    publisher?: string;
    identifier?: string;
    language?: string;
    rights?: string;
    subject?: string[] | string;
    [key: string]: any;
}

interface BookInfoProps {
    metadata: BookMetadata | null;
    coverUrl: string | null;
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
}

export const BookInfo: React.FC<BookInfoProps> = ({ metadata, coverUrl, isOpen, onOpenChange }) => {
    if (!metadata) return null;

    const subjects = metadata.subject
        ? (Array.isArray(metadata.subject) ? metadata.subject : [metadata.subject])
        : [];

    return (
        <Sheet open={isOpen} onOpenChange={onOpenChange}>
            <SheetContent side="left" className="w-[400px] sm:w-[540px] bg-background border-r border-white/10 text-foreground shadow-2xl p-0">
                <SheetHeader className="p-6 pb-2 border-b border-white/10">
                    <SheetTitle className="text-foreground/90">Book Details</SheetTitle>
                </SheetHeader>
                <ScrollArea className="h-[calc(100vh-65px)]">
                    <div className="p-6 space-y-6">
                        {/* Cover & Title Section */}
                        <div className="flex flex-col items-center text-center space-y-4">
                            {coverUrl ? (
                                <div className="relative shadow-2xl rounded-lg overflow-hidden border border-white/10 max-w-[200px]">
                                    <img src={coverUrl} alt={metadata.title || "Book Cover"} className="w-full h-auto object-cover" />
                                </div>
                            ) : (
                                <div className="w-32 h-48 bg-white/5 rounded-lg border border-white/10 flex items-center justify-center">
                                    <span className="text-foreground/20">No Cover</span>
                                </div>
                            )}

                            <div>
                                <h2 className="text-2xl font-bold leading-tight text-foreground/90">{metadata.title || 'Untitled'}</h2>
                                <p className="text-lg text-foreground/60 mt-1">{metadata.creator || 'Unknown Author'}</p>
                            </div>
                        </div>

                        <Separator className="bg-white/10" />

                        {/* Description */}
                        {metadata.description && (
                            <div className="space-y-2">
                                <Label className="text-foreground/80 text-base">Synopsis</Label>
                                <div
                                    className="text-foreground/70 text-sm leading-relaxed prose prose-invert prose-sm max-w-none"
                                    dangerouslySetInnerHTML={{ __html: metadata.description }}
                                />
                            </div>
                        )}

                        <Separator className="bg-white/10" />

                        {/* Details Grid */}
                        <div className="grid grid-cols-2 gap-4 text-sm">
                            {metadata.publisher && (
                                <div className="space-y-1">
                                    <Label className="text-foreground/50 text-xs uppercase tracking-wider">Publisher</Label>
                                    <p className="text-foreground/80">{metadata.publisher}</p>
                                </div>
                            )}
                            {metadata.pubdate && (
                                <div className="space-y-1">
                                    <Label className="text-foreground/50 text-xs uppercase tracking-wider">Publication Date</Label>
                                    <p className="text-foreground/80">{metadata.pubdate}</p>
                                </div>
                            )}
                            {metadata.identifier && (
                                <div className="space-y-1">
                                    <Label className="text-foreground/50 text-xs uppercase tracking-wider">ISBN / Identifier</Label>
                                    <p className="text-foreground/80 font-mono text-xs break-all">{metadata.identifier}</p>
                                </div>
                            )}
                            {metadata.language && (
                                <div className="space-y-1">
                                    <Label className="text-foreground/50 text-xs uppercase tracking-wider">Language</Label>
                                    <p className="text-foreground/80 uppercase">{metadata.language}</p>
                                </div>
                            )}
                            {metadata.rights && (
                                <div className="col-span-2 space-y-1">
                                    <Label className="text-foreground/50 text-xs uppercase tracking-wider">Rights</Label>
                                    <p className="text-foreground/60 text-xs">{metadata.rights}</p>
                                </div>
                            )}
                        </div>

                        {/* Subjects */}
                        {subjects.length > 0 && (
                            <div className="space-y-2">
                                <Label className="text-foreground/50 text-xs uppercase tracking-wider">Tags</Label>
                                <div className="flex flex-wrap gap-2">
                                    {subjects.map((tag: string, i: number) => (
                                        <span key={i} className="px-2 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-foreground/70">
                                            {tag}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </ScrollArea>
            </SheetContent>
        </Sheet>
    );
};

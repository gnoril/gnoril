import React, { useState, useRef, useEffect } from 'react';
import type { Message, ChatSession, TOCItem, Annotation, Note, SearchMode, SelectedSegment } from '@/types';
import { useTagNavigation } from '@/hooks';
import { MessageBubble } from './MessageBubble';
import { ChatInput } from './ChatInput';
import { MentionSearch } from './MentionSearch';
import { SessionList } from './SessionList';
import { MessageSquare } from 'lucide-react';

interface ChatViewProps {
    messages: Message[];
    sessions: ChatSession[];
    currentSessionId: string | null;

    toc: TOCItem[];
    annotations: Annotation[];
    notes: Note[];
    availableBooks: Array<{ id: string; title: string; author?: string; coverImage?: string }>;
    bookId: string;

    onSendMessage: (text: string, images: string[], segments: SelectedSegment[], refs: Record<string, string>) => void;
    onSessionChange: (id: string) => void;
    onNewSession: () => void;
    onDeleteAllSessions: () => void;

    onNavigate: (ref: string) => void;
    onSwitchBook: (id: string, ctx?: any) => void;
    onOpenNote: (id: string) => void;

    initialSelectedSegments?: SelectedSegment[];
}

const flattenTOC = (items: TOCItem[]): TOCItem[] => {
    let result: TOCItem[] = [];
    items.forEach(item => {
        result.push(item);
        if (item.subitems) {
            result = result.concat(flattenTOC(item.subitems));
        }
    });
    return result;
};

export const ChatView: React.FC<ChatViewProps> = ({
    messages,
    sessions,
    currentSessionId,
    toc,
    annotations,
    notes,
    availableBooks,
    bookId,
    onSendMessage,
    onSessionChange,
    onNewSession,
    onDeleteAllSessions,
    onNavigate,
    onSwitchBook,
    onOpenNote,
    initialSelectedSegments = []
}) => {
    // Input State
    console.log('ChatView rendered, messages count:', messages.length, 'Last msg:', messages[messages.length - 1]);
    const [inputValue, setInputValue] = useState('');
    const [attachedImages, setAttachedImages] = useState<string[]>([]);
    const [selectedSegments, setSelectedSegments] = useState<SelectedSegment[]>(initialSelectedSegments);

    // Update segments if props change (e.g. from context menu)
    useEffect(() => {
        if (initialSelectedSegments.length > 0) {
            setSelectedSegments(prev => [...prev, ...initialSelectedSegments]);
        }
    }, [initialSelectedSegments]);

    // Search State
    const [searchMode, setSearchMode] = useState<SearchMode>('none');
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<any[]>([]);
    const [searchIndex, setSearchIndex] = useState(0);
    // const [pendingBookContext, setPendingBookContext] = useState<string | null>(null);

    // Refs for tag construction
    const [pendingRefs, setPendingRefs] = useState<Record<string, string>>({});

    // Loading state for message submission
    const [isLoading, setIsLoading] = useState(false);

    const messagesEndRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const messagesAreaRef = useRef<HTMLDivElement>(null);
    const inputAreaRef = useRef<HTMLDivElement>(null);

    // Navigation Hook
    const { handleTagClick, getTagTooltip } = useTagNavigation({
        toc,
        annotations,
        notes,
        onNavigate,
        onSwitchBook,
        onOpenNote,
        bookId
    });

    // Auto-scroll to bottom - use scrollTop instead of scrollIntoView to prevent parent scroll
    const scrollToBottom = () => {
        if (messagesAreaRef.current) {
            messagesAreaRef.current.scrollTop = messagesAreaRef.current.scrollHeight;
        }
    };

    // Height measurement logging
    useEffect(() => {
        if (containerRef.current && messagesAreaRef.current && inputAreaRef.current) {
            const containerHeight = containerRef.current.offsetHeight;
            const containerScrollHeight = containerRef.current.scrollHeight;
            const messagesHeight = messagesAreaRef.current.offsetHeight;
            const messagesScrollHeight = messagesAreaRef.current.scrollHeight;
            const inputHeight = inputAreaRef.current.offsetHeight;

            // Get computed styles
            const containerStyle = getComputedStyle(containerRef.current);
            const messagesStyle = getComputedStyle(messagesAreaRef.current);
            const inputStyle = getComputedStyle(inputAreaRef.current);

            // Get bounding rects to see actual visual positions
            const containerRect = containerRef.current.getBoundingClientRect();
            const messagesRect = messagesAreaRef.current.getBoundingClientRect();
            const inputRect = inputAreaRef.current.getBoundingClientRect();

            console.log('📐 Layout Measurements:', {
                container: {
                    offsetHeight: containerHeight,
                    scrollHeight: containerScrollHeight,
                    isOverflowing: containerScrollHeight > containerHeight,
                    flexDirection: containerStyle.flexDirection,
                    display: containerStyle.display,
                    position: `top: ${containerRect.top}, bottom: ${containerRect.bottom}`
                },
                messagesArea: {
                    offsetHeight: messagesHeight,
                    scrollHeight: messagesScrollHeight,
                    isOverflowing: messagesScrollHeight > messagesHeight,
                    scrollTop: messagesAreaRef.current.scrollTop,
                    order: messagesStyle.order,
                    flex: messagesStyle.flex,
                    position: `top: ${messagesRect.top}, bottom: ${messagesRect.bottom}`,
                    visuallyFirst: messagesRect.top < inputRect.top
                },
                inputArea: {
                    offsetHeight: inputHeight,
                    order: inputStyle.order,
                    flexShrink: inputStyle.flexShrink,
                    position: `top: ${inputRect.top}, bottom: ${inputRect.bottom}`,
                    visuallyFirst: inputRect.top < messagesRect.top
                },
                messageCount: messages.length,
                totalAccountedHeight: messagesHeight + inputHeight,
                visualOrder: inputRect.top < messagesRect.top ? 'INPUT FIRST (WRONG!)' : 'MESSAGES FIRST (CORRECT)'
            });
        }
        scrollToBottom();
    }, [messages]);

    // Track when streaming completes to reset loading state
    useEffect(() => {
        if (messages.length > 0) {
            const lastMessage = messages[messages.length - 1];
            // If last message is from assistant and not streaming, loading is done
            if (lastMessage.role === 'assistant' && !lastMessage.isStreaming) {
                setIsLoading(false);
            }
        }
    }, [messages]);

    // ============ Handlers ============

    const handleSend = () => {
        if ((!inputValue.trim() && attachedImages.length === 0 && selectedSegments.length === 0)) return;
        if (isLoading) return; // Prevent sending while loading

        // Set loading state
        setIsLoading(true);

        onSendMessage(inputValue, attachedImages, selectedSegments, pendingRefs);

        setInputValue('');
        setAttachedImages([]);
        setSelectedSegments([]);
        setPendingRefs({});
    };

    const handleInputChange = (val: string) => {
        setInputValue(val);

        // Detect Search Mode Trigger
        const lastChar = val.slice(-1);
        if (lastChar === '#') {
            setSearchMode('chapter');
            setSearchQuery('');
            setSearchIndex(0);
        } else if (lastChar === '@') {
            setSearchMode('highlight');
            setSearchQuery('');
            setSearchIndex(0);
        } else if (lastChar === '%') {
            setSearchMode('notes');
            setSearchQuery('');
            setSearchIndex(0);
        } else if (lastChar === '&') {
            setSearchMode('books');
            setSearchQuery('');
            setSearchIndex(0);
        }
    };

    // Filter Search Results
    useEffect(() => {
        if (searchMode === 'none') {
            if (searchResults.length > 0) {
                setSearchResults([]);
            }
            return;
        }

        const lowerQuery = searchQuery.toLowerCase();
        let results: any[] = [];

        if (searchMode === 'chapter') {
            results = flattenTOC(toc).filter(c => c.label.toLowerCase().includes(lowerQuery));
        } else if (searchMode === 'highlight') {
            results = annotations.filter(a => a.text?.toLowerCase().includes(lowerQuery));
        } else if (searchMode === 'notes') {
            results = notes.filter(n => n.title.toLowerCase().includes(lowerQuery));
        } else if (searchMode === 'books') {
            results = availableBooks.filter(b => b.title.toLowerCase().includes(lowerQuery));
        }

        setSearchResults(results.slice(0, 50));
        setSearchIndex(0);
    }, [searchMode, searchQuery, toc, annotations, notes, availableBooks]);

    const handleSearchSelect = (item: any) => {
        let tagText = '';
        let refValue = '';

        if (searchMode === 'chapter') {
            tagText = `#${(item.label || '').replace(/ /g, '\u00A0')}`;
            refValue = item.href;
        } else if (searchMode === 'highlight') {
            const shortText = (item.text || '').substring(0, 15).replace(/ /g, '\u00A0');
            tagText = `@${shortText}${item.text?.length > 15 ? '...' : ''}`;
            refValue = item.cfiRange;
        } else if (searchMode === 'notes') {
            tagText = `%${(item.title || 'Note').replace(/ /g, '\u00A0')}`;
            refValue = item.id;
        } else if (searchMode === 'books') {
            tagText = `&${(item.title || 'Book').replace(/ /g, '\u00A0')}`;
            // For books, we might trigger sub-search or just link
            // Original code set PendingContext and mode to context_menu
            // We'll simplify for now: just link
            refValue = item.id;
        }

        // Remove trigger char and add tag
        const newValue = inputValue.slice(0, -1) + tagText + ' ';
        setInputValue(newValue);

        // Store Ref
        setPendingRefs(prev => ({
            ...prev,
            [tagText]: refValue
        }));

        setSearchMode('none');
    };

    return (
        <div ref={containerRef} className="flex flex-col h-full overflow-hidden">
            {/* Messages Area - flex-1 fills space, min-h-0 allows shrinking, overflow-y-auto enables scrolling */}
            <div ref={messagesAreaRef} className="flex-1 min-h-0 overflow-y-auto p-4 scrollbar-none">
                <style>{`.scrollbar-none::-webkit-scrollbar { display: none; }`}</style>

                {/* Session List (Sticky or Scrolled?) - Original was above input. */}
                {/* We render messages here */}

                {messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-foreground/30 text-center p-8 space-y-4 h-full">
                        <div className="w-16 h-16 rounded-2xl bg-white/5 flex items-center justify-center mb-2">
                            <MessageSquare size={32} className="opacity-50" />
                        </div>
                        <div>
                            <p className="text-sm font-medium text-foreground/50">Start a conversation</p>
                            <p className="text-xs text-foreground/30 mt-1 max-w-[200px]">
                                Ask questions about the book, or use tags like #Chapter1 or @Highlight to reference content.
                            </p>
                        </div>
                    </div>
                ) : (
                    messages.map(msg => (
                        <MessageBubble
                            key={msg.id}
                            message={msg}
                            onTagClick={handleTagClick}
                            getTooltip={getTagTooltip}
                            onNavigate={onNavigate}
                        />
                    ))
                )}
                <div ref={messagesEndRef} />
            </div>

            {/* Input & Sessions Area - shrink-0 keeps it fixed at bottom */}
            <div ref={inputAreaRef} className="p-4 bg-transparent shrink-0 relative z-20">
                <SessionList
                    sessions={sessions}
                    currentSessionId={currentSessionId}
                    onSelect={onSessionChange}
                    onNew={onNewSession}
                    onDeleteAll={onDeleteAllSessions}
                />

                {searchMode !== 'none' ? (
                    <MentionSearch
                        mode={searchMode}
                        query={searchQuery}
                        onQueryChange={setSearchQuery}
                        results={searchResults}
                        selectedIndex={searchIndex}
                        onSelect={handleSearchSelect}
                        onClose={() => setSearchMode('none')}
                        onKeyDown={(e) => {
                            if (e.key === 'ArrowUp') { e.preventDefault(); setSearchIndex(i => Math.max(0, i - 1)); }
                            else if (e.key === 'ArrowDown') { e.preventDefault(); setSearchIndex(i => Math.min(searchResults.length - 1, i + 1)); }
                            else if (e.key === 'Enter') { e.preventDefault(); if (searchResults[searchIndex]) handleSearchSelect(searchResults[searchIndex]); }
                            else if (e.key === 'Escape') { setSearchMode('none'); }
                        }}
                    />
                ) : (
                    <ChatInput
                        value={inputValue}
                        refs={pendingRefs}
                        onChange={handleInputChange}
                        onSend={handleSend}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleSend();
                            }
                        }}
                        attachedImages={attachedImages}
                        selectedSegments={selectedSegments}
                        onRemoveImage={(i) => setAttachedImages(prev => prev.filter((_, idx) => idx !== i))}
                        onRemoveSegment={(i) => setSelectedSegments(prev => prev.filter((_, idx) => idx !== i))}
                        onDrop={(e) => {
                            // Handle Drop (Simplified)
                            e.preventDefault();
                            // logic to read files... omitted for brevity in this step
                        }}
                        onTagClick={handleTagClick}
                        getTooltip={getTagTooltip}
                        disabled={isLoading}
                    />
                )}
            </div>
        </div>
    );
};

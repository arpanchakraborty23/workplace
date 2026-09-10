import { memo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Copy, Check, FileCode, FileDown, FileIcon, ExternalLink, Eye } from "lucide-react";
import { openSignedFile } from "@/lib/api";

interface ChatMessageProps {
  content: string;
  isMine?: boolean;
  onPreviewImage?: (src: string, alt?: string) => void;
}

function CodeBlockCopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <button
      onClick={handleCopy}
      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors"
      title="Copy code"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-400" />
          <span className="text-emerald-400">Copied!</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function ChatMessageInner({ content, isMine, onPreviewImage }: ChatMessageProps) {
  if (!content) return null;

  return (
    <div className={`chat-markdown text-[15px] leading-[1.7] break-words ${isMine ? "text-foreground font-medium" : "text-foreground/95"}`}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw]}
        urlTransform={(url) => url}
        components={{
          // Images with constrained size & click-to-preview
          img({ src, alt }) {
            if (!src) return null;
            return (
              <div className="my-2.5 max-w-[420px] w-full group relative rounded-xl overflow-hidden border border-border/80 bg-black/20 shadow-xs">
                <img
                  src={src}
                  alt={alt || "Image"}
                  className="w-full max-h-[400px] object-cover rounded-xl cursor-pointer hover:opacity-95 transition-all"
                  loading="lazy"
                  onClick={() => onPreviewImage?.(src, alt)}
                />
                <div
                  onClick={() => onPreviewImage?.(src, alt)}
                  className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                >
                  <span className="bg-background/90 text-foreground border border-border px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1.5 shadow-md backdrop-blur-xs">
                    <Eye className="h-3 w-3 text-primary" /> Click to preview
                  </span>
                </div>
              </div>
            );
          },

          // Paragraph
          p({ children }) {
            return <p className="my-2.5 leading-relaxed first:mt-0 last:mb-0">{children}</p>;
          },

          // Code blocks & Inline code
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            const codeStr = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || codeStr.includes("\n");

            if (isBlock) {
              const lang = match ? match[1] : "code";
              return (
                <div className="my-3 rounded-xl overflow-hidden border border-border/80 bg-[#1e1e24] shadow-sm">
                  {/* Top Bar */}
                  <div className="flex items-center justify-between px-3.5 py-1.5 bg-[#18181c] border-b border-white/[0.08] text-[11px] text-zinc-400">
                    <div className="flex items-center gap-1.5 font-mono text-zinc-300 lowercase">
                      <FileCode className="h-3.5 w-3.5 text-zinc-400" />
                      <span>{lang}</span>
                    </div>
                    <CodeBlockCopyButton code={codeStr} />
                  </div>
                  {/* Syntax Highlighter */}
                  <div className="relative text-[12px] font-mono">
                    <SyntaxHighlighter
                      style={oneDark}
                      language={match ? match[1] : "text"}
                      PreTag="div"
                      customStyle={{
                        margin: 0,
                        padding: "1rem",
                        borderRadius: 0,
                        fontSize: "12px",
                        lineHeight: "1.6",
                        background: "transparent",
                      }}
                    >
                      {codeStr}
                    </SyntaxHighlighter>
                  </div>
                </div>
              );
            }

            // Inline Code Pill
            return (
              <code
                className={`px-1.5 py-0.5 rounded-md text-[12px] font-mono font-medium ${
                  isMine
                    ? "bg-white/20 text-white"
                    : "bg-muted text-primary border border-border/50"
                }`}
                {...props}
              >
                {children}
              </code>
            );
          },

          // Links
          a({ href, children, ...props }) {
            if (href?.startsWith("file:")) {
              const filePath = href.replace("file:", "");
              const fileName = String(children).replace(/^📄\s*/, "");
              return (
                <button
                  onClick={() => openSignedFile({ file_path: filePath, file_name: fileName })}
                  className="inline-flex items-center gap-2 px-3 py-1.5 my-1 rounded-lg bg-muted/50 border border-border hover:bg-muted transition-colors text-left"
                >
                  <FileIcon className="h-4 w-4 text-primary shrink-0" />
                  <span className="text-[12px] text-foreground font-medium">{children}</span>
                  <FileDown className="h-3 w-3 text-muted-foreground shrink-0" />
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-primary hover:underline font-medium"
                {...props}
              >
                <span>{children}</span>
                <ExternalLink className="h-3 w-3 ml-0.5 opacity-70" />
              </a>
            );
          },

          // Headings
          h1({ children }) {
            return <h1 className="text-[18px] font-bold text-foreground mt-4 mb-2 tracking-tight first:mt-0">{children}</h1>;
          },
          h2({ children }) {
            return <h2 className="text-[16px] font-semibold text-foreground mt-3.5 mb-1.5 tracking-tight first:mt-0">{children}</h2>;
          },
          h3({ children }) {
            return <h3 className="text-[14.5px] font-semibold text-foreground mt-3 mb-1 first:mt-0">{children}</h3>;
          },
          h4({ children }) {
            return <h4 className="text-[13.5px] font-semibold text-foreground mt-2 mb-1">{children}</h4>;
          },

          // Bold & Italic
          strong({ children }) {
            return <strong className="font-semibold text-foreground">{children}</strong>;
          },
          em({ children }) {
            return <em className="italic opacity-90">{children}</em>;
          },

          // Blockquote
          blockquote({ children }) {
            return (
              <blockquote className="border-l-3 border-primary/60 pl-3.5 py-1 my-2.5 text-[13px] text-muted-foreground italic bg-muted/20 rounded-r-md">
                {children}
              </blockquote>
            );
          },

          // Lists
          ul({ children }) {
            return <ul className="list-disc pl-5 my-2.5 space-y-1">{children}</ul>;
          },
          ol({ children }) {
            return <ol className="list-decimal pl-5 my-2.5 space-y-1">{children}</ol>;
          },
          li({ children }) {
            return <li className="leading-relaxed pl-0.5">{children}</li>;
          },

          // Tables
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto rounded-xl border border-border bg-card/60">
                <table className="w-full text-left text-[12.5px] border-collapse">{children}</table>
              </div>
            );
          },
          thead({ children }) {
            return <thead className="bg-muted/50 border-b border-border text-foreground font-semibold">{children}</thead>;
          },
          th({ children }) {
            return <th className="px-3.5 py-2 font-semibold text-foreground">{children}</th>;
          },
          td({ children }) {
            return <td className="px-3.5 py-2 border-b border-border/40 text-foreground/90">{children}</td>;
          },

          // Horizontal rule
          hr() {
            return <hr className="my-3.5 border-border" />;
          },

          // Task lists (GFM checkboxes)
          input({ checked, ...props }) {
            return (
              <input
                type="checkbox"
                checked={checked}
                readOnly
                className="mr-2 h-3.5 w-3.5 rounded border-muted-foreground text-primary focus:ring-0"
                {...props}
              />
            );
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}

export const ChatMessage = memo(ChatMessageInner);

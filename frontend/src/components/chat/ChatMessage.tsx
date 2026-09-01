import { memo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Copy, Check, FileCode, FileDown, FileIcon } from "lucide-react";
import { openSignedFile } from "@/lib/api";

interface ChatMessageProps {
  content: string;
  isMine: boolean;
}

function CopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      onClick={handleCopy}
      className="absolute top-1.5 right-1.5 p-1 rounded bg-white/10 hover:bg-white/20 transition-colors"
      title="Copy code"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-white/50" />}
    </button>
  );
}

function ChatMessageInner({ content, isMine }: ChatMessageProps) {
  return (
    <div className="text-[12px] break-words whitespace-pre-wrap leading-relaxed">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw]}
        components={{
          // Inline code
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            const isBlock = String(children).includes("\n");

            if (isBlock && match) {
              const codeStr = String(children).replace(/\n$/, "");
              return (
                <div className="relative my-1.5 rounded-lg overflow-hidden border border-white/[0.08]">
                  <div className="flex items-center gap-1.5 px-3 py-1 bg-white/[0.06] border-b border-white/[0.08] text-[9px] text-white/40 uppercase tracking-wider">
                    <FileCode className="h-3 w-3" />
                    {match[1]}
                  </div>
                  <div className="relative">
                    <CopyButton code={codeStr} />
                    <SyntaxHighlighter
                      style={oneDark}
                      language={match[1]}
                      PreTag="div"
                      customStyle={{
                        margin: 0,
                        borderRadius: 0,
                        fontSize: "11px",
                        lineHeight: "1.5",
                        background: "rgba(0,0,0,0.3)",
                      }}
                    >
                      {codeStr}
                    </SyntaxHighlighter>
                  </div>
                </div>
              );
            }

            // Inline code
            return (
              <code
                className={`px-1 py-0.5 rounded text-[11px] font-mono ${
                  isMine ? "bg-white/15 text-white/90" : "bg-white/[0.08] text-white/80"
                }`}
                {...props}
              >
                {children}
              </code>
            );
          },
          // Links
          a({ href, children, ...props }) {
            // File attachment links — render as download/preview button
            if (href?.startsWith("file:")) {
              const filePath = href.replace("file:", "");
              const fileName = String(children).replace(/^📄\s*/, "");
              return (
                <button
                  onClick={() => openSignedFile({ file_path: filePath, file_name: fileName })}
                  className="inline-flex items-center gap-2 px-3 py-2 my-1 rounded-lg bg-white/[0.06] border border-white/[0.1] hover:bg-white/[0.1] transition-colors text-left"
                >
                  <FileIcon className="h-4 w-4 text-sky-400 shrink-0" />
                  <span className="text-[12px] text-sky-300 hover:text-sky-200">{children}</span>
                  <FileDown className="h-3 w-3 text-white/30 shrink-0" />
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-300 hover:text-sky-200 underline underline-offset-2"
                {...props}
              >
                {children}
              </a>
            );
          },
          // Bold
          strong({ children }) {
            return <strong className="font-semibold text-white/90">{children}</strong>;
          },
          // Italic
          em({ children }) {
            return <em className="italic text-white/70">{children}</em>;
          },
          // Strikethrough
          del({ children }) {
            return <del className="line-through text-white/40">{children}</del>;
          },
          // Blockquote
          blockquote({ children }) {
            return (
              <blockquote className={`border-l-2 pl-2 my-1 text-[11px] ${
                isMine ? "border-white/30 text-white/60" : "border-primary/50 text-white/50"
              }`}>
                {children}
              </blockquote>
            );
          },
          // Unordered list
          ul({ children }) {
            return <ul className="list-disc list-inside my-1 space-y-0.5">{children}</ul>;
          },
          // Ordered list
          ol({ children }) {
            return <ol className="list-decimal list-inside my-1 space-y-0.5">{children}</ol>;
          },
          // Table
          table({ children }) {
            return (
              <div className="my-2 overflow-x-auto rounded-lg border border-white/[0.08]">
                <table className="w-full text-[11px] border-collapse">{children}</table>
              </div>
            );
          },
          thead({ children }) {
            return <thead className="bg-white/[0.06]">{children}</thead>;
          },
          th({ children }) {
            return <th className="px-2 py-1 text-left font-medium text-white/60 border-b border-white/[0.08]">{children}</th>;
          },
          td({ children }) {
            return <td className="px-2 py-1 border-b border-white/[0.04] text-white/70">{children}</td>;
          },
          // Horizontal rule
          hr() {
            return <hr className="my-2 border-white/[0.08]" />;
          },
          // Headings
          h1({ children }) {
            return <h1 className="text-[15px] font-bold text-white/90 mt-2 mb-1">{children}</h1>;
          },
          h2({ children }) {
            return <h2 className="text-[14px] font-bold text-white/90 mt-2 mb-1">{children}</h2>;
          },
          h3({ children }) {
            return <h3 className="text-[13px] font-semibold text-white/90 mt-1.5 mb-0.5">{children}</h3>;
          },
          // Task lists (GFM)
          input({ checked, ...props }) {
            return (
              <input
                type="checkbox"
                checked={checked}
                readOnly
                className="mr-1 rounded border-white/20"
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

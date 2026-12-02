import Markdown, { type Options as MarkdownOptions } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import { JsonCode, parseJsonText } from "./json-code";

const allowedMarkdownElements = [
  "a",
  "blockquote",
  "br",
  "code",
  "del",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
] as const;

/**
 * rehype-highlight builds a fresh lowlight instance, registering every language, each time a
 * processor carrying it is frozen, and react-markdown freezes a new processor per message. Build
 * that transform once and hand every processor the same one, so a conversation of many messages
 * pays the highlighter's setup once instead of once per message.
 */
const highlightCode = rehypeHighlight();
const rehypePlugins: MarkdownOptions["rehypePlugins"] = [() => highlightCode];

export function MessageResponse({ children, label }: { children: string; label: string }) {
  const json = parseJsonText(children);
  if (json !== undefined) {
    return <JsonCode className="whitespace-pre" label={`${label} formatted JSON`} value={json} />;
  }
  return (
    <div className="message-markdown">
      <Markdown
        allowedElements={allowedMarkdownElements}
        rehypePlugins={rehypePlugins}
        skipHtml={true}
      >
        {children}
      </Markdown>
    </div>
  );
}

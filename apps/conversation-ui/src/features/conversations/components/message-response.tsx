import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { urlAttributes } from "html-url-attributes";
import type { ReactElement } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { defaultUrlTransform } from "react-markdown";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { VFile } from "vfile";
import { sharedRehypeHighlight } from "../code-highlighting";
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

const allowedElements: readonly string[] = allowedMarkdownElements;

/**
 * One processor, frozen once, renders every message. react-markdown's `Markdown` component builds
 * and freezes a new processor per message, and freezing runs rehype-highlight's setup, which builds
 * a fresh lowlight instance and registers every language again. Sharing the frozen processor pays
 * that setup once per page. The pipeline matches `Markdown`'s: raw HTML reaches the tree only so
 * `renderMarkdown` can drop it, as `skipHtml` does.
 */
const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(sharedRehypeHighlight)
  .freeze();

/**
 * Renders Markdown the way react-markdown's `Markdown` does with `skipHtml`, `allowedElements` and
 * the default URL transform: raw HTML is removed, URL attributes are made safe, and elements outside
 * the allowlist are removed with their content.
 */
function renderMarkdown(markdown: string): ReactElement {
  const file = new VFile(markdown);
  const tree = markdownProcessor.runSync(markdownProcessor.parse(file), file);
  visit(tree, (node, index, parent) => {
    if (parent === undefined || index === undefined) {
      return;
    }
    if (node.type === "raw") {
      parent.children.splice(index, 1);
      return index;
    }
    if (node.type !== "element") {
      return;
    }
    for (const [attribute, tagNames] of Object.entries(urlAttributes)) {
      if (
        Object.hasOwn(node.properties, attribute) &&
        (tagNames === null || tagNames.includes(node.tagName))
      ) {
        node.properties[attribute] = defaultUrlTransform(String(node.properties[attribute] || ""));
      }
    }
    if (!allowedElements.includes(node.tagName)) {
      parent.children.splice(index, 1);
      return index;
    }
  });
  return toJsxRuntime(tree, {
    Fragment,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  });
}

export function MessageResponse({ children, label }: { children: string; label: string }) {
  const json = parseJsonText(children);
  if (json !== undefined) {
    return <JsonCode className="whitespace-pre" label={`${label} formatted JSON`} value={json} />;
  }
  return <div className="message-markdown">{renderMarkdown(children)}</div>;
}

import rehypeHighlight from "rehype-highlight";
import { VFile } from "vfile";

const highlight = rehypeHighlight();
// The tree's types, read from the transform itself so that none of its own dependencies is named.
type Root = Parameters<typeof highlight>[0];
type Element = Extract<Root["children"][number], { type: "element" }>;
type ElementContent = Element["children"][number];

/**
 * rehype-highlight's transform, built once: each build registers every language again, so the
 * Markdown processor and the diff view share this one.
 */
export const sharedRehypeHighlight = () => highlight;

/** A run of code with its highlight.js classes, outermost first, as the highlighter nested them. */
export interface CodeSegment {
  classes: readonly string[];
  text: string;
}

const languagesByExtension: Readonly<Record<string, string>> = {
  bash: "bash",
  c: "c",
  cc: "cpp",
  cjs: "javascript",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  cts: "typescript",
  cxx: "cpp",
  diff: "diff",
  go: "go",
  gql: "graphql",
  graphql: "graphql",
  h: "c",
  hpp: "cpp",
  htm: "xml",
  html: "xml",
  ini: "ini",
  java: "java",
  js: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "javascript",
  kt: "kotlin",
  kts: "kotlin",
  less: "less",
  lua: "lua",
  m: "objectivec",
  markdown: "markdown",
  md: "markdown",
  mjs: "javascript",
  mk: "makefile",
  mts: "typescript",
  patch: "diff",
  php: "php",
  pl: "perl",
  pm: "perl",
  py: "python",
  pyi: "python",
  r: "r",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sh: "bash",
  sql: "sql",
  svg: "xml",
  swift: "swift",
  toml: "ini",
  ts: "typescript",
  tsx: "typescript",
  vb: "vbnet",
  vue: "xml",
  wat: "wasm",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
};

const languagesByFileName: Readonly<Record<string, string>> = {
  ".bashrc": "bash",
  ".zshrc": "bash",
  Gemfile: "ruby",
  GNUmakefile: "makefile",
  Makefile: "makefile",
  Rakefile: "ruby",
  makefile: "makefile",
};

/** The highlighter's name for a file's language, or `null` when the file is shown as plain text. */
export function languageForFile(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (Object.hasOwn(languagesByFileName, name)) return languagesByFileName[name] ?? null;
  const dot = name.lastIndexOf(".");
  const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(languagesByExtension, extension)
    ? (languagesByExtension[extension] ?? null)
    : null;
}

/** Longer code, such as a minified bundle, would hold the page up while it is highlighted. */
const highlightedLengthLimit = 400_000;

const plainLines = (lines: readonly string[]): CodeSegment[][] =>
  lines.map((text) => (text ? [{ classes: [], text }] : []));

function collectLines(
  nodes: readonly ElementContent[],
  classes: readonly string[],
  lines: CodeSegment[][],
): void {
  for (const node of nodes) {
    if (node.type === "element") {
      const own = node.properties.className;
      collectLines(
        node.children,
        Array.isArray(own) ? [...classes, own.map(String).join(" ")] : classes,
        lines,
      );
    } else if (node.type === "text") {
      for (const [index, text] of node.value.split("\n").entries()) {
        if (index > 0) lines.push([]);
        if (text) lines.at(-1)?.push({ classes, text });
      }
    }
  }
}

/** Highlights consecutive lines together, so a comment or string that spans lines is known as one. */
export function highlightLines(lines: readonly string[], language: string | null): CodeSegment[][] {
  const source = lines.join("\n");
  if (language === null || source.length > highlightedLengthLimit) return plainLines(lines);
  const code: Element = {
    children: [{ type: "text", value: source }],
    properties: { className: [`language-${language}`] },
    tagName: "code",
    type: "element",
  };
  const tree: Root = {
    children: [{ children: [code], properties: {}, tagName: "pre", type: "element" }],
    type: "root",
  };
  highlight(tree, new VFile());
  const highlighted: CodeSegment[][] = [[]];
  collectLines(code.children, [], highlighted);
  // The diff's own text is the authority: anything the highlighter altered is shown plain.
  const unaltered =
    highlighted.length === lines.length &&
    highlighted.every((line, index) => line.map(({ text }) => text).join("") === lines[index]);
  return unaltered ? highlighted : plainLines(lines);
}

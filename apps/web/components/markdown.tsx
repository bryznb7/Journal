import { createElement, Fragment, type ReactNode } from "react";
import { parseMarkdown, type Block, type Inline } from "../lib/markdown";

// Renders lib/markdown.ts trees as React elements only, so stored text is never parsed as HTML.
// Headings start at h3: the page has the h1 and its cards use h2.

function inline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text": return <Fragment key={index}>{node.text}</Fragment>;
      case "br": return <br key={index} />;
      case "code": return <code key={index}>{node.text}</code>;
      case "strong": return <strong key={index}>{inline(node.children)}</strong>;
      case "em": return <em key={index}>{inline(node.children)}</em>;
      case "del": return <del key={index}>{inline(node.children)}</del>;
      case "link": return <a key={index} href={node.href} target="_blank" rel="noopener noreferrer nofollow">{inline(node.children)}</a>;
    }
  });
}

function blocks(list: Block[]): ReactNode[] {
  return list.map((block, index) => {
    switch (block.type) {
      case "p": return <p key={index}>{inline(block.children)}</p>;
      case "heading": return createElement(`h${Math.min(block.level + 2, 6)}`, { key: index }, inline(block.children));
      case "hr": return <hr key={index} />;
      case "code": return <pre key={index}><code>{block.text}</code></pre>;
      case "quote": return <blockquote key={index}>{blocks(block.children)}</blockquote>;
      case "list": {
        const items = block.items.map((item, i) => <li key={i} className={item.task === null ? undefined : "task"}>
          {item.task !== null && <><input type="checkbox" disabled defaultChecked={item.task === "done"} aria-label={item.task === "done" ? "Done" : "Not done"} />{" "}</>}
          {inline(item.children)}
        </li>);
        return block.ordered
          ? <ol key={index} start={block.start === 1 ? undefined : block.start}>{items}</ol>
          : <ul key={index}>{items}</ul>;
      }
    }
  });
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={className ? `markdown ${className}` : "markdown"}>{blocks(parseMarkdown(text))}</div>;
}

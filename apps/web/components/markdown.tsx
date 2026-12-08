import { createElement, Fragment, type ReactNode } from "react";
import { linkAddress, parseMarkdown, type Block, type Inline } from "../lib/markdown";

function inline(nodes: Inline[], addresses: boolean): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text": return <Fragment key={index}>{node.text}</Fragment>;
      case "br": return <br key={index} />;
      case "code": return <code key={index}>{node.text}</code>;
      case "strong": return <strong key={index}>{inline(node.children, addresses)}</strong>;
      case "em": return <em key={index}>{inline(node.children, addresses)}</em>;
      case "del": return <del key={index}>{inline(node.children, addresses)}</del>;
      case "link": {
        const address = addresses ? linkAddress(node) : null;
        const link = <a key={index} href={node.href} target="_blank" rel="noopener noreferrer nofollow">{inline(node.children, addresses)}</a>;
        return address ? <Fragment key={index}>{link}<span className="link-address"> ({address})</span></Fragment> : link;
      }
    }
  });
}

function blocks(list: Block[], addresses: boolean): ReactNode[] {
  return list.map((block, index) => {
    switch (block.type) {
      case "p": return <p key={index}>{inline(block.children, addresses)}</p>;
      case "heading": return createElement(`h${Math.min(block.level + 2, 6)}`, { key: index }, inline(block.children, addresses));
      case "hr": return <hr key={index} />;
      case "code": return <pre key={index}><code>{block.text}</code></pre>;
      case "quote": return <blockquote key={index}>{blocks(block.children, addresses)}</blockquote>;
      case "list": {
        const items = block.items.map((item, i) => <li key={i} className={item.task === null ? undefined : "task"}>
          {item.task !== null && <><input type="checkbox" disabled defaultChecked={item.task === "done"} aria-label={item.task === "done" ? "Done" : "Not done"} />{" "}</>}
          {inline(item.children, addresses)}
        </li>);
        return block.ordered
          ? <ol key={index} start={block.start === 1 ? undefined : block.start}>{items}</ol>
          : <ul key={index}>{items}</ul>;
      }
    }
  });
}

export function Markdown({ text, className, linkAddresses = false }: { text: string; className?: string; linkAddresses?: boolean }) {
  return <div className={className ? `markdown ${className}` : "markdown"}>{blocks(parseMarkdown(text), linkAddresses)}</div>;
}

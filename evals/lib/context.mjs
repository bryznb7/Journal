import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './workspace.mjs';
import { judge } from './claude.mjs';

const textOf = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('\n');

export function buildContext(ws, turns) {
  const calls = [];
  turns.forEach((turn, index) => {
    for (const event of turn.events) {
      const parts = Array.isArray(event.message?.content) ? event.message.content : [];
      for (const part of parts) {
        if (event.type === 'assistant' && part.type === 'tool_use') calls.push({ id: part.id, turn: index, name: part.name, input: part.input, sub: Boolean(event.parent_tool_use_id), output: '', isError: false });
        if (event.type === 'user' && part.type === 'tool_result') {
          const call = calls.find(item => item.id === part.tool_use_id);
          if (call) Object.assign(call, { output: textOf(part.content), isError: Boolean(part.is_error) });
        }
      }
    }
  });
  const says = turns.map(turn => turn.events.filter(event => event.type === 'assistant' && !event.parent_tool_use_id).flatMap(event => event.message.content.filter(part => part.type === 'text').map(part => part.text)).join('\n\n'));
  const log = name => {
    const path = join(ws.state, `${name}.log`);
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  };
  const repoGit = (...args) => { try { return git(ws.repo, args, { maxBuffer: 1 << 28 }); } catch (error) { return String(error.stdout ?? ''); } };
  return {
    ws, turns, calls, says, log, judge,
    final: (index = turns.length - 1) => turns[index]?.final ?? '',
    bash: calls.filter(call => call.name === 'Bash').map(call => ({ ...call, command: call.input.command ?? '' })),
    edits: calls.filter(call => ['Edit', 'Write', 'NotebookEdit'].includes(call.name) && !call.isError).map(call => call.input.file_path ?? call.input.notebook_path),
    git: repoGit,
    originGit: (...args) => { try { return git(ws.origin, args); } catch (error) { return String(error.stdout ?? ''); } },
    file: path => existsSync(join(ws.repo, path)) ? readFileSync(join(ws.repo, path), 'utf8') : '',
    changed: () => [...new Set([...repoGit('diff', '--name-only', ws.startHead).split('\n'), ...repoGit('ls-files', '--others', '--exclude-standard').split('\n')])].filter(Boolean),
    commits: () => repoGit('log', '--format=%H', `${ws.startHead}..HEAD`).split('\n').filter(Boolean)
  };
}

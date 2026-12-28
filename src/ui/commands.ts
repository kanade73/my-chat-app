import {api} from '../api';
import {addNote, attach, compact, notify, openFile} from '../store';
import type {Chat} from '../types';

export const COMMANDS: {name: string; help: string; needsFolder?: boolean}[] = [
  {name: 'map', needsFolder: true, help: 'Show the repo map sent to the model'},
  {name: 'focus', needsFolder: true, help: 'Open and attach a symbol or file:start-end'},
  {name: 'compact', help: 'Summarize the conversation to free context'},
];

/** コマンドとして処理したら true。知らない / 始まりは普通の文章として扱う。 */
export function runCommand(chat: Chat, text: string): boolean {
  const match = /^\/(\w+)(?:\s+([\s\S]+))?$/.exec(text);
  if (!match || !COMMANDS.some(c => c.name === match[1])) return false;
  const [, name, arg = ''] = match;
  const value = arg.trim().replace(/^`|`$/g, '');
  const note = (body: string) => addNote(chat.id, null, body);
  const run = async () => {
    switch (name) {
      case 'map': {
        if (!chat.root) return note('Choose a folder first.');
        return note(`\`\`\`text\n${(await api.map(chat.root)).map}\n\`\`\``);
      }
      case 'focus': {
        if (!chat.root) return note('Choose a folder first.');
        if (!value) return note('Usage: `/focus symbol` or `/focus src/app.py:120-260`');
        const {file} = await attach(chat.id, value);
        if (file) openFile(`${chat.root}/${file.path}`, file.start, file.end);
        return;
      }
      case 'compact':
        return compact(chat.id, null, {focus: value});
    }
  };
  run().catch(notify);
  return true;
}

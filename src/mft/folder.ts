import type { openTimeline } from './recording';

interface MusicFolder {
  name: string;
  tracks: string[];
  scores: string[];
  prepare(name: string): Promise<Awaited<ReturnType<typeof openTimeline>>>;
  score(name: string): Promise<ArrayBuffer>;
}
const headers = { 'X-Harmonics-MFT': '1' };
async function request(url: string, method = 'GET') {
  const response = await fetch(url, { method, headers });
  if (!response.ok) throw Error((await response.json()).error || 'Local kit request failed.');
  return response;
}
function member(file: File, relative: string) {
  const copy = new File([file], file.name, { type: file.type });
  Object.defineProperty(copy, 'webkitRelativePath', {value: relative});
  return copy;
}
type GrantedFile = { name: string; url: string };
async function loadFile({name, url}: GrantedFile) {
  const blob = await (await request(url)).blob();
  return new File([blob], name.split('/').pop()!);
}
export async function chooseLocalFolder(): Promise<MusicFolder | null> {
  const folder = await (await request('/__mft/folder','POST')).json();
  if (!folder) return null;
  return { ...folder,
    async prepare(name) {
      const data = await (await request('/__mft/prepare/'+folder.key+'/'+folder.tracks.indexOf(name),'POST')).json();
      const files = await Promise.all(data.files.map(async (entry: GrantedFile) => member(await loadFile(entry), entry.name)));
      return (await import('./recording')).openTimeline(files, await loadFile(data.original));
    },
    async score(name) { return (await request('/__mft/score/'+folder.key+'/'+folder.scores.indexOf(name))).arrayBuffer(); }
  };
}
export function browserFolder(files: File[]): MusicFolder {
  const direct = files.filter(file => file.webkitRelativePath.split('/').length === 2);
  return {
    name: files[0]?.webkitRelativePath.split('/')[0] ?? 'Music folder',
    tracks: direct.filter(f => /\.(wav|mp3|m4a|aiff?|aifc)$/i.test(f.name)).map(f=>f.name).sort(),
    scores: direct.filter(f => /\.midi?$/i.test(f.name)).map(f=>f.name).sort(),
    async prepare(name) {
      const pkg = name.replace(/\.wav$/i,'')+'.mft';
      const entries = files.filter(f=>f.webkitRelativePath.split('/')[1] === pkg)
        .map(f=>member(f,f.webkitRelativePath.split('/').slice(1).join('/')));
      if (!entries.length) throw Error('Open the local Harmonic.OS preview to build '+pkg+' beside this audio file.');
      return (await import('./recording')).openTimeline(entries,direct.find(f=>f.name===name));
    },
    async score(name) { return direct.find(f=>f.name===name)!.arrayBuffer(); }
  };
}
export type { MusicFolder };

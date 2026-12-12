import type { openTimeline } from './recording';

type Timeline = Awaited<ReturnType<typeof openTimeline>>;
export type Progress = (status: string) => void;
export type Prepared = Timeline & { packageStatus: string; downloadPackage?: () => Promise<void> };
export interface MusicFolder {
  name: string;
  single?: boolean;
  tracks: string[];
  scores: string[];
  prepare(name: string, progress?: Progress, signal?: AbortSignal): Promise<Prepared>;
  score(name: string): Promise<ArrayBuffer>;
}

type BrowserWindow = Window & {
  showDirectoryPicker?: (options: { id: string; mode: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};
type Directory = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
  queryPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
};
interface FolderAccess {
  name: string;
  single?: boolean;
  names: string[];
  file(name: string): Promise<File>;
  packageFiles(name: string): Promise<File[] | undefined>;
  directory?: Directory;
}
interface BuiltPackage {
  packageName: string;
  files: {name: string; url: string}[];
  release: string;
}

const headers = { 'X-Harmonics-MFT': '1' };
const isLocal = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const packageName = (name: string) => name.replace(/\.wav$/i, '') + '.mft';

function member(file: Blob, relative: string): File {
  const copy = new File([file], relative.split('/').pop()!, { type: file.type });
  Object.defineProperty(copy, 'webkitRelativePath', { value: relative });
  return copy;
}

async function readDirectory(directory: Directory, prefix: string, members: File[]) {
  for await (const entry of directory.values()) {
    const relative = prefix + '/' + entry.name;
    if (entry.kind === 'file') members.push(member(await entry.getFile(), relative));
    else await readDirectory(entry as Directory, relative, members);
  }
}

async function existingPackage(directory: Directory, name: string) {
  let child: FileSystemDirectoryHandle;
  try {
    child = await directory.getDirectoryHandle(name);
  } catch (error) {
    if (error.name === 'NotFoundError') return undefined;
    throw error;
  }
  const members: File[] = [];
  await readDirectory(child as Directory, name, members);
  return members;
}

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, headers });
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    const data = await response.json().catch(() => ({}));
    throw Error(data.error || 'The local MFT builder is unavailable. Open the Harmonic.OS local preview and try again.');
  }
  return response;
}

async function buildFiles(original: File, name: string, progress: Progress, signal?: AbortSignal) {
  if (!isLocal()) throw Error('Open the Harmonic.OS local preview to build ' + name + ' from this audio.');
  progress('Building ' + name + ' with the local MFT Kit…');
  const response = await request('/__mft/build?name=' + encodeURIComponent(original.name), { method: 'POST', body: original, signal });
  const result: BuiltPackage = await response.json();
  try {
    if (result.packageName !== name) throw Error('The local builder returned a different package name.');
    const files: File[] = [];
    for (const entry of result.files) {
      const parts = entry.name.split('/');
      if (parts.shift() !== name || !parts.length || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\'))) {
        throw Error('Unexpected file in the built package.');
      }
      const contents = await request(entry.url, { signal });
      files.push(member(await contents.blob(), entry.name));
    }
    return files;
  } finally {
    // Server grants also expire if the tab closes during transfer.
    await fetch(result.release, { method: 'DELETE', headers }).catch(() => {});
  }
}

// The caller checks for an existing package immediately before creating the directory.
// Publish its manifest last. If a write fails, remove only entries created by this attempt.
async function savePackage(root: Directory, name: string, files: File[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  const created: { parent: FileSystemDirectoryHandle; entry: FileSystemHandle }[] = [];
  const directory = await root.getDirectoryHandle(name, { create: true });
  created.push({ parent: root, entry: directory });
  const known = new Map<string, FileSystemDirectoryHandle>([[name, directory]]);
  // Imported packages commit with import.json; WAV packages commit with manifest.json.
  const finalMember = name + (files.some(f => f.webkitRelativePath === name + '/import.json') ? '/import.json' : '/manifest.json');
  const sorted = [...files].sort((a,b) => Number(a.webkitRelativePath === finalMember) - Number(b.webkitRelativePath === finalMember));
  try {
    for (const file of sorted) {
      signal?.throwIfAborted();
      const parts = file.webkitRelativePath.split('/').slice(1);
      let parent = directory;
      let relative = name;
      for (const part of parts.slice(0, -1)) {
        relative += '/' + part;
        let child = known.get(relative);
        if (!child) {
          child = await parent.getDirectoryHandle(part, { create: true });
          created.push({ parent, entry: child });
          known.set(relative, child);
        }
        parent = child;
      }
      // Refuse a colliding file even if another writer arrived after the initial package check.
      try {
        await parent.getFileHandle(file.name);
        throw Error('Another file already exists in ' + name + '.');
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
      }
      const entry = await parent.getFileHandle(file.name, { create: true });
      created.push({ parent, entry });
      const writer = await entry.createWritable();
      try {
        await writer.write(file);
        signal?.throwIfAborted();
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
    }
  } catch (error) {
    for (const { parent, entry } of created.reverse()) {
      try {
        const current = entry.kind === 'file' ? await parent.getFileHandle(entry.name) : await parent.getDirectoryHandle(entry.name);
        if (await current.isSameEntry(entry)) await parent.removeEntry(entry.name);
      } catch { /* A nonempty or concurrently changed directory belongs to its current owner. */ }
    }
    throw error;
  }
}

async function inBrowser(original: File, progress: Progress, signal?: AbortSignal): Promise<Prepared> {
  const { browserBuild } = await import('./browserBuild');
  const { files, audio, name } = await browserBuild(original, progress, signal);
  const { openTimeline } = await import('./recording');
  progress('Verifying ' + name + '…');
  const timeline = await openTimeline(files, audio, { verifyAll: true, signal });

  return {
    ...timeline,
    packageStatus: 'Analyzed on device · ZIP includes the playback WAV',
    downloadPackage: async () => (await import('./download')).downloadPackage(name, files, audio),
  };
}

export function audioSelection(file: File): MusicFolder {
  if (/\.zip$/i.test(file.name)) return {
    single:true, name:'saved analysis', tracks:[file.name], scores:[],
    async score() { throw Error('No companion MIDI in this selection.'); },
    async prepare(_, progress, signal) {
      progress?.('Verifying saved MFT analysis…');
      const {readPackageArchive} = await import('./download');
      const {files, audio} = await readPackageArchive(file, signal);
      const {openTimeline} = await import('./recording');
      return {...await openTimeline(files, audio, {verifyAll:true, signal}), packageStatus:'Reused saved analysis'};
    }
  };
  return musicFolder({
    single: true, name: file.name, names: [file.name], file: async () => file,
    packageFiles: async () => undefined,
  });
}

function musicFolder(access: FolderAccess): MusicFolder {
  if (/\.mft$/i.test(access.name)) {
    throw Error('Choose the music folder containing your original audio and its .mft package.');
  }
  // Keep one read-only build so switching away and back doesn't run the extractor again.
  let cached: { file: File; prepared: Prepared } | undefined;
  async function prepare(name: string, progress: Progress = () => {}, signal?: AbortSignal): Promise<Prepared> {
    signal?.throwIfAborted();
    const original = await access.file(name);
    const pkg = packageName(name);
    const { openTimeline } = await import('./recording');
    const reuse = async (files: File[]) => {
      progress('Checking ' + pkg + ' against ' + name + '…');
      return { ...await openTimeline(files, original, { verifyAll: true, signal }), packageStatus: 'Reused ' + pkg };
    };
    const existing = await access.packageFiles(pkg);
    if (existing) return reuse(existing);
    // A fallback FileList is a fixed snapshot. Directory handles provide a fresh File each time.
    if (cached?.file === original) return cached.prepared;
    if (!isLocal() || !/\.(wav|mp3|m4a|aiff?|aifc)$/i.test(name)) {
      const prepared = await inBrowser(original, progress, signal);
      cached = {file: original, prepared};
      return prepared;
    }
    let files: File[];
    try {
      files = await buildFiles(original, pkg, progress, signal);
    } catch (error) {
      signal?.throwIfAborted();
      // A local host may lack the Apple decoder or be serving static files.
      // Never replace a failed package verification with fresh measurements.
      if (!(error instanceof Error) || !/macOS could not|requires macOS|local MFT builder is unavailable/i.test(error.message)) throw error;
      const prepared = await inBrowser(original, progress, signal);
      cached = {file: original, prepared};
      return prepared;
    }
    progress('Verifying ' + pkg + '…');
    const timeline = await openTimeline(files, original, { verifyAll:true, signal });
    const session = (reason: string): Prepared => ({
      ...timeline, packageStatus: 'Built ' + pkg + ' for this session · ' + reason,
      downloadPackage: async () => (await import('./download')).downloadPackage(pkg, files,
        access.single && /\.wav$/i.test(name) ? original : undefined)
    });
    const directory = access.directory;
    if (directory && (!directory.queryPermission || await directory.queryPermission({mode:'readwrite'}).catch(() => 'denied') === 'granted')) {
      const save = async () => {
        signal?.throwIfAborted();
        const concurrent = await access.packageFiles(pkg);
        if (concurrent) return reuse(concurrent);
        signal?.throwIfAborted();
        progress('Saving ' + pkg + ' beside the audio…');
        try {
          await savePackage(directory, pkg, files, signal);
          return { ...timeline, packageStatus: 'Saved ' + pkg };
        } catch (error) {
          signal?.throwIfAborted();
          return session('could not save to the music folder: ' + error.message);
        }
      };
      // Serialize cooperating tabs. A second selection rechecks the sibling inside the lock.
      return navigator.locks ? navigator.locks.request('harmonic-mft:' + pkg, { signal }, save) : save();
    }
    const prepared = session(access.single ? 'local MFT Kit 1.5.0 · ZIP includes the playback WAV' : 'folder is read-only');
    cached = { file: original, prepared };
    return prepared;
  }
  return {
    name: access.name,
    single: access.single,
    tracks: access.names.filter(name => /\.(wav|mp3|m4a|aiff?|aifc|flac|ogg|aac)$/i.test(name)).sort(),
    scores: access.names.filter(name => /\.midi?$/i.test(name)).sort(),
    score: async name => (await access.file(name)).arrayBuffer(),
    prepare
  };
}

export function supportsDirectoryPicker() {
  return typeof (window as BrowserWindow).showDirectoryPicker === 'function';
}

// Called directly from the click handler so browser transient user activation is intact.
export async function chooseMusicFolder(): Promise<MusicFolder | null> {
  let directory: Directory;
  try {
    directory = await (window as BrowserWindow).showDirectoryPicker({
      id: 'harmonic-music', mode: isLocal() ? 'readwrite' : 'read'
    }) as Directory;
  } catch (error) {
    if (error.name === 'AbortError') return null;
    throw error;
  }
  const names: string[] = [];
  for await (const entry of directory.values()) if (entry.kind === 'file') names.push(entry.name);
  return musicFolder({
    name: directory.name, names, directory,
    file: async name => (await directory.getFileHandle(name)).getFile(),
    packageFiles: name => existingPackage(directory, name)
  });
}

export function browserFolder(files: File[]): MusicFolder {
  const direct = new Map(files.filter(f => f.webkitRelativePath.split('/').length === 2).map(f => [f.name, f]));
  return musicFolder({
    name: files[0]?.webkitRelativePath.split('/')[0] ?? 'Music folder',
    names: Array.from(direct.keys()),
    file: async name => {
      const file = direct.get(name);
      if (!file) throw Error('Select the music folder again.');
      return file;
    },
    packageFiles: async name => {
      const members = files.filter(f => f.webkitRelativePath.split('/')[1] === name);
      return members.length ? members.map(f => member(f, f.webkitRelativePath.split('/').slice(1).join('/'))) : undefined;
    }
  });
}

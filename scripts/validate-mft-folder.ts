import assert from 'node:assert/strict';
import { browserFolder, chooseMusicFolder } from '../src/mft/folder';

// A granted directory with the same create/close behavior and nonrecursive removal
// that the adapter relies on. The caller supplies actual files from a fresh kit build.
function directory(name: string, rejectWrite: (name: string) => boolean) {
  const entries = new Map<string, ReturnType<typeof directory> | ReturnType<typeof fileEntry>>();
  function fileEntry(name: string, initial = new File([], name)) {
    let file = initial;
    return {
      kind: 'file', name, getFile: async () => file,
      async createWritable() {
        return {
          async write(blob: Blob) {
            if (rejectWrite(name)) throw Error('Out of space');
            file = new File([blob], name);
          },
          async close() {}, async abort() {}
        };
      },
      async isSameEntry(other: unknown) { return this === other; }
    };
  }
  async function get<T>(name: string, create: boolean, make: () => T): Promise<T> {
    if (!entries.has(name) && !create) throw new DOMException('Missing entry', 'NotFoundError');
    if (!entries.has(name)) entries.set(name, make() as ReturnType<typeof fileEntry>);
    return entries.get(name) as T;
  }
  return {
    kind: 'directory', name, values: async function* () { yield* entries.values(); },
    add: (file: File) => entries.set(file.name, fileEntry(file.name, file)),
    getDirectoryHandle: (n: string, opts?: {create?: boolean}) => get(n, !!opts?.create, () => directory(n, rejectWrite)),
    getFileHandle: (n: string, opts?: {create?: boolean}) => get(n, !!opts?.create, () => fileEntry(n)),
    async removeEntry(n: string) {
      const child = entries.get(n);
      if (child && 'values' in child) for await (const _ of child.values()) throw Error('Directory is not empty');
      entries.delete(n);
    },
    async queryPermission() { return 'granted'; },
    async isSameEntry(other: unknown) { return this === other; }
  };
}

export async function validateMftFolder(files: File[], original: File) {
  let fail = false;
  const root = directory('Music', name => fail && name === 'manifest.json');
  const source = new File([original], 'Sonata.wav');
  root.add(source);
  Object.defineProperty(source, 'webkitRelativePath', {value:'Music/Sonata.wav'});
  const pkg = 'Sonata.mft';
  const members = files.map((file, index) => ({
    name: pkg + '/' + file.webkitRelativePath.split('/').slice(1).join('/'), url: '/part/' + index
  }));
  let posts = 0, releases = 0;
  const replacements = {
    location: {hostname: 'localhost'},
    window: {showDirectoryPicker: async () => root},
    fetch: async (url: string, init?: RequestInit) => {
      if (url === '/release') { releases++; return new Response(null); }
      if (url.startsWith('/part/')) return new Response(files[Number(url.split('/').pop())]);
      assert.equal(url, '/__mft/build?name=Sonata.wav');
      assert.equal(init?.body instanceof File, true);
      posts++;
      return Response.json({packageName:pkg, release:'/release', files:members});
    }
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    for (const [key,value] of Object.entries(replacements)) Object.defineProperty(globalThis,key,{value,configurable:true});
    const folder = await chooseMusicFolder();
    assert.deepEqual(folder.tracks,['Sonata.wav']);
    fail = true;
    const partial = await folder.prepare(source.name);
    assert.match(partial.packageStatus,/could not save/);
    assert.equal(typeof partial.downloadPackage, 'function');
    await assert.rejects(root.getDirectoryHandle(pkg),{name:'NotFoundError'});
    fail = false;
    assert.match((await folder.prepare(source.name)).packageStatus,/^Saved/);
    assert.match((await folder.prepare(source.name)).packageStatus,/^Reused/);
    assert.equal(posts,2);
    const fallback = browserFolder([source]);
    const ready = await fallback.prepare(source.name);
    assert.match(ready.packageStatus,/read-only/);
    assert.equal(ready,await fallback.prepare(source.name));
    assert.equal(posts,3);
    assert.equal(releases,3);
    const manifest = new File([], 'manifest.json');
    Object.defineProperty(manifest,'webkitRelativePath',{value:'Sonata.mft/manifest.json'});
    assert.throws(() => browserFolder([manifest]), /music folder/);
    const wrong = directory('Sonata.mft', () => false);
    wrong.add(manifest);
    replacements.window.showDirectoryPicker = async () => wrong;
    await assert.rejects(chooseMusicFolder(), /music folder/);
  } finally {
    for (const key of Object.keys(replacements)) {
      if (previous[key]) Object.defineProperty(globalThis,key,previous[key]);
      else Reflect.deleteProperty(globalThis,key);
    }
  }
}

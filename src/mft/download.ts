import { Zip, ZipPassThrough, unzipSync } from 'fflate';

/** Package members already passed the MFT reader's identity and inventory checks. */
export async function packageArchive(name: string, files: File[], audio?: File): Promise<Blob> {
  if (!name.endsWith('.mft') || /[/\\\0]/.test(name) || files.length === 0) {
    throw Error('Missing MFT package name or contents.');
  }
  const parts: Blob[] = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    if (bytes.length) parts.push(new Blob([bytes]));
  });
  async function add(name: string, file: File) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    const reader = file.stream().getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        entry.push(value);
      }
      entry.push(new Uint8Array(0), true);
    } finally {
      reader.releaseLock();
    }
  }
  const seen = new Set<string>();
  try {
    for (const file of files) {
      const member = file.webkitRelativePath;
      const [root, ...segments] = member.split('/');
      if (
        root !== name ||
        segments.length === 0 ||
        seen.has(member) ||
        segments.some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))
      ) {
        throw Error('Invalid MFT archive member: ' + member);
      }
      seen.add(member);
      await add(member, file);
    }
    if (audio) {
      if (!/\.wav$/i.test(audio.name) || /[/\\\0]/.test(audio.name) || audio.name.slice(0, -4) + '.mft' !== name)
        throw Error('Invalid playback file name');
      await add(audio.name, audio);
    }
    zip.end();
    return new Blob(parts, { type: 'application/zip' });
  } finally {
    zip.terminate();
  }
}

export async function downloadPackage(name: string, files: File[], audio?: File): Promise<void> {
  const archive = await packageArchive(name, files, audio);
  const url = URL.createObjectURL(archive);
  const link = document.createElement('a');
  link.href = url;
  link.download = name + '.zip';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Defer revocation until the browser has acquired the blob for the download.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// Reopen ZIPs made by this app without extracting into the user's filesystem.
// The writer uses stored entries only. Bound total allocations before copying
// members, then let the kit check the source identity and all payload hashes.
export async function readPackageArchive(archive: File, signal?: AbortSignal) {
  const limit = 384 * 1024 ** 2;
  if (archive.size > limit) throw Error('Unzip this large package and open its music folder.');
  const bytes = await archive.arrayBuffer();
  signal?.throwIfAborted();
  let total = 0;
  const seen = new Set<string>();
  const entries = unzipSync(new Uint8Array(bytes), {
    filter(entry) {
      total += entry.size;
      if (
        entry.compression !== 0 ||
        entry.originalSize !== entry.size ||
        total > limit ||
        seen.size >= 128 ||
        seen.has(entry.name) ||
        entry.name.split('/').some((s) => !s || s === '.' || s === '..' || /[\\\0]/.test(s))
      ) {
        throw Error('Choose a saved .mft.zip, or unzip the package and open its music folder.');
      }
      seen.add(entry.name);
      return true;
    },
  });
  const files: File[] = [];
  let audio: File | undefined;
  for (const [name, data] of Object.entries(entries)) {
    if (/^[^/]+\.wav$/i.test(name) && !audio) {
      audio = new File([data], name, { type: 'audio/wav' });
    } else {
      if (!/^[^/]+\.mft\//i.test(name)) throw Error('Expected one MFT package and its playback audio.');
      const file = new File([data], name.split('/').at(-1)!);
      Object.defineProperty(file, 'webkitRelativePath', { value: name });
      files.push(file);
    }
  }
  if (!files.length || (!audio && !files.some((f) => f.name === 'import.json'))) {
    throw Error('This ZIP needs its original WAV. Unzip it beside the recording and open the folder.');
  }
  return { files, audio };
}

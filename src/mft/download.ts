import { Zip, ZipPassThrough } from 'fflate';

/** Package members already passed the MFT reader's identity and inventory checks. */
export async function packageArchive(name: string, files: File[]): Promise<Blob> {
  if (!name.endsWith('.mft') || /[/\\\0]/.test(name) || files.length === 0) {
    throw Error('Missing MFT package name or contents.');
  }
  const parts: Blob[] = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    if (bytes.length) parts.push(new Blob([bytes]));
  });
  const seen = new Set<string>();
  try {
    for (const file of files) {
      const member = file.webkitRelativePath;
      const [root, ...segments] = member.split('/');
      if (root !== name || segments.length === 0 || seen.has(member) ||
          segments.some(part => !part || part === '.' || part === '..' || /[\\\0]/.test(part))) {
        throw Error('Invalid MFT archive member: ' + member);
      }
      seen.add(member);
      const entry = new ZipPassThrough(member);
      zip.add(entry);
      const reader = file.stream().getReader();
      try {
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          entry.push(value);
        }
        entry.push(new Uint8Array(0), true);
      } finally {
        reader.releaseLock();
      }
    }
    zip.end();
    return new Blob(parts, {type:'application/zip'});
  } finally {
    zip.terminate();
  }
}

export async function downloadPackage(name: string, files: File[]): Promise<void> {
  const archive = await packageArchive(name, files);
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

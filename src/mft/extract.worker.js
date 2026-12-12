// Classic worker. All executable assets are served from the app's own release.
// The user's file name never enters the Python interpreter or its filesystem.
self.mftProgress = (status) => self.postMessage({ status });
self.onmessage = async ({ data: audio }) => {
  try {
    const indexURL = new URL('./', self.location.href).href;
    importScripts('pyodide.js');
    const [py, kit] = await Promise.all([
      self.loadPyodide({ indexURL }),
      fetch('kit.zip').then((r) => {
        if (!r.ok) throw Error('Cannot load the MFT Kit. Check the connection and retry.');
        return r.arrayBuffer();
      }),
    ]);
    py.unpackArchive(kit, 'zip', { extractDir: '/kit' });
    const fs = py.FS;
    fs.writeFile('/kit/input.wav', new Uint8Array(await audio.arrayBuffer()));
    py.runPython(fs.readFile('/kit/browser.py', { encoding: 'utf8' }));
    const files = [];
    function collect(prefix) {
      const path = '/kit/output/' + prefix;
      for (const name of fs.readdir(path)) {
        if (name === '.' || name === '..') continue;
        if (fs.isDir(fs.stat(path + name).mode)) collect(prefix + name + '/');
        else files.push({ path: prefix + name, data: fs.readFile(path + name) });
      }
    }
    collect('');
    self.postMessage(
      { files },
      files.map((entry) => entry.data.buffer),
    );
  } catch (e) {
    console.error(e);
    self.postMessage({ error: e.message?.trim().split('\n').at(-1) || 'MFT analysis failed.' });
  }
};
